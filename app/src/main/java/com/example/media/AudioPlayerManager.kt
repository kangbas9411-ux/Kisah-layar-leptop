package com.example.media

import android.media.AudioAttributes
import android.media.MediaPlayer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File

data class PlaybackState(
    val isVoicePlaying: Boolean = false,
    val playingPath: String? = null,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val isBgmPlaying: Boolean = false
)

class AudioPlayerManager {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var voicePlayer: MediaPlayer? = null
    private var bgmPlayer: MediaPlayer? = null
    private var tickerJob: Job? = null
    private var onVoiceCompletedCallback: (() -> Unit)? = null

    private val _state = MutableStateFlow(PlaybackState())
    val state: StateFlow<PlaybackState> = _state.asStateFlow()

    fun playVoice(
        filePath: String,
        onCompleted: () -> Unit = {}
    ) {
        val file = File(filePath)
        if (!file.exists()) {
            onCompleted()
            return
        }
        stopVoice()
        onVoiceCompletedCallback = onCompleted

        try {
            val player = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                setDataSource(file.absolutePath)
                setOnCompletionListener {
                    _state.update {
                        it.copy(
                            isVoicePlaying = false,
                            positionMs = it.durationMs
                        )
                    }
                    tickerJob?.cancel()
                    val cb = onVoiceCompletedCallback
                    onVoiceCompletedCallback = null
                    cb?.invoke()
                }
                prepare()
                start()
            }
            voicePlayer = player
            _state.update {
                it.copy(
                    isVoicePlaying = true,
                    playingPath = filePath,
                    positionMs = 0L,
                    durationMs = player.duration.toLong().coerceAtLeast(1L)
                )
            }
            startProgressTicker()
        } catch (_: Exception) {
            stopVoice()
            onCompleted()
        }
    }

    fun pauseVoice() {
        voicePlayer?.let { player ->
            if (player.isPlaying) {
                player.pause()
                tickerJob?.cancel()
                _state.update { it.copy(isVoicePlaying = false) }
            }
        }
    }

    fun resumeVoice() {
        voicePlayer?.let { player ->
            if (!player.isPlaying) {
                player.start()
                _state.update { it.copy(isVoicePlaying = true) }
                startProgressTicker()
            }
        }
    }

    fun seekVoiceTo(positionMs: Long) {
        voicePlayer?.let { player ->
            val clamped = positionMs.toInt().coerceIn(0, player.duration.coerceAtLeast(0))
            player.seekTo(clamped)
            _state.update { it.copy(positionMs = clamped.toLong()) }
        }
    }

    fun stopVoice() {
        tickerJob?.cancel()
        tickerJob = null
        onVoiceCompletedCallback = null
        try {
            voicePlayer?.stop()
        } catch (_: Exception) {
        }
        try {
            voicePlayer?.release()
        } catch (_: Exception) {
        }
        voicePlayer = null
        _state.update {
            it.copy(
                isVoicePlaying = false,
                playingPath = null,
                positionMs = 0L,
                durationMs = 0L
            )
        }
    }

    fun startBgm(filePath: String?, volume: Float) {
        stopBgm()
        if (filePath.isNullOrBlank()) return
        val file = File(filePath)
        if (!file.exists()) return
        try {
            val clampedVol = volume.coerceIn(0f, 1f)
            val player = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                setDataSource(file.absolutePath)
                isLooping = true
                setVolume(clampedVol, clampedVol)
                prepare()
                start()
            }
            bgmPlayer = player
            _state.update { it.copy(isBgmPlaying = true) }
        } catch (_: Exception) {
            stopBgm()
        }
    }

    fun updateBgmVolume(volume: Float) {
        val clamped = volume.coerceIn(0f, 1f)
        try {
            bgmPlayer?.setVolume(clamped, clamped)
        } catch (_: Exception) {
        }
    }

    fun pauseBgm() {
        try {
            if (bgmPlayer?.isPlaying == true) {
                bgmPlayer?.pause()
                _state.update { it.copy(isBgmPlaying = false) }
            }
        } catch (_: Exception) {
        }
    }

    fun resumeBgm() {
        try {
            if (bgmPlayer != null && bgmPlayer?.isPlaying == false) {
                bgmPlayer?.start()
                _state.update { it.copy(isBgmPlaying = true) }
            }
        } catch (_: Exception) {
        }
    }

    fun stopBgm() {
        try {
            bgmPlayer?.stop()
        } catch (_: Exception) {
        }
        try {
            bgmPlayer?.release()
        } catch (_: Exception) {
        }
        bgmPlayer = null
        _state.update { it.copy(isBgmPlaying = false) }
    }

    private fun startProgressTicker() {
        tickerJob?.cancel()
        tickerJob = scope.launch {
            while (isActive && _state.value.isVoicePlaying) {
                val player = voicePlayer ?: break
                val pos = try {
                    player.currentPosition.toLong()
                } catch (_: Exception) {
                    0L
                }
                _state.update { it.copy(positionMs = pos) }
                delay(50L)
            }
        }
    }

    fun release() {
        stopVoice()
        stopBgm()
    }
}
