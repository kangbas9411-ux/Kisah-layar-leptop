package com.example.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [StoryEntity::class, SceneEntity::class],
    version = 1,
    exportSchema = false
)
abstract class KisahDatabase : RoomDatabase() {
    abstract fun storyDao(): StoryDao

    companion object {
        @Volatile
        private var INSTANCE: KisahDatabase? = null

        fun getInstance(context: Context): KisahDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    KisahDatabase::class.java,
                    "kisahlayar_studio.db"
                ).build().also { INSTANCE = it }
            }
        }
    }
}
