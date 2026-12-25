package com.example.media

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import com.example.data.local.StoryWithScenes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

class MediaStorageManager(private val context: Context) {

    private val mediaDir: File
        get() = File(context.filesDir, "media").apply { if (!exists()) mkdirs() }

    private val audioDir: File
        get() = File(context.filesDir, "audio").apply { if (!exists()) mkdirs() }

    private val exportsDir: File
        get() = File(context.filesDir, "exports").apply { if (!exists()) mkdirs() }

    suspend fun copyImageFromUri(uri: Uri): String? = withContext(Dispatchers.IO) {
        runCatching {
            val destFile = File(mediaDir, "frame_${UUID.randomUUID()}.jpg")
            context.contentResolver.openInputStream(uri)?.use { input ->
                destFile.outputStream().use { output ->
                    input.copyTo(output)
                }
            } ?: return@runCatching null
            "file:${destFile.absolutePath}"
        }.getOrNull()
    }

    suspend fun copyAudioFromUri(uri: Uri): Pair<String, String>? = withContext(Dispatchers.IO) {
        runCatching {
            val displayName = resolveDisplayName(uri) ?: "Ambient Track.m4a"
            val ext = displayName.substringAfterLast('.', "m4a").take(6).ifBlank { "m4a" }
            val destFile = File(audioDir, "bgm_${UUID.randomUUID()}.$ext")
            context.contentResolver.openInputStream(uri)?.use { input ->
                destFile.outputStream().use { output ->
                    input.copyTo(output)
                }
            } ?: return@runCatching null
            destFile.absolutePath to displayName
        }.getOrNull()
    }

    fun createVoiceoverFile(storyId: Long, sceneId: Long): File {
        return File(audioDir, "vo_${storyId}_${sceneId}_${System.currentTimeMillis()}.m4a")
    }

    fun deleteLocalFileIfOwned(pathOrKey: String?) {
        if (pathOrKey.isNullOrBlank()) return
        val cleanPath = pathOrKey.removePrefix("file:")
        val file = File(cleanPath)
        if (file.exists() && file.absolutePath.startsWith(context.filesDir.absolutePath)) {
            file.delete()
        }
    }

    suspend fun exportScriptFileUri(storyWithScenes: StoryWithScenes): Uri? = withContext(Dispatchers.IO) {
        runCatching {
            val safeName = storyWithScenes.story.title
                .lowercase()
                .replace(Regex("[^a-z0-9]+"), "_")
                .trim('_')
                .ifBlank { "kisah_story" }
            val file = File(exportsDir, "${safeName}_script.txt")
            val content = buildString {
                appendLine("KISAHLAYAR STUDIO — STORYBOARD & VOICEOVER SCRIPT")
                appendLine("====================================================")
                appendLine("Title: ${storyWithScenes.story.title}")
                appendLine("Mood: ${storyWithScenes.story.mood}")
                if (storyWithScenes.story.synopsis.isNotBlank()) {
                    appendLine("Synopsis: ${storyWithScenes.story.synopsis}")
                }
                appendLine("Scenes: ${storyWithScenes.scenes.size}")
                appendLine()
                storyWithScenes.scenes.forEachIndexed { index, scene ->
                    appendLine("--- SCENE ${index + 1}: ${scene.title} [${scene.motionStyle}] ---")
                    appendLine("Duration: ${formatDurationShort(scene.effectiveDurationMs)}")
                    appendLine(scene.scriptText.ifBlank { "(No narration script)" })
                    appendLine()
                }
            }
            file.writeText(content)
            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        }.getOrNull()
    }

    fun getShareableUriForFile(filePath: String): Uri? {
        val file = File(filePath)
        if (!file.exists()) return null
        return runCatching {
            FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        }.getOrNull()
    }

    private fun resolveDisplayName(uri: Uri): String? {
        return context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) cursor.getString(idx) else null
                } else null
            }
    }
}

fun formatDurationShort(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val min = totalSec / 60L
    val sec = totalSec % 60L
    return "%02d:%02d".format(min, sec)
}

fun formatTimecodeDetailed(ms: Long): String {
    val clamped = ms.coerceAtLeast(0L)
    val min = (clamped / 1000L) / 60L
    val sec = (clamped / 1000L) % 60L
    val tenths = (clamped % 1000L) / 100L
    return "%02d:%02d.%d".format(min, sec, tenths)
}
