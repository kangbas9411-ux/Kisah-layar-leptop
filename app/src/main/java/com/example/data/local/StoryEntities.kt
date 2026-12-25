package com.example.data.local

import androidx.room.Embedded
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey
import androidx.room.Relation

@Entity(tableName = "stories")
data class StoryEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0L,
    val title: String,
    val synopsis: String,
    val mood: String,
    val coverArtKey: String,
    val bgMusicPath: String? = null,
    val bgMusicLabel: String? = null,
    val bgMusicVolume: Float = 0.25f,
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis()
)

@Entity(
    tableName = "scenes",
    foreignKeys = [
        ForeignKey(
            entity = StoryEntity::class,
            parentColumns = ["id"],
            childColumns = ["storyId"],
            onDelete = ForeignKey.CASCADE
        )
    ],
    indices = [Index(value = ["storyId"])]
)
data class SceneEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0L,
    val storyId: Long,
    val orderIndex: Int,
    val title: String,
    val scriptText: String,
    val imageKey: String,
    val audioPath: String? = null,
    val audioDurationMs: Long = 0L,
    val slideDurationMs: Long = 6000L,
    val motionStyle: String = MOTION_KEN_BURNS
) {
    companion object {
        const val MOTION_KEN_BURNS = "KEN_BURNS"
        const val MOTION_CROSSFADE = "CROSSFADE"
        const val MOTION_SLIDE = "SLIDE"
    }

    val effectiveDurationMs: Long
        get() = if (!audioPath.isNullOrBlank() && audioDurationMs > 0L) {
            audioDurationMs
        } else {
            slideDurationMs.coerceAtLeast(3000L)
        }
}

data class StoryWithScenes(
    @Embedded val story: StoryEntity,
    @Relation(
        parentColumn = "id",
        entityColumn = "storyId"
    )
    val rawScenes: List<SceneEntity>
) {
    val scenes: List<SceneEntity>
        get() = rawScenes.sortedBy { it.orderIndex }

    val totalDurationMs: Long
        get() = scenes.sumOf { it.effectiveDurationMs }

    val narratedCount: Int
        get() = scenes.count { !it.audioPath.isNullOrBlank() }
}
