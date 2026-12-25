package com.example.ui.studio

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Clear
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.GraphicEq
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.R
import com.example.data.local.StoryWithScenes
import com.example.media.formatDurationShort
import com.example.ui.components.StoryArtwork
import com.example.ui.components.StudioPresetArts
import com.example.ui.theme.CinemaAmber
import com.example.ui.theme.CinemaAmberDark
import com.example.ui.theme.ObsidianBg
import com.example.ui.theme.RecordCoral
import com.example.ui.theme.StudioMuted
import com.example.ui.theme.StudioOutline
import com.example.ui.theme.StudioSurface
import com.example.ui.theme.StudioSurfaceElevated
import com.example.ui.theme.WarmIvory
import com.example.ui.theme.WaveTeal
import com.example.ui.theme.WaveTealDark

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StudioHubScreen(
    onOpenEditor: (Long) -> Unit,
    onOpenTheater: (Long) -> Unit,
    onOpenTeleprompter: (Long) -> Unit,
    viewModel: StudioHubViewModel = viewModel()
) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    var showCreateSheet by remember { mutableStateOf(false) }
    var storyToDelete by remember { mutableStateOf<StoryWithScenes?>(null) }

    Scaffold(
        containerColor = ObsidianBg,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { showCreateSheet = true },
                containerColor = CinemaAmber,
                contentColor = ObsidianBg,
                shape = RoundedCornerShape(18.dp),
                modifier = Modifier
                    .navigationBarsPadding()
                    .testTag("create_story_fab"),
                icon = {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = null
                    )
                },
                text = {
                    Text(
                        text = stringResource(R.string.new_story),
                        style = MaterialTheme.typography.labelLarge
                    )
                }
            )
        }
    ) { innerPadding ->
        LazyVerticalGrid(
            columns = GridCells.Adaptive(minSize = 310.dp),
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            contentPadding = PaddingValues(bottom = 104.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                StudioHeroBanner(
                    totalStories = uiState.totalStoriesCount,
                    totalVoicedScenes = uiState.totalVoicedScenes,
                    onQuickCreate = { showCreateSheet = true }
                )
            }

            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    OutlinedTextField(
                        value = uiState.searchQuery,
                        onValueChange = viewModel::updateSearchQuery,
                        placeholder = {
                            Text(
                                text = "Search stories, scripts, or moods...",
                                color = StudioMuted
                            )
                        },
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Rounded.Search,
                                contentDescription = "Search",
                                tint = CinemaAmber
                            )
                        },
                        trailingIcon = {
                            if (uiState.searchQuery.isNotEmpty()) {
                                IconButton(onClick = { viewModel.updateSearchQuery("") }) {
                                    Icon(
                                        imageVector = Icons.Rounded.Clear,
                                        contentDescription = "Clear search",
                                        tint = StudioMuted
                                    )
                                }
                            }
                        },
                        singleLine = true,
                        shape = RoundedCornerShape(16.dp),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = CinemaAmber,
                            unfocusedBorderColor = StudioOutline,
                            focusedContainerColor = StudioSurface,
                            unfocusedContainerColor = StudioSurface,
                            focusedTextColor = WarmIvory,
                            unfocusedTextColor = WarmIvory
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("studio_search_input")
                    )

                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(MoodFilter.entries) { mood ->
                            val selected = uiState.selectedMood == mood
                            FilterChip(
                                selected = selected,
                                onClick = { viewModel.selectMood(mood) },
                                label = {
                                    Text(
                                        text = mood.label,
                                        style = MaterialTheme.typography.labelLarge
                                    )
                                },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = CinemaAmber,
                                    selectedLabelColor = ObsidianBg,
                                    containerColor = StudioSurface,
                                    labelColor = StudioMuted
                                ),
                                border = FilterChipDefaults.filterChipBorder(
                                    enabled = true,
                                    selected = selected,
                                    borderColor = StudioOutline,
                                    selectedBorderColor = CinemaAmber
                                ),
                                modifier = Modifier.testTag("mood_chip_${mood.name.lowercase()}")
                            )
                        }
                    }
                }
            }

            if (!uiState.isLoading && uiState.stories.isEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    EmptyStudioCard(
                        hasFilter = uiState.searchQuery.isNotBlank() || uiState.selectedMood != MoodFilter.ALL,
                        onResetFilters = {
                            viewModel.updateSearchQuery("")
                            viewModel.selectMood(MoodFilter.ALL)
                        },
                        onCreateStory = { showCreateSheet = true }
                    )
                }
            } else {
                items(
                    items = uiState.stories,
                    key = { it.story.id }
                ) { item ->
                    StoryProjectCard(
                        storyWithScenes = item,
                        onOpenEditor = { onOpenEditor(item.story.id) },
                        onOpenTheater = { onOpenTheater(item.story.id) },
                        onOpenTeleprompter = { onOpenTeleprompter(item.story.id) },
                        onRequestDelete = { storyToDelete = item },
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )
                }
            }
        }
    }

    if (showCreateSheet) {
        CreateStoryBottomSheet(
            onDismiss = { showCreateSheet = false },
            onCreate = { title, synopsis, mood, coverKey ->
                showCreateSheet = false
                viewModel.createStory(title, synopsis, mood, coverKey, onOpenEditor)
            }
        )
    }

    storyToDelete?.let { target ->
        AlertDialog(
            onDismissRequest = { storyToDelete = null },
            containerColor = StudioSurfaceElevated,
            titleContentColor = WarmIvory,
            textContentColor = StudioMuted,
            title = {
                Text(
                    text = "Delete \"${target.story.title}\"?",
                    style = MaterialTheme.typography.headlineMedium
                )
            },
            text = {
                Text(
                    text = "This removes all ${target.scenes.size} scenes and any voiceover recordings stored for this story."
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        viewModel.deleteStory(target)
                        storyToDelete = null
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = RecordCoral,
                        contentColor = WarmIvory
                    ),
                    modifier = Modifier.testTag("confirm_delete_story_button")
                ) {
                    Text("Delete")
                }
            },
            dismissButton = {
                TextButton(onClick = { storyToDelete = null }) {
                    Text("Cancel", color = StudioMuted)
                }
            }
        )
    }
}

@Composable
private fun StudioHeroBanner(
    totalStories: Int,
    totalVoicedScenes: Int,
    onQuickCreate: () -> Unit
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(276.dp)
    ) {
        Image(
            painter = painterResource(id = R.drawable.img_studio_hero),
            contentDescription = "KisahLayar Studio soundstage",
            modifier = Modifier.fillMaxSize(),
            contentScale = ContentScale.Crop
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(
                            ObsidianBg.copy(alpha = 0.45f),
                            ObsidianBg.copy(alpha = 0.65f),
                            ObsidianBg
                        )
                    )
                )
        )

        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .padding(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    color = CinemaAmberDark.copy(alpha = 0.85f),
                    shape = RoundedCornerShape(99.dp),
                    modifier = Modifier.border(
                        1.dp,
                        CinemaAmber.copy(alpha = 0.45f),
                        RoundedCornerShape(99.dp)
                    )
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.GraphicEq,
                            contentDescription = null,
                            tint = CinemaAmber,
                            modifier = Modifier.size(16.dp)
                        )
                        Text(
                            text = "AUDIO-VISUAL SUITE",
                            style = MaterialTheme.typography.labelSmall,
                            color = CinemaAmber
                        )
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    StudioStatPill(
                        label = "$totalStories Stories",
                        accent = WarmIvory
                    )
                    StudioStatPill(
                        label = "$totalVoicedScenes Voiced",
                        accent = WaveTeal
                    )
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = stringResource(R.string.studio_title),
                    style = MaterialTheme.typography.displayLarge,
                    color = WarmIvory
                )
                Text(
                    text = stringResource(R.string.studio_subtitle),
                    style = MaterialTheme.typography.bodyMedium,
                    color = WarmIvory.copy(alpha = 0.85f)
                )
                Spacer(modifier = Modifier.height(4.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Button(
                        onClick = onQuickCreate,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = CinemaAmber,
                            contentColor = ObsidianBg
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.testTag("hero_new_story_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.AutoAwesome,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Start New Story")
                    }
                }
            }
        }
    }
}

@Composable
private fun StudioStatPill(label: String, accent: Color) {
    Surface(
        color = StudioSurface.copy(alpha = 0.86f),
        shape = RoundedCornerShape(99.dp),
        modifier = Modifier.border(1.dp, StudioOutline, RoundedCornerShape(99.dp))
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = accent,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
        )
    }
}

@Composable
private fun StoryProjectCard(
    storyWithScenes: StoryWithScenes,
    onOpenEditor: () -> Unit,
    onOpenTheater: () -> Unit,
    onOpenTeleprompter: () -> Unit,
    onRequestDelete: () -> Unit,
    modifier: Modifier = Modifier
) {
    val story = storyWithScenes.story
    val sceneCount = storyWithScenes.scenes.size
    val voicedCount = storyWithScenes.narratedCount
    val durationText = formatDurationShort(storyWithScenes.totalDurationMs)

    Surface(
        color = StudioSurface,
        shape = RoundedCornerShape(20.dp),
        modifier = modifier
            .fillMaxWidth()
            .border(1.dp, StudioOutline, RoundedCornerShape(20.dp))
            .clip(RoundedCornerShape(20.dp))
            .clickable(onClick = onOpenEditor)
            .testTag("story_card_${story.id}")
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(176.dp)
            ) {
                StoryArtwork(
                    imageKey = story.coverArtKey,
                    contentDescription = "${story.title} cover frame",
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Black.copy(alpha = 0.2f),
                                    Color.Transparent,
                                    StudioSurface.copy(alpha = 0.96f)
                                )
                            )
                        )
                )

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Surface(
                        color = ObsidianBg.copy(alpha = 0.8f),
                        shape = RoundedCornerShape(99.dp),
                        modifier = Modifier.border(
                            1.dp,
                            CinemaAmber.copy(alpha = 0.5f),
                            RoundedCornerShape(99.dp)
                        )
                    ) {
                        Text(
                            text = story.mood.uppercase(),
                            style = MaterialTheme.typography.labelSmall,
                            color = CinemaAmber,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                        )
                    }

                    Surface(
                        color = ObsidianBg.copy(alpha = 0.8f),
                        shape = RoundedCornerShape(99.dp)
                    ) {
                        Text(
                            text = "$durationText  •  $sceneCount scenes",
                            style = MaterialTheme.typography.labelMedium,
                            color = WarmIvory,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                        )
                    }
                }

                IconButton(
                    onClick = onOpenTheater,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(12.dp)
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(CinemaAmber)
                        .testTag("play_theater_${story.id}")
                ) {
                    Icon(
                        imageVector = Icons.Rounded.PlayArrow,
                        contentDescription = "Play Theater Preview",
                        tint = ObsidianBg,
                        modifier = Modifier.size(28.dp)
                    )
                }
            }

            Column(
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(
                    text = story.title,
                    style = MaterialTheme.typography.headlineMedium,
                    color = WarmIvory,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )

                if (story.synopsis.isNotBlank()) {
                    Text(
                        text = story.synopsis,
                        style = MaterialTheme.typography.bodyMedium,
                        color = StudioMuted,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Surface(
                        color = if (voicedCount > 0) WaveTealDark else StudioSurfaceElevated,
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Mic,
                                contentDescription = null,
                                tint = if (voicedCount > 0) WaveTeal else StudioMuted,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                text = "$voicedCount/$sceneCount voiced",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (voicedCount > 0) WaveTeal else StudioMuted
                            )
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        OutlinedButton(
                            onClick = onOpenTeleprompter,
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier
                                .minimumInteractiveComponentSize()
                                .testTag("teleprompter_button_${story.id}")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Mic,
                                contentDescription = null,
                                tint = WaveTeal,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "Booth",
                                style = MaterialTheme.typography.labelLarge,
                                color = WaveTeal
                            )
                        }

                        IconButton(
                            onClick = onOpenEditor,
                            modifier = Modifier.testTag("edit_story_${story.id}")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Edit,
                                contentDescription = "Edit Storyboard",
                                tint = CinemaAmber
                            )
                        }

                        IconButton(
                            onClick = onRequestDelete,
                            modifier = Modifier.testTag("delete_story_${story.id}")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.DeleteOutline,
                                contentDescription = "Delete Story",
                                tint = StudioMuted
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyStudioCard(
    hasFilter: Boolean,
    onResetFilters: () -> Unit,
    onCreateStory: () -> Unit
) {
    Surface(
        color = StudioSurface,
        shape = RoundedCornerShape(22.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .border(1.dp, StudioOutline, RoundedCornerShape(22.dp))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(64.dp)
                    .clip(CircleShape)
                    .background(CinemaAmberDark),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.Movie,
                    contentDescription = null,
                    tint = CinemaAmber,
                    modifier = Modifier.size(32.dp)
                )
            }
            Text(
                text = if (hasFilter) "No Matching Stories" else stringResource(R.string.empty_studio_title),
                style = MaterialTheme.typography.headlineMedium,
                color = WarmIvory
            )
            Text(
                text = if (hasFilter) {
                    "Try clearing your search or switching mood filters."
                } else {
                    stringResource(R.string.empty_studio_body)
                },
                style = MaterialTheme.typography.bodyMedium,
                color = StudioMuted
            )
            if (hasFilter) {
                OutlinedButton(onClick = onResetFilters) {
                    Text("Reset Filters", color = CinemaAmber)
                }
            } else {
                Button(
                    onClick = onCreateStory,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = CinemaAmber,
                        contentColor = ObsidianBg
                    )
                ) {
                    Text("Create First Story")
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CreateStoryBottomSheet(
    onDismiss: () -> Unit,
    onCreate: (title: String, synopsis: String, mood: String, coverKey: String) -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var title by remember { mutableStateOf("") }
    var synopsis by remember { mutableStateOf("") }
    var selectedMood by remember { mutableStateOf("Cinema") }
    var selectedCover by remember { mutableStateOf(StudioPresetArts.first().key) }
    val moods = listOf("Cinema", "Documentary", "Poetry", "Podcast")

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = StudioSurfaceElevated,
        contentColor = WarmIvory
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Text(
                text = "New KisahLayar Story",
                style = MaterialTheme.typography.headlineMedium,
                color = WarmIvory
            )

            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                label = { Text("Story Title") },
                placeholder = { Text("e.g., Midnight Tram in Kota Tua") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("new_story_title_input")
            )

            OutlinedTextField(
                value = synopsis,
                onValueChange = { synopsis = it },
                label = { Text("Synopsis / Premise") },
                placeholder = { Text("Brief mood or narrator direction...") },
                minLines = 2,
                maxLines = 3,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("new_story_synopsis_input")
            )

            Text(
                text = "GENRE / MOOD",
                style = MaterialTheme.typography.labelSmall,
                color = StudioMuted
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(moods) { mood ->
                    val isSelected = selectedMood == mood
                    FilterChip(
                        selected = isSelected,
                        onClick = { selectedMood = mood },
                        label = { Text(mood) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = CinemaAmber,
                            selectedLabelColor = ObsidianBg
                        )
                    )
                }
            }

            Text(
                text = "OPENING FRAME ARTWORK",
                style = MaterialTheme.typography.labelSmall,
                color = StudioMuted
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(StudioPresetArts) { preset ->
                    val isSelected = selectedCover == preset.key
                    Box(
                        modifier = Modifier
                            .width(96.dp)
                            .height(66.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .border(
                                width = if (isSelected) 2.dp else 1.dp,
                                color = if (isSelected) CinemaAmber else StudioOutline,
                                shape = RoundedCornerShape(12.dp)
                            )
                            .clickable { selectedCover = preset.key }
                    ) {
                        Image(
                            painter = painterResource(id = preset.resId),
                            contentDescription = preset.label,
                            modifier = Modifier.fillMaxSize(),
                            contentScale = ContentScale.Crop
                        )
                    }
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp, bottom = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedButton(
                    onClick = onDismiss,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Text("Cancel", color = StudioMuted)
                }
                Button(
                    onClick = {
                        onCreate(
                            title.ifBlank { "Untitled Story" },
                            synopsis,
                            selectedMood,
                            selectedCover
                        )
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = CinemaAmber,
                        contentColor = ObsidianBg
                    ),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .weight(1.4f)
                        .testTag("create_story_submit_button")
                ) {
                    Text("Open Storyboard")
                }
            }
        }
    }
}
