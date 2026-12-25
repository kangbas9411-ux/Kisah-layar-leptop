package com.example.data

import android.net.Uri
import com.example.data.local.SceneEntity
import com.example.data.local.StoryDao
import com.example.data.local.StoryEntity
import com.example.data.local.StoryWithScenes
import com.example.media.MediaStorageManager
import kotlinx.coroutines.flow.Flow
import java.io.File

class StoryRepository(
    private val storyDao: StoryDao,
    private val mediaStorage: MediaStorageManager
) {
    val stories: Flow<List<StoryWithScenes>> = storyDao.observeAllStories()

    fun observeStory(storyId: Long): Flow<StoryWithScenes?> = storyDao.observeStoryById(storyId)

    suspend fun ensureStarterStorySeeded() {
        if (storyDao.getStoryCount() > 0) return
        val now = System.currentTimeMillis()
        val storyId = storyDao.insertStory(
            StoryEntity(
                title = "Senja di Pelabuhan",
                synopsis = "A twilight harbor memoir narrated across three visual frames — edit any scene, replace visuals, or record your own voiceover.",
                mood = "Cinema",
                coverArtKey = "drawable:img_story_harbor",
                createdAt = now,
                updatedAt = now
            )
        )
        val starterScenes = listOf(
            SceneEntity(
                storyId = storyId,
                orderIndex = 0,
                title = "Golden Pier",
                scriptText = "As the tide settles along the wooden pier, the sails of the pinisi catch the final amber light of dusk.",
                imageKey = "drawable:img_story_harbor",
                slideDurationMs = 7000L,
                motionStyle = SceneEntity.MOTION_KEN_BURNS
            ),
            SceneEntity(
                storyId = storyId,
                orderIndex = 1,
                title = "River Lanterns",
                scriptText = "Downstream, paper lanterns drift past quiet stalls, turning every ripple into a warm reflection.",
                imageKey = "drawable:img_story_lantern",
                slideDurationMs = 7000L,
                motionStyle = SceneEntity.MOTION_CROSSFADE
            ),
            SceneEntity(
                storyId = storyId,
                orderIndex = 2,
                title = "Morning Canopy",
                scriptText = "By dawn, sunlight pierces the rainforest mist and a new chapter begins beyond the coast.",
                imageKey = "drawable:img_story_forest",
                slideDurationMs = 6500L,
                motionStyle = SceneEntity.MOTION_SLIDE
            )
        )
        storyDao.insertScenes(starterScenes)
    }

    suspend fun createStory(
        title: String,
        synopsis: String,
        mood: String,
        coverArtKey: String = "drawable:img_story_harbor"
    ): Long {
        val now = System.currentTimeMillis()
        val storyId = storyDao.insertStory(
            StoryEntity(
                title = title.trim().ifBlank { "Untitled Story" },
                synopsis = synopsis.trim(),
                mood = mood,
                coverArtKey = coverArtKey,
                createdAt = now,
                updatedAt = now
            )
        )
        storyDao.insertScene(
            SceneEntity(
                storyId = storyId,
                orderIndex = 0,
                title = "Opening Frame",
                scriptText = "Set the scene here. Tap Edit Script or open the Teleprompter Booth to record your voiceover.",
                imageKey = coverArtKey,
                slideDurationMs = 6000L,
                motionStyle = SceneEntity.MOTION_KEN_BURNS
            )
        )
        return storyId
    }

    suspend fun updateStory(story: StoryEntity) {
        storyDao.updateStory(story.copy(updatedAt = System.currentTimeMillis()))
    }

    suspend fun deleteStory(storyWithScenes: StoryWithScenes) {
        storyWithScenes.scenes.forEach { scene ->
            mediaStorage.deleteLocalFileIfOwned(scene.audioPath)
            mediaStorage.deleteLocalFileIfOwned(scene.imageKey)
        }
        mediaStorage.deleteLocalFileIfOwned(storyWithScenes.story.bgMusicPath)
        mediaStorage.deleteLocalFileIfOwned(storyWithScenes.story.coverArtKey)
        storyDao.deleteStoryById(storyWithScenes.story.id)
    }

    suspend fun addScene(storyId: Long): Long {
        val existing = storyDao.getScenesForStoryOnce(storyId)
        val nextIndex = (existing.maxOfOrNull { it.orderIndex } ?: -1) + 1
        val presets = listOf(
            "drawable:img_story_harbor",
            "drawable:img_story_lantern",
            "drawable:img_story_forest"
        )
        val sceneId = storyDao.insertScene(
            SceneEntity(
                storyId = storyId,
                orderIndex = nextIndex,
                title = "Scene ${nextIndex + 1}",
                scriptText = "Write your narration cue or subtitle for Scene ${nextIndex + 1}...",
                imageKey = presets[nextIndex % presets.size],
                slideDurationMs = 6000L,
                motionStyle = SceneEntity.MOTION_KEN_BURNS
            )
        )
        touchStory(storyId)
        return sceneId
    }

    suspend fun updateScene(scene: SceneEntity) {
        storyDao.updateScene(scene)
        touchStory(scene.storyId)
    }

    suspend fun deleteScene(scene: SceneEntity) {
        mediaStorage.deleteLocalFileIfOwned(scene.audioPath)
        mediaStorage.deleteLocalFileIfOwned(scene.imageKey)
        storyDao.deleteSceneById(scene.id)
        val remaining = storyDao.getScenesForStoryOnce(scene.storyId)
        val reindexed = remaining.mapIndexed { idx, item -> item.copy(orderIndex = idx) }
        if (reindexed.isNotEmpty()) {
            storyDao.updateScenes(reindexed)
        }
        touchStory(scene.storyId)
    }

    suspend fun moveScene(storyId: Long, sceneId: Long, direction: Int) {
        val scenes = storyDao.getScenesForStoryOnce(storyId).toMutableList()
        val currentIdx = scenes.indexOfFirst { it.id == sceneId }
        val targetIdx = currentIdx + direction
        if (currentIdx == -1 || targetIdx !in scenes.indices) return
        val item = scenes.removeAt(currentIdx)
        scenes.add(targetIdx, item)
        val updated = scenes.mapIndexed { idx, scene -> scene.copy(orderIndex = idx) }
        storyDao.updateScenes(updated)
        touchStory(storyId)
    }

    suspend fun attachSceneImageFromPicker(scene: SceneEntity, uri: Uri): SceneEntity? {
        val copiedKey = mediaStorage.copyImageFromUri(uri) ?: return null
        if (scene.imageKey.startsWith("file:")) {
            mediaStorage.deleteLocalFileIfOwned(scene.imageKey)
        }
        val updated = scene.copy(imageKey = copiedKey)
        storyDao.updateScene(updated)
        if (scene.orderIndex == 0) {
            storyDao.getStoryByIdOnce(scene.storyId)?.story?.let { story ->
                storyDao.updateStory(story.copy(coverArtKey = copiedKey, updatedAt = System.currentTimeMillis()))
            }
        } else {
            touchStory(scene.storyId)
        }
        return updated
    }

    suspend fun attachScenePresetImage(scene: SceneEntity, drawableKey: String): SceneEntity {
        if (scene.imageKey.startsWith("file:")) {
            mediaStorage.deleteLocalFileIfOwned(scene.imageKey)
        }
        val updated = scene.copy(imageKey = drawableKey)
        storyDao.updateScene(updated)
        if (scene.orderIndex == 0) {
            storyDao.getStoryByIdOnce(scene.storyId)?.story?.let { story ->
                storyDao.updateStory(story.copy(coverArtKey = drawableKey, updatedAt = System.currentTimeMillis()))
            }
        } else {
            touchStory(scene.storyId)
        }
        return updated
    }

    suspend fun saveVoiceoverTake(scene: SceneEntity, filePath: String, durationMs: Long): SceneEntity {
        if (!scene.audioPath.isNullOrBlank() && scene.audioPath != filePath) {
            mediaStorage.deleteLocalFileIfOwned(scene.audioPath)
        }
        val updated = scene.copy(audioPath = filePath, audioDurationMs = durationMs)
        storyDao.updateScene(updated)
        touchStory(scene.storyId)
        return updated
    }

    suspend fun clearVoiceoverTake(scene: SceneEntity): SceneEntity {
        mediaStorage.deleteLocalFileIfOwned(scene.audioPath)
        val updated = scene.copy(audioPath = null, audioDurationMs = 0L)
        storyDao.updateScene(updated)
        touchStory(scene.storyId)
        return updated
    }

    suspend fun attachBackgroundMusic(story: StoryEntity, uri: Uri): StoryEntity? {
        val result = mediaStorage.copyAudioFromUri(uri) ?: return null
        mediaStorage.deleteLocalFileIfOwned(story.bgMusicPath)
        val updated = story.copy(
            bgMusicPath = result.first,
            bgMusicLabel = result.second,
            updatedAt = System.currentTimeMillis()
        )
        storyDao.updateStory(updated)
        return updated
    }

    suspend fun clearBackgroundMusic(story: StoryEntity): StoryEntity {
        mediaStorage.deleteLocalFileIfOwned(story.bgMusicPath)
        val updated = story.copy(
            bgMusicPath = null,
            bgMusicLabel = null,
            updatedAt = System.currentTimeMillis()
        )
        storyDao.updateStory(updated)
        return updated
    }

    fun createVoiceoverTargetFile(storyId: Long, sceneId: Long): File =
        mediaStorage.createVoiceoverFile(storyId, sceneId)

    suspend fun exportScriptUri(storyWithScenes: StoryWithScenes): Uri? =
        mediaStorage.exportScriptFileUri(storyWithScenes)

    fun getVoiceoverShareUri(audioPath: String): Uri? =
        mediaStorage.getShareableUriForFile(audioPath)

    private suspend fun touchStory(storyId: Long) {
        storyDao.getStoryByIdOnce(storyId)?.story?.let { story ->
            storyDao.updateStory(story.copy(updatedAt = System.currentTimeMillis()))
        }
    }
}
