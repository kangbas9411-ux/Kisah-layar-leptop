package com.example.ui.teleprompter

import android.Manifest
import android.app.Application
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.FiberManualRecord
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.media.formatTimecodeDetailed
import com.example.ui.components.KeepScreenAwakeEffect
import com.example.ui.components.LiveWaveformCanvas
import com.example.ui.components.StoryArtwork
import com.example.ui.editor.StoryEditorViewModel
import com.example.ui.theme.CinemaAmber
import com.example.ui.theme.ObsidianBg
import com.example.ui.theme.PlusJakartaFamily
import com.example.ui.theme.RecordCoral
import com.example.ui.theme.RecordCoralDark
import com.example.ui.theme.StudioMonoTimecode
import com.example.ui.theme.StudioMuted
import com.example.ui.theme.StudioOutline
import com.example.ui.theme.StudioSurface
import com.example.ui.theme.StudioSurfaceElevated
import com.example.ui.theme.WarmIvory
import com.example.ui.theme.WaveTeal
import com.example.ui.theme.WaveTealDark
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TeleprompterScreen(
    storyId: Long,
    onNavigateBack: () -> Unit,
    onOpenTheater: (Long) -> Unit
) {
    val context = LocalContext.current
    val viewModel: StoryEditorViewModel = viewModel(
        key = "teleprompter_$storyId",
        factory = StoryEditorViewModel.factory(storyId, context.applicationContext as Application)
    )
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()

    var hasMicPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
        )
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        hasMicPermission = granted
        if (granted) {
            viewModel.startRecordingForActiveScene()
        }
    }

    var isAutoScrolling by remember { mutableStateOf(false) }
    var scrollSpeed by remember { mutableFloatStateOf(1.2f) }
    var fontSizeSp by remember { mutableFloatStateOf(28f) }
    val scriptScrollState = rememberScrollState()

    KeepScreenAwakeEffect(enabled = true)

    DisposableEffect(Unit) {
        onDispose { viewModel.stopAllAudio() }
    }

    BackHandler {
        viewModel.stopAllAudio()
        onNavigateBack()
    }

    val activeScene = uiState.activeScene
    val scenes = uiState.storyWithScenes?.scenes.orEmpty()
    val currentIndex = scenes.indexOfFirst { it.id == activeScene?.id }.coerceAtLeast(0)

    LaunchedEffect(activeScene?.id) {
        scriptScrollState.scrollTo(0)
    }

    LaunchedEffect(isAutoScrolling, scrollSpeed, activeScene?.id) {
        while (isAutoScrolling && scriptScrollState.value < scriptScrollState.maxValue) {
            val delta = (scrollSpeed * 2.2f).toInt().coerceAtLeast(1)
            scriptScrollState.scrollTo((scriptScrollState.value + delta).coerceAtMost(scriptScrollState.maxValue))
            delay(32L)
        }
        if (isAutoScrolling && scriptScrollState.value >= scriptScrollState.maxValue) {
            isAutoScrolling = false
        }
    }

    Scaffold(
        containerColor = ObsidianBg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = ObsidianBg,
                    titleContentColor = WarmIvory
                ),
                navigationIcon = {
                    IconButton(
                        onClick = {
                            viewModel.stopAllAudio()
                            onNavigateBack()
                        },
                        modifier = Modifier.testTag("teleprompter_back_button")
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = "Back",
                            tint = WarmIvory
                        )
                    }
                },
                title = {
                    Column {
                        Text(
                            text = "Teleprompter Booth",
                            style = MaterialTheme.typography.titleMedium,
                            color = WarmIvory
                        )
                        Text(
                            text = uiState.storyWithScenes?.story?.title ?: "",
                            style = MaterialTheme.typography.bodySmall,
                            color = StudioMuted
                        )
                    }
                },
                actions = {
                    Button(
                        onClick = {
                            viewModel.stopAllAudio()
                            onOpenTheater(storyId)
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = CinemaAmber,
                            contentColor = ObsidianBg
                        ),
                        shape = RoundedCornerShape(12.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                        modifier = Modifier.padding(end = 10.dp)
                    ) {
                        Text("Theater")
                    }
                }
            )
        }
    ) { innerPadding ->
        if (activeScene == null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
                contentAlignment = Alignment.Center
            ) {
                Text("Loading Booth...", color = StudioMuted)
            }
            return@Scaffold
        }

        val isRecordingThisScene = uiState.recordingState.isRecording &&
            uiState.recordingState.activeSceneId == activeScene.id
        val isPlayingThisScene = uiState.playbackState.playingPath == activeScene.audioPath &&
            uiState.playbackState.isVoicePlaying
        val hasTake = !activeScene.audioPath.isNullOrBlank()

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            // Scene Reference Pill & Navigation
            Surface(
                color = StudioSurface,
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, StudioOutline, RoundedCornerShape(16.dp))
            ) {
                Row(
                    modifier = Modifier.padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    StoryArtwork(
                        imageKey = activeScene.imageKey,
                        contentDescription = activeScene.title,
                        modifier = Modifier
                            .size(52.dp)
                            .clip(RoundedCornerShape(10.dp))
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "SCENE ${currentIndex + 1} OF ${scenes.size}",
                            style = MaterialTheme.typography.labelSmall,
                            color = CinemaAmber
                        )
                        Text(
                            text = activeScene.title,
                            style = MaterialTheme.typography.titleMedium,
                            color = WarmIvory
                        )
                    }
                    IconButton(
                        onClick = {
                            if (currentIndex > 0) viewModel.selectScene(scenes[currentIndex - 1].id)
                        },
                        enabled = currentIndex > 0
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowLeft,
                            contentDescription = "Previous Scene",
                            tint = if (currentIndex > 0) WarmIvory else StudioOutline
                        )
                    }
                    IconButton(
                        onClick = {
                            if (currentIndex < scenes.size - 1) viewModel.selectScene(scenes[currentIndex + 1].id)
                        },
                        enabled = currentIndex < scenes.size - 1
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                            contentDescription = "Next Scene",
                            tint = if (currentIndex < scenes.size - 1) WarmIvory else StudioOutline
                        )
                    }
                }
            }

            // Teleprompter Script Stage
            Surface(
                color = StudioSurface,
                shape = RoundedCornerShape(22.dp),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .border(1.dp, StudioOutline, RoundedCornerShape(22.dp))
            ) {
                Column(modifier = Modifier.fillMaxSize()) {
                    // Eye-line guide bar
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(CinemaAmber.copy(alpha = 0.08f))
                            .padding(horizontal = 16.dp, vertical = 8.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "CUE LINE",
                                style = MaterialTheme.typography.labelSmall,
                                color = CinemaAmber
                            )
                            OutlinedButton(
                                onClick = { isAutoScrolling = !isAutoScrolling },
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                                shape = RoundedCornerShape(99.dp),
                                modifier = Modifier.testTag("teleprompter_autoscroll_toggle")
                            ) {
                                Icon(
                                    imageVector = if (isAutoScrolling) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                    contentDescription = null,
                                    tint = CinemaAmber,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = if (isAutoScrolling) "Pause Scroll" else "Auto-Scroll",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = CinemaAmber
                                )
                            }
                        }
                    }

                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .verticalScroll(scriptScrollState)
                            .padding(horizontal = 22.dp, vertical = 20.dp)
                    ) {
                        Text(
                            text = activeScene.scriptText.ifBlank { "No narration script written for this scene yet." },
                            fontFamily = PlusJakartaFamily,
                            fontWeight = FontWeight.Medium,
                            fontSize = fontSizeSp.sp,
                            lineHeight = (fontSizeSp * 1.42f).sp,
                            color = WarmIvory
                        )
                        Spacer(modifier = Modifier.height(140.dp))
                    }

                    // Speed & Font Size Sliders
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(StudioSurfaceElevated)
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Speed ${(scrollSpeed * 100).toInt()}%",
                                style = MaterialTheme.typography.labelSmall,
                                color = StudioMuted
                            )
                            Slider(
                                value = scrollSpeed,
                                onValueChange = { scrollSpeed = it },
                                valueRange = 0.5f..3.0f,
                                colors = SliderDefaults.colors(
                                    thumbColor = CinemaAmber,
                                    activeTrackColor = CinemaAmber
                                )
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Text ${fontSizeSp.toInt()}sp",
                                style = MaterialTheme.typography.labelSmall,
                                color = StudioMuted
                            )
                            Slider(
                                value = fontSizeSp,
                                onValueChange = { fontSizeSp = it },
                                valueRange = 20f..38f,
                                colors = SliderDefaults.colors(
                                    thumbColor = WaveTeal,
                                    activeTrackColor = WaveTeal
                                )
                            )
                        }
                    }
                }
            }

            // Bottom Voiceover Recording Console
            Surface(
                color = StudioSurfaceElevated,
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .border(
                        width = 1.dp,
                        color = if (isRecordingThisScene) RecordCoral else StudioOutline,
                        shape = RoundedCornerShape(20.dp)
                    )
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        LiveWaveformCanvas(
                            bars = uiState.recordingState.waveformBars,
                            isRecording = isRecordingThisScene,
                            isPlaying = isPlayingThisScene,
                            modifier = Modifier
                                .weight(1f)
                                .height(42.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(ObsidianBg)
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        )
                        Spacer(modifier = Modifier.width(12.dp))
                        Text(
                            text = when {
                                isRecordingThisScene -> formatTimecodeDetailed(uiState.recordingState.elapsedMs)
                                hasTake -> formatTimecodeDetailed(activeScene.audioDurationMs)
                                else -> "00:00.0"
                            },
                            style = StudioMonoTimecode,
                            color = if (isRecordingThisScene) RecordCoral else CinemaAmber
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Button(
                            onClick = {
                                if (!hasMicPermission) {
                                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                } else if (isRecordingThisScene) {
                                    isAutoScrolling = false
                                    viewModel.stopAndSaveRecording()
                                } else {
                                    isAutoScrolling = true
                                    viewModel.startRecordingForActiveScene()
                                }
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (isRecordingThisScene) RecordCoral else RecordCoralDark,
                                contentColor = WarmIvory
                            ),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier
                                .weight(1f)
                                .testTag("booth_record_button")
                        ) {
                            Icon(
                                imageVector = when {
                                    !hasMicPermission -> Icons.Rounded.Mic
                                    isRecordingThisScene -> Icons.Rounded.Stop
                                    else -> Icons.Rounded.FiberManualRecord
                                },
                                contentDescription = null,
                                tint = if (isRecordingThisScene) WarmIvory else RecordCoral
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = when {
                                    !hasMicPermission -> "Allow Mic"
                                    isRecordingThisScene -> "Stop & Save"
                                    else -> "Record + Scroll"
                                }
                            )
                        }

                        if (hasTake && !isRecordingThisScene) {
                            Button(
                                onClick = { viewModel.toggleVoicePlayback(activeScene) },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = WaveTealDark,
                                    contentColor = WaveTeal
                                ),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Icon(
                                    imageVector = if (isPlayingThisScene) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                    contentDescription = if (isPlayingThisScene) "Pause Take" else "Play Take"
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
