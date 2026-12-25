package com.example

import android.app.Application
import com.example.data.StoryRepository
import com.example.data.local.KisahDatabase
import com.example.media.MediaStorageManager

class KisahApplication : Application() {
    val database: KisahDatabase by lazy { KisahDatabase.getInstance(this) }
    val mediaStorageManager: MediaStorageManager by lazy { MediaStorageManager(this) }
    val storyRepository: StoryRepository by lazy {
        StoryRepository(
            storyDao = database.storyDao(),
            mediaStorage = mediaStorageManager
        )
    }
}
