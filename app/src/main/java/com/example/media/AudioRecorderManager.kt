package com.example.media

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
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
import kotlin.math.sqrt

data class RecordingState(
    val isRecording: Boolean = false,
    val activeSceneId: Long? = null,
    val elapsedMs: Long = 0L,
    val currentLevel: Float = 0f,
    val waveformBars: List<Float> = List(48) { 0.08f },
    val errorMessage: String? = null
)

data class RecordedTake(
    val filePath: String,
    val durationMs: Long
)

class AudioRecorderManager(private val context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var recorder: MediaRecorder? = null
    private var outputFile: File? = null
    private var startTimeMs: Long = 0L
    private var meterJob: Job? = null

    private val _state = MutableStateFlow(RecordingState())
    val state: StateFlow<RecordingState> = _state.asStateFlow()

    fun startRecording(sceneId: Long, targetFile: File): Boolean {
        stopRecordingSilently()
        return try {
            targetFile.parentFile?.mkdirs()
            val mediaRecorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context)
            } else {
                @Suppress("DEPRECATION")
                MediaRecorder()
            }
            mediaRecorder.apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioEncodingBitRate(128_000)
                setAudioSamplingRate(44_100)
                setOutputFile(targetFile.absolutePath)
                prepare()
                start()
            }
            recorder = mediaRecorder
            outputFile = targetFile
            startTimeMs = System.currentTimeMillis()
            _state.value = RecordingState(
                isRecording = true,
                activeSceneId = sceneId,
                elapsedMs = 0L,
                currentLevel = 0.1f,
                waveformBars = List(48) { 0.08f },
                errorMessage = null
            )
            startMetering()
            true
        } catch (e: Exception) {
            releaseRecorder()
            targetFile.delete()
            _state.update {
                it.copy(
                    isRecording = false,
                    activeSceneId = null,
                    errorMessage = e.localizedMessage ?: "Unable to access microphone"
                )
            }
            false
        }
    }

    fun stopRecording(): RecordedTake? {
        meterJob?.cancel()
        meterJob = null
        val activeRecorder = recorder ?: return null
        val file = outputFile
        val duration = (System.currentTimeMillis() - startTimeMs).coerceAtLeast(0L)
        recorder = null
        outputFile = null

        val success = try {
            activeRecorder.stop()
            duration >= 350L && file != null && file.exists() && file.length() > 0L
        } catch (_: RuntimeException) {
            false
        } finally {
            try {
                activeRecorder.reset()
                activeRecorder.release()
            } catch (_: Exception) {
            }
        }

        _state.update {
            it.copy(
                isRecording = false,
                activeSceneId = null,
                currentLevel = 0f
            )
        }

        return if (success && file != null) {
            RecordedTake(filePath = file.absolutePath, durationMs = duration)
        } else {
            file?.delete()
            null
        }
    }

    fun stopRecordingSilently() {
        meterJob?.cancel()
        meterJob = null
        if (recorder != null) {
            try {
                recorder?.stop()
            } catch (_: Exception) {
            }
            releaseRecorder()
        }
        outputFile = null
        _state.value = RecordingState()
    }

    fun clearError() {
        _state.update { it.copy(errorMessage = null) }
    }

    private fun startMetering() {
        meterJob?.cancel()
        meterJob = scope.launch {
            while (isActive && _state.value.isRecording) {
                val amp = try {
                    recorder?.maxAmplitude ?: 0
                } catch (_: Exception) {
                    0
                }
                val normalized = sqrt((amp / 32767f).coerceIn(0f, 1f)).coerceIn(0.06f, 1f)
                val elapsed = (System.currentTimeMillis() - startTimeMs).coerceAtLeast(0L)
                _state.update { current ->
                    val nextBars = (current.waveformBars.drop(1) + normalized)
                    current.copy(
                        elapsedMs = elapsed,
                        currentLevel = normalized,
                        waveformBars = nextBars
                    )
                }
                delay(60L)
            }
        }
    }

    private fun releaseRecorder() {
        try {
            recorder?.reset()
            recorder?.release()
        } catch (_: Exception) {
        }
        recorder = null
    }

    fun release() {
        stopRecordingSilently()
    }
}
