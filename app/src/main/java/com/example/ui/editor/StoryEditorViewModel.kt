package com.example.ui.editor

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.KisahApplication
import com.example.data.local.SceneEntity
import com.example.data.local.StoryEntity
import com.example.data.local.StoryWithScenes
import com.example.media.AudioPlayerManager
import com.example.media.AudioRecorderManager
import com.example.media.PlaybackState
import com.example.media.RecordingState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class StoryEditorUiState(
    val storyWithScenes: StoryWithScenes? = null,
    val selectedSceneId: Long? = null,
    val recordingState: RecordingState = RecordingState(),
    val playbackState: PlaybackState = PlaybackState(),
    val statusMessage: String? = null
) {
    val activeScene: SceneEntity?
        get() {
            val scenes = storyWithScenes?.scenes.orEmpty()
            return scenes.firstOrNull { it.id == selectedSceneId } ?: scenes.firstOrNull()
        }
}

class StoryEditorViewModel(
    private val storyId: Long,
    application: Application
) : AndroidViewModel(application) {

    private val repository = (application as KisahApplication).storyRepository
    private val recorderManager = AudioRecorderManager(application)
    private val playerManager = AudioPlayerManager()

    private val selectedSceneId = MutableStateFlow<Long?>(null)
    private val statusMessage = MutableStateFlow<String?>(null)

    val uiState: StateFlow<StoryEditorUiState> = combine(
        repository.observeStory(storyId),
        selectedSceneId,
        recorderManager.state,
        playerManager.state,
        statusMessage
    ) { storyWithScenes, chosenId, recState, playState, message ->
        val validSelected = storyWithScenes?.scenes
            ?.firstOrNull { it.id == chosenId }?.id
            ?: storyWithScenes?.scenes?.firstOrNull()?.id
        StoryEditorUiState(
            storyWithScenes = storyWithScenes,
            selectedSceneId = validSelected,
            recordingState = recState,
            playbackState = playState,
            statusMessage = message
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000L),
        initialValue = StoryEditorUiState()
    )

    fun selectScene(sceneId: Long) {
        if (recorderManager.state.value.isRecording) {
            stopAndSaveRecording()
        }
        playerManager.stopVoice()
        selectedSceneId.value = sceneId
    }

    fun clearStatusMessage() {
        statusMessage.value = null
        recorderManager.clearError()
    }

    fun updateStoryMetadata(title: String, synopsis: String, mood: String) {
        val story = uiState.value.storyWithScenes?.story ?: return
        viewModelScope.launch {
            repository.updateStory(
                story.copy(
                    title = title.trim().ifBlank { story.title },
                    synopsis = synopsis.trim(),
                    mood = mood
                )
            )
            statusMessage.value = "Story details saved"
        }
    }

    fun attachBackgroundMusic(uri: Uri) {
        val story = uiState.value.storyWithScenes?.story ?: return
        viewModelScope.launch {
            val updated = repository.attachBackgroundMusic(story, uri)
            statusMessage.value = if (updated != null) {
                "Attached track: ${updated.bgMusicLabel}"
            } else {
                "Could not import selected audio file"
            }
        }
    }

    fun updateBgmVolume(volume: Float) {
        val story = uiState.value.storyWithScenes?.story ?: return
        viewModelScope.launch {
            repository.updateStory(story.copy(bgMusicVolume = volume.coerceIn(0f, 1f)))
        }
    }

    fun clearBackgroundMusic() {
        val story = uiState.value.storyWithScenes?.story ?: return
        viewModelScope.launch {
            repository.clearBackgroundMusic(story)
            statusMessage.value = "Background track removed"
        }
    }

    fun addScene() {
        viewModelScope.launch {
            val newId = repository.addScene(storyId)
            selectedSceneId.value = newId
        }
    }

    fun updateSceneDetails(
        scene: SceneEntity,
        title: String,
        scriptText: String,
        motionStyle: String,
        slideDurationMs: Long
    ) {
        viewModelScope.launch {
            repository.updateScene(
                scene.copy(
                    title = title,
                    scriptText = scriptText,
                    motionStyle = motionStyle,
                    slideDurationMs = slideDurationMs
                )
            )
        }
    }

    fun moveScene(sceneId: Long, direction: Int) {
        viewModelScope.launch {
            repository.moveScene(storyId, sceneId, direction)
        }
    }

    fun deleteScene(scene: SceneEntity) {
        val scenes = uiState.value.storyWithScenes?.scenes.orEmpty()
        if (scenes.size <= 1) {
            statusMessage.value = "A story needs at least one scene"
            return
        }
        playerManager.stopVoice()
        viewModelScope.launch {
            repository.deleteScene(scene)
            statusMessage.value = "Scene removed"
        }
    }

    fun attachPhotoFromPicker(scene: SceneEntity, uri: Uri) {
        viewModelScope.launch {
            val updated = repository.attachSceneImageFromPicker(scene, uri)
            if (updated == null) {
                statusMessage.value = "Could not load selected photo"
            }
        }
    }

    fun selectPresetArtwork(scene: SceneEntity, drawableKey: String) {
        viewModelScope.launch {
            repository.attachScenePresetImage(scene, drawableKey)
        }
    }

    fun startRecordingForActiveScene() {
        val scene = uiState.value.activeScene ?: return
        playerManager.stopVoice()
        val targetFile = repository.createVoiceoverTargetFile(storyId, scene.id)
        val started = recorderManager.startRecording(scene.id, targetFile)
        if (!started) {
            statusMessage.value = "Unable to start microphone recording"
        }
    }

    fun stopAndSaveRecording() {
        val activeSceneId = recorderManager.state.value.activeSceneId ?: uiState.value.activeScene?.id
        val take = recorderManager.stopRecording() ?: return
        val scene = uiState.value.storyWithScenes?.scenes?.firstOrNull { it.id == activeSceneId } ?: return
        viewModelScope.launch {
            repository.saveVoiceoverTake(scene, take.filePath, take.durationMs)
            statusMessage.value = "Voiceover take saved"
        }
    }

    fun toggleVoicePlayback(scene: SceneEntity) {
        val path = scene.audioPath ?: return
        val playback = playerManager.state.value
        if (playback.playingPath == path) {
            if (playback.isVoicePlaying) {
                playerManager.pauseVoice()
            } else {
                playerManager.resumeVoice()
            }
        } else {
            playerManager.playVoice(path)
        }
    }

    fun deleteVoiceover(scene: SceneEntity) {
        playerManager.stopVoice()
        viewModelScope.launch {
            repository.clearVoiceoverTake(scene)
            statusMessage.value = "Voiceover cleared"
        }
    }

    fun exportStoryScript(onReady: (Uri, String) -> Unit) {
        val story = uiState.value.storyWithScenes ?: return
        viewModelScope.launch {
            val uri = repository.exportScriptUri(story)
            if (uri != null) {
                onReady(uri, story.story.title)
            } else {
                statusMessage.value = "Unable to export story script"
            }
        }
    }

    fun shareSceneVoiceover(scene: SceneEntity, onReady: (Uri, String) -> Unit) {
        val path = scene.audioPath ?: return
        val uri = repository.getVoiceoverShareUri(path)
        if (uri != null) {
            onReady(uri, "${scene.title} Voiceover")
        } else {
            statusMessage.value = "Voiceover file unavailable"
        }
    }

    fun stopAllAudio() {
        if (recorderManager.state.value.isRecording) {
            stopAndSaveRecording()
        }
        playerManager.stopVoice()
    }

    override fun onCleared() {
        recorderManager.release()
        playerManager.release()
        super.onCleared()
    }

    companion object {
        fun factory(storyId: Long, application: Application): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T {
                    return StoryEditorViewModel(storyId, application) as T
                }
            }
    }
}
