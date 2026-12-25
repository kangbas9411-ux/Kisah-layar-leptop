package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ExampleRobolectricTest {

    @Test
    fun `app name matches KisahLayar`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val appName = context.getString(R.string.app_name)
        assertEquals("KisahLayar", appName)
    }

    @Test
    fun `starter story seeds and new story persists in Room`() = runTest {
        val app = ApplicationProvider.getApplicationContext<KisahApplication>()
        val repo = app.storyRepository
        repo.ensureStarterStorySeeded()

        val initial = repo.stories.first()
        assertTrue(initial.isNotEmpty())
        assertEquals("Senja di Pelabuhan", initial.first().story.title)

        val createdId = repo.createStory(
            title = "Night Ferry",
            synopsis = "Crossing the strait",
            mood = "Documentary"
        )
        val updated = repo.stories.first()
        assertTrue(updated.any { it.story.id == createdId && it.story.title == "Night Ferry" })
    }
}
