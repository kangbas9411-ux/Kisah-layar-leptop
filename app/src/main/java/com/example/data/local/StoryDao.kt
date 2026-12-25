package com.example.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface StoryDao {
    @Transaction
    @Query("SELECT * FROM stories ORDER BY updatedAt DESC")
    fun observeAllStories(): Flow<List<StoryWithScenes>>

    @Transaction
    @Query("SELECT * FROM stories WHERE id = :storyId")
    fun observeStoryById(storyId: Long): Flow<StoryWithScenes?>

    @Transaction
    @Query("SELECT * FROM stories WHERE id = :storyId")
    suspend fun getStoryByIdOnce(storyId: Long): StoryWithScenes?

    @Query("SELECT COUNT(*) FROM stories")
    suspend fun getStoryCount(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertStory(story: StoryEntity): Long

    @Update
    suspend fun updateStory(story: StoryEntity)

    @Query("DELETE FROM stories WHERE id = :storyId")
    suspend fun deleteStoryById(storyId: Long)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertScene(scene: SceneEntity): Long

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertScenes(scenes: List<SceneEntity>)

    @Update
    suspend fun updateScene(scene: SceneEntity)

    @Update
    suspend fun updateScenes(scenes: List<SceneEntity>)

    @Query("DELETE FROM scenes WHERE id = :sceneId")
    suspend fun deleteSceneById(sceneId: Long)

    @Query("SELECT * FROM scenes WHERE storyId = :storyId ORDER BY orderIndex ASC")
    suspend fun getScenesForStoryOnce(storyId: Long): List<SceneEntity>
}
