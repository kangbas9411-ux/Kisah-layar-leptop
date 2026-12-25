package com.example.ui.theater

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.KisahApplication
import com.example.data.local.SceneEntity
import com.example.data.local.StoryWithScenes
import com.example.media.AudioPlayerManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class TheaterUiState(
    val storyWithScenes: StoryWithScenes? = null,
    val currentSceneIndex: Int = 0,
    val isPlaying: Boolean = false,
    val isCompleted: Boolean = false,
    val sceneElapsedMs: Long = 0L,
    val sceneDurationMs: Long = 6000L,
    val bgmVolume: Float = 0.25f,
    val showSubtitles: Boolean = true
) {
    val scenes: List<SceneEntity>
        get() = storyWithScenes?.scenes.orEmpty()

    val currentScene: SceneEntity?
        get() = scenes.getOrNull(currentSceneIndex)
}

class TheaterViewModel(
    private val storyId: Long,
    application: Application
) : AndroidViewModel(application) {

    private val repository = (application as KisahApplication).storyRepository
    private val playerManager = AudioPlayerManager()

    private val _uiState = MutableStateFlow(TheaterUiState())
    val uiState: StateFlow<TheaterUiState> = _uiState.asStateFlow()

    private var silentTimerJob: Job? = null
    private var voiceSyncJob: Job? = null
    private var bgmStarted = false

    init {
        viewModelScope.launch {
            val loaded = repository.observeStory(storyId).firstOrNull()
            if (loaded != null && loaded.scenes.isNotEmpty()) {
                _uiState.update {
                    it.copy(
                        storyWithScenes = loaded,
                        bgmVolume = loaded.story.bgMusicVolume,
                        sceneDurationMs = loaded.scenes.first().effectiveDurationMs
                    )
                }
                startTheaterFrom(0)
            }
        }
    }

    fun togglePlayPause() {
        val state = _uiState.value
        if (state.scenes.isEmpty()) return
        if (state.isCompleted) {
            startTheaterFrom(0)
            return
        }
        if (state.isPlaying) {
            pauseTheater()
        } else {
            resumeTheater()
        }
    }

    fun nextScene() {
        val state = _uiState.value
        if (state.currentSceneIndex < state.scenes.lastIndex) {
            startTheaterFrom(state.currentSceneIndex + 1)
        }
    }

    fun previousScene() {
        val state = _uiState.value
        if (state.currentSceneIndex > 0) {
            startTheaterFrom(state.currentSceneIndex - 1)
        } else {
            startTheaterFrom(0)
        }
    }

    fun jumpToScene(index: Int) {
        val state = _uiState.value
        if (index in state.scenes.indices) {
            startTheaterFrom(index)
        }
    }

    fun toggleSubtitles() {
        _uiState.update { it.copy(showSubtitles = !it.showSubtitles) }
    }

    fun updateBgmVolume(volume: Float) {
        val clamped = volume.coerceIn(0f, 1f)
        _uiState.update { it.copy(bgmVolume = clamped) }
        val hasVoice = !_uiState.value.currentScene?.audioPath.isNullOrBlank()
        playerManager.updateBgmVolume(if (hasVoice) clamped * 0.45f else clamped)
    }

    fun exportStoryScript(onReady: (Uri, String) -> Unit) {
        val story = _uiState.value.storyWithScenes ?: return
        viewModelScope.launch {
            val uri = repository.exportScriptUri(story)
            if (uri != null) {
                onReady(uri, story.story.title)
            }
        }
    }

    private fun startTheaterFrom(index: Int) {
        silentTimerJob?.cancel()
        voiceSyncJob?.cancel()
        playerManager.stopVoice()

        val state = _uiState.value
        val story = state.storyWithScenes ?: return
        val scene = story.scenes.getOrNull(index) ?: return

        if (!bgmStarted && !story.story.bgMusicPath.isNullOrBlank()) {
            playerManager.startBgm(story.story.bgMusicPath, state.bgmVolume)
            bgmStarted = true
        } else if (bgmStarted) {
            playerManager.resumeBgm()
        }

        val hasVoice = !scene.audioPath.isNullOrBlank()
        playerManager.updateBgmVolume(if (hasVoice) state.bgmVolume * 0.45f else state.bgmVolume)

        _uiState.update {
            it.copy(
                currentSceneIndex = index,
                isPlaying = true,
                isCompleted = false,
                sceneElapsedMs = 0L,
                sceneDurationMs = scene.effectiveDurationMs
            )
        }

        if (hasVoice && scene.audioPath != null) {
            playerManager.playVoice(scene.audioPath) {
                advanceOrComplete(index)
            }
            startVoiceProgressSync()
        } else {
            startSilentSlideTimer(index, 0L, scene.effectiveDurationMs)
        }
    }

    private fun pauseTheater() {
        silentTimerJob?.cancel()
        voiceSyncJob?.cancel()
        playerManager.pauseVoice()
        playerManager.pauseBgm()
        _uiState.update { it.copy(isPlaying = false) }
    }

    private fun resumeTheater() {
        val state = _uiState.value
        val scene = state.currentScene ?: return
        playerManager.resumeBgm()
        _uiState.update { it.copy(isPlaying = true) }

        if (!scene.audioPath.isNullOrBlank()) {
            playerManager.resumeVoice()
            startVoiceProgressSync()
        } else {
            startSilentSlideTimer(
                sceneIndex = state.currentSceneIndex,
                startElapsedMs = state.sceneElapsedMs,
                totalDurationMs = scene.effectiveDurationMs
            )
        }
    }

    private fun startVoiceProgressSync() {
        voiceSyncJob?.cancel()
        voiceSyncJob = viewModelScope.launch {
            while (isActive) {
                val ps = playerManager.state.value
                _uiState.update {
                    it.copy(
                        sceneElapsedMs = ps.positionMs,
                        sceneDurationMs = ps.durationMs.takeIf { d -> d > 0L } ?: it.sceneDurationMs
                    )
                }
                delay(50L)
            }
        }
    }

    private fun startSilentSlideTimer(sceneIndex: Int, startElapsedMs: Long, totalDurationMs: Long) {
        silentTimerJob?.cancel()
        silentTimerJob = viewModelScope.launch {
            var elapsed = startElapsedMs
            while (isActive && elapsed < totalDurationMs) {
                delay(50L)
                elapsed += 50L
                _uiState.update { it.copy(sceneElapsedMs = elapsed.coerceAtMost(totalDurationMs)) }
            }
            if (isActive) {
                advanceOrComplete(sceneIndex)
            }
        }
    }

    private fun advanceOrComplete(finishedIndex: Int) {
        val scenes = _uiState.value.scenes
        if (finishedIndex < scenes.lastIndex) {
            startTheaterFrom(finishedIndex + 1)
        } else {
            silentTimerJob?.cancel()
            voiceSyncJob?.cancel()
            playerManager.stopVoice()
            playerManager.pauseBgm()
            _uiState.update {
                it.copy(
                    isPlaying = false,
                    isCompleted = true,
                    sceneElapsedMs = it.sceneDurationMs
                )
            }
        }
    }

    fun stopAll() {
        silentTimerJob?.cancel()
        voiceSyncJob?.cancel()
        playerManager.release()
    }

    override fun onCleared() {
        stopAll()
        super.onCleared()
    }

    companion object {
        fun factory(storyId: Long, application: Application): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T {
                    return TheaterViewModel(storyId, application) as T
                }
            }
    }
}
