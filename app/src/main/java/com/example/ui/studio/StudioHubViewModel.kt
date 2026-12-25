package com.example.ui.studio

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.KisahApplication
import com.example.data.local.StoryWithScenes
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

enum class MoodFilter(val label: String) {
    ALL("All"),
    CINEMA("Cinema"),
    DOCUMENTARY("Documentary"),
    POETRY("Poetry"),
    PODCAST("Podcast")
}

data class StudioHubUiState(
    val stories: List<StoryWithScenes> = emptyList(),
    val totalStoriesCount: Int = 0,
    val totalVoicedScenes: Int = 0,
    val selectedMood: MoodFilter = MoodFilter.ALL,
    val searchQuery: String = "",
    val isLoading: Boolean = true
)

class StudioHubViewModel(application: Application) : AndroidViewModel(application) {
    private val repository = (application as KisahApplication).storyRepository

    private val selectedMood = MutableStateFlow(MoodFilter.ALL)
    private val searchQuery = MutableStateFlow("")
    private val seeded = MutableStateFlow(false)

    val uiState: StateFlow<StudioHubUiState> = combine(
        repository.stories,
        selectedMood,
        searchQuery,
        seeded
    ) { allStories, mood, query, isSeeded ->
        val filtered = allStories.filter { item ->
            val matchesMood = mood == MoodFilter.ALL || item.story.mood.equals(mood.label, ignoreCase = true)
            val q = query.trim()
            val matchesQuery = q.isEmpty() ||
                item.story.title.contains(q, ignoreCase = true) ||
                item.story.synopsis.contains(q, ignoreCase = true)
            matchesMood && matchesQuery
        }
        StudioHubUiState(
            stories = filtered,
            totalStoriesCount = allStories.size,
            totalVoicedScenes = allStories.sumOf { it.narratedCount },
            selectedMood = mood,
            searchQuery = query,
            isLoading = !isSeeded
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000L),
        initialValue = StudioHubUiState()
    )

    init {
        viewModelScope.launch {
            repository.ensureStarterStorySeeded()
            seeded.value = true
        }
    }

    fun selectMood(mood: MoodFilter) {
        selectedMood.value = mood
    }

    fun updateSearchQuery(query: String) {
        searchQuery.value = query
    }

    fun createStory(
        title: String,
        synopsis: String,
        mood: String,
        coverArtKey: String,
        onCreated: (Long) -> Unit
    ) {
        viewModelScope.launch {
            val id = repository.createStory(title, synopsis, mood, coverArtKey)
            onCreated(id)
        }
    }

    fun deleteStory(storyWithScenes: StoryWithScenes) {
        viewModelScope.launch {
            repository.deleteStory(storyWithScenes)
        }
    }
}
