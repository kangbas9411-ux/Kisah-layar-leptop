package com.example.ui.editor

import android.Manifest
import android.app.Application
import android.content.Intent
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.data.local.SceneEntity
import com.example.media.formatDurationShort
import com.example.ui.components.KeepScreenAwakeEffect
import com.example.ui.components.PresetArtPickerRow
import com.example.ui.components.StoryArtwork
import com.example.ui.theme.CinemaAmber
import com.example.ui.theme.ObsidianBg
import com.example.ui.theme.RecordCoral
import com.example.ui.theme.StudioMuted
import com.example.ui.theme.StudioOutline
import com.example.ui.theme.StudioSurface
import com.example.ui.theme.StudioSurfaceElevated
import com.example.ui.theme.WarmIvory
import com.example.ui.theme.WaveTeal
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoryEditorScreen(
    storyId: Long,
    onNavigateBack: () -> Unit,
    onOpenTheater: (Long) -> Unit,
    onOpenTeleprompter: (Long) -> Unit
) {
    val context = LocalContext.current
    val viewModel: StoryEditorViewModel = viewModel(
        key = "editor_$storyId",
        factory = StoryEditorViewModel.factory(storyId, context.applicationContext as Application)
    )
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }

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

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        val scene = uiState.activeScene
        if (uri != null && scene != null) {
            viewModel.attachPhotoFromPicker(scene, uri)
        }
    }

    val audioPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            viewModel.attachBackgroundMusic(uri)
        }
    }

    KeepScreenAwakeEffect(enabled = uiState.recordingState.isRecording)

    DisposableEffect(Unit) {
        onDispose {
            viewModel.stopAllAudio()
        }
    }

    BackHandler {
        viewModel.stopAllAudio()
        onNavigateBack()
    }

    LaunchedEffect(uiState.statusMessage, uiState.recordingState.errorMessage) {
        val msg = uiState.statusMessage ?: uiState.recordingState.errorMessage
        if (!msg.isNullOrBlank()) {
            snackbarHostState.showSnackbar(msg)
            viewModel.clearStatusMessage()
        }
    }

    val storyWithScenes = uiState.storyWithScenes
    val activeScene = uiState.activeScene
    var showStoryMetaDialog by remember { mutableStateOf(false) }

    Scaffold(
        containerColor = ObsidianBg,
        snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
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
                        modifier = Modifier.testTag("editor_back_button")
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = "Back to Studio",
                            tint = WarmIvory
                        )
                    }
                },
                title = {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(enabled = storyWithScenes != null) {
                                showStoryMetaDialog = true
                            }
                            .padding(horizontal = 6.dp, vertical = 4.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f, fill = false)) {
                            Text(
                                text = storyWithScenes?.story?.title ?: "Loading Story...",
                                style = MaterialTheme.typography.titleLarge,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = "${storyWithScenes?.scenes?.size ?: 0} scenes • Tap to edit info",
                                style = MaterialTheme.typography.bodySmall,
                                color = StudioMuted
                            )
                        }
                        Spacer(modifier = Modifier.width(6.dp))
                        Icon(
                            imageVector = Icons.Rounded.Edit,
                            contentDescription = "Edit story title",
                            tint = CinemaAmber,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                },
                actions = {
                    IconButton(
                        onClick = {
                            viewModel.exportStoryScript { uri, title ->
                                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                    type = "text/plain"
                                    putExtra(Intent.EXTRA_STREAM, uri)
                                    putExtra(Intent.EXTRA_SUBJECT, "$title — KisahLayar Script")
                                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                }
                                context.startActivity(Intent.createChooser(shareIntent, "Share Story Script"))
                            }
                        },
                        modifier = Modifier.testTag("share_script_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Share,
                            contentDescription = "Share Story Script",
                            tint = WarmIvory
                        )
                    }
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
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                        modifier = Modifier
                            .padding(end = 8.dp)
                            .testTag("editor_play_theater_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PlayArrow,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Theater")
                    }
                }
            )
        }
    ) { innerPadding ->
        if (storyWithScenes == null || activeScene == null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
                contentAlignment = Alignment.Center
            ) {
                Text("Loading Storyboard...", color = StudioMuted)
            }
            return@Scaffold
        }

        // Local editable fields synchronized with activeScene.id
        var sceneTitle by remember(activeScene.id) { mutableStateOf(activeScene.title) }
        var sceneScript by remember(activeScene.id) { mutableStateOf(activeScene.scriptText) }
        var motionStyle by remember(activeScene.id) { mutableStateOf(activeScene.motionStyle) }
        var slideDurationMs by remember(activeScene.id) { mutableLongStateOf(activeScene.slideDurationMs) }

        LaunchedEffect(activeScene.id, sceneTitle, sceneScript, motionStyle, slideDurationMs) {
            if (
                sceneTitle != activeScene.title ||
                sceneScript != activeScene.scriptText ||
                motionStyle != activeScene.motionStyle ||
                slideDurationMs != activeScene.slideDurationMs
            ) {
                delay(320L)
                viewModel.updateSceneDetails(
                    scene = activeScene,
                    title = sceneTitle,
                    scriptText = sceneScript,
                    motionStyle = motionStyle,
                    slideDurationMs = slideDurationMs
                )
            }
        }

        val scrollState = rememberScrollState()
        val scenes = storyWithScenes.scenes
        val activeIndex = scenes.indexOfFirst { it.id == activeScene.id }.coerceAtLeast(0)

        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            val isWide = maxWidth >= 720.dp

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(scrollState)
                    .navigationBarsPadding()
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                // Scene Timeline Filmstrip
                SceneTimelineStrip(
                    scenes = scenes,
                    activeSceneId = activeScene.id,
                    onSelectScene = viewModel::selectScene,
                    onAddScene = viewModel::addScene
                )

                if (isWide) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                        verticalAlignment = Alignment.Top
                    ) {
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(16.dp)
                        ) {
                            SceneVisualWorkbenchCard(
                                scene = activeScene,
                                sceneIndex = activeIndex,
                                totalScenes = scenes.size,
                                motionStyle = motionStyle,
                                slideDurationMs = slideDurationMs,
                                onMotionStyleChange = { motionStyle = it },
                                onSlideDurationChange = { slideDurationMs = it },
                                onMoveEarlier = { viewModel.moveScene(activeScene.id, -1) },
                                onMoveLater = { viewModel.moveScene(activeScene.id, 1) },
                                onDeleteScene = { viewModel.deleteScene(activeScene) },
                                onPickPhoto = {
                                    photoPickerLauncher.launch(
                                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                                    )
                                },
                                onSelectPreset = { key ->
                                    viewModel.selectPresetArtwork(activeScene, key)
                                }
                            )
                            SoundtrackStripCard(
                                story = storyWithScenes.story,
                                onPickMusic = { audioPickerLauncher.launch(arrayOf("audio/*")) },
                                onVolumeChange = viewModel::updateBgmVolume,
                                onClearMusic = viewModel::clearBackgroundMusic
                            )
                        }

                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(16.dp)
                        ) {
                            SceneScriptEditorCard(
                                sceneTitle = sceneTitle,
                                sceneScript = sceneScript,
                                onTitleChange = { sceneTitle = it },
                                onScriptChange = { sceneScript = it }
                            )
                            VoiceoverDeckCard(
                                scene = activeScene,
                                recordingState = uiState.recordingState,
                                playbackState = uiState.playbackState,
                                hasMicPermission = hasMicPermission,
                                onRequestMicPermission = {
                                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                },
                                onStartRecording = viewModel::startRecordingForActiveScene,
                                onStopRecording = viewModel::stopAndSaveRecording,
                                onTogglePlayTake = { viewModel.toggleVoicePlayback(activeScene) },
                                onShareTake = {
                                    viewModel.shareSceneVoiceover(activeScene) { uri, subject ->
                                        val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                            type = "audio/*"
                                            putExtra(Intent.EXTRA_STREAM, uri)
                                            putExtra(Intent.EXTRA_SUBJECT, subject)
                                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                        }
                                        context.startActivity(Intent.createChooser(shareIntent, "Share Voiceover"))
                                    }
                                },
                                onDeleteTake = { viewModel.deleteVoiceover(activeScene) },
                                onOpenTeleprompter = {
                                    viewModel.stopAllAudio()
                                    onOpenTeleprompter(storyId)
                                }
                            )
                        }
                    }
                } else {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        SceneVisualWorkbenchCard(
                            scene = activeScene,
                            sceneIndex = activeIndex,
                            totalScenes = scenes.size,
                            motionStyle = motionStyle,
                            slideDurationMs = slideDurationMs,
                            onMotionStyleChange = { motionStyle = it },
                            onSlideDurationChange = { slideDurationMs = it },
                            onMoveEarlier = { viewModel.moveScene(activeScene.id, -1) },
                            onMoveLater = { viewModel.moveScene(activeScene.id, 1) },
                            onDeleteScene = { viewModel.deleteScene(activeScene) },
                            onPickPhoto = {
                                photoPickerLauncher.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                                )
                            },
                            onSelectPreset = { key ->
                                viewModel.selectPresetArtwork(activeScene, key)
                            }
                        )

                        SceneScriptEditorCard(
                            sceneTitle = sceneTitle,
                            sceneScript = sceneScript,
                            onTitleChange = { sceneTitle = it },
                            onScriptChange = { sceneScript = it }
                        )

                        VoiceoverDeckCard(
                            scene = activeScene,
                            recordingState = uiState.recordingState,
                            playbackState = uiState.playbackState,
                            hasMicPermission = hasMicPermission,
                            onRequestMicPermission = {
                                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                            },
                            onStartRecording = viewModel::startRecordingForActiveScene,
                            onStopRecording = viewModel::stopAndSaveRecording,
                            onTogglePlayTake = { viewModel.toggleVoicePlayback(activeScene) },
                            onShareTake = {
                                viewModel.shareSceneVoiceover(activeScene) { uri, subject ->
                                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                        type = "audio/*"
                                        putExtra(Intent.EXTRA_STREAM, uri)
                                        putExtra(Intent.EXTRA_SUBJECT, subject)
                                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                    }
                                    context.startActivity(Intent.createChooser(shareIntent, "Share Voiceover"))
                                }
                            },
                            onDeleteTake = { viewModel.deleteVoiceover(activeScene) },
                            onOpenTeleprompter = {
                                viewModel.stopAllAudio()
                                onOpenTeleprompter(storyId)
                            }
                        )

                        SoundtrackStripCard(
                            story = storyWithScenes.story,
                            onPickMusic = { audioPickerLauncher.launch(arrayOf("audio/*")) },
                            onVolumeChange = viewModel::updateBgmVolume,
                            onClearMusic = viewModel::clearBackgroundMusic
                        )
                    }
                }
            }
        }
    }

    if (showStoryMetaDialog && storyWithScenes != null) {
        EditStoryMetaDialog(
            initialTitle = storyWithScenes.story.title,
            initialSynopsis = storyWithScenes.story.synopsis,
            initialMood = storyWithScenes.story.mood,
            onDismiss = { showStoryMetaDialog = false },
            onSave = { title, synopsis, mood ->
                viewModel.updateStoryMetadata(title, synopsis, mood)
                showStoryMetaDialog = false
            }
        )
    }
}

@Composable
private fun SceneTimelineStrip(
    scenes: List<SceneEntity>,
    activeSceneId: Long,
    onSelectScene: (Long) -> Unit,
    onAddScene: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = "STORYBOARD TIMELINE",
            style = MaterialTheme.typography.labelSmall,
            color = StudioMuted,
            modifier = Modifier.padding(horizontal = 16.dp)
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            itemsIndexed(scenes, key = { _, s -> s.id }) { index, scene ->
                val isSelected = scene.id == activeSceneId
                val hasAudio = !scene.audioPath.isNullOrBlank()
                Box(
                    modifier = Modifier
                        .width(126.dp)
                        .height(82.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .border(
                            width = if (isSelected) 2.dp else 1.dp,
                            color = if (isSelected) CinemaAmber else StudioOutline,
                            shape = RoundedCornerShape(14.dp)
                        )
                        .clickable { onSelectScene(scene.id) }
                        .testTag("timeline_scene_${index + 1}")
                ) {
                    StoryArtwork(
                        imageKey = scene.imageKey,
                        contentDescription = scene.title,
                        modifier = Modifier.fillMaxSize()
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.verticalGradient(
                                    listOf(
                                        Color.Black.copy(alpha = 0.25f),
                                        Color.Black.copy(alpha = 0.78f)
                                    )
                                )
                            )
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Surface(
                            color = if (isSelected) CinemaAmber else ObsidianBg.copy(alpha = 0.8f),
                            shape = CircleShape
                        ) {
                            Text(
                                text = "${index + 1}",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (isSelected) ObsidianBg else WarmIvory,
                                modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
                            )
                        }
                        if (hasAudio) {
                            Icon(
                                imageVector = Icons.Rounded.Mic,
                                contentDescription = "Has voiceover",
                                tint = WaveTeal,
                                modifier = Modifier.size(15.dp)
                            )
                        }
                    }

                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(7.dp)
                    ) {
                        Text(
                            text = scene.title.ifBlank { "Scene ${index + 1}" },
                            style = MaterialTheme.typography.labelLarge,
                            color = WarmIvory,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = formatDurationShort(scene.effectiveDurationMs),
                            style = MaterialTheme.typography.labelSmall,
                            color = StudioMuted
                        )
                    }
                }
            }

            item {
                Column(
                    modifier = Modifier
                        .width(92.dp)
                        .height(82.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(StudioSurface)
                        .border(1.dp, CinemaAmber.copy(alpha = 0.6f), RoundedCornerShape(14.dp))
                        .clickable(onClick = onAddScene)
                        .testTag("add_scene_button"),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = "Add scene",
                        tint = CinemaAmber,
                        modifier = Modifier.size(24.dp)
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text(
                        text = "Add Scene",
                        style = MaterialTheme.typography.labelLarge,
                        color = CinemaAmber
                    )
                }
            }
        }
    }
}

@Composable
private fun SceneVisualWorkbenchCard(
    scene: SceneEntity,
    sceneIndex: Int,
    totalScenes: Int,
    motionStyle: String,
    slideDurationMs: Long,
    onMotionStyleChange: (String) -> Unit,
    onSlideDurationChange: (Long) -> Unit,
    onMoveEarlier: () -> Unit,
    onMoveLater: () -> Unit,
    onDeleteScene: () -> Unit,
    onPickPhoto: () -> Unit,
    onSelectPreset: (String) -> Unit
) {
    val motions = listOf(
        SceneEntity.MOTION_KEN_BURNS to "Ken Burns",
        SceneEntity.MOTION_CROSSFADE to "Crossfade",
        SceneEntity.MOTION_SLIDE to "Slide"
    )
    val durations = listOf(4000L to "4s", 6000L to "6s", 8000L to "8s", 10000L to "10s")

    Surface(
        color = StudioSurface,
        shape = RoundedCornerShape(20.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, StudioOutline, RoundedCornerShape(20.dp))
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "SCENE ${sceneIndex + 1} OF $totalScenes",
                    style = MaterialTheme.typography.labelSmall,
                    color = CinemaAmber
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = onMoveEarlier,
                        enabled = sceneIndex > 0,
                        modifier = Modifier.testTag("move_scene_left_button")
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowLeft,
                            contentDescription = "Move scene earlier",
                            tint = if (sceneIndex > 0) WarmIvory else StudioOutline
                        )
                    }
                    IconButton(
                        onClick = onMoveLater,
                        enabled = sceneIndex < totalScenes - 1,
                        modifier = Modifier.testTag("move_scene_right_button")
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                            contentDescription = "Move scene later",
                            tint = if (sceneIndex < totalScenes - 1) WarmIvory else StudioOutline
                        )
                    }
                    IconButton(
                        onClick = onDeleteScene,
                        enabled = totalScenes > 1,
                        modifier = Modifier.testTag("delete_scene_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.DeleteOutline,
                            contentDescription = "Delete scene",
                            tint = if (totalScenes > 1) RecordCoral else StudioOutline
                        )
                    }
                }
            }

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(190.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .border(1.dp, StudioOutline, RoundedCornerShape(16.dp))
            ) {
                StoryArtwork(
                    imageKey = scene.imageKey,
                    contentDescription = scene.title,
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .background(
                            Brush.verticalGradient(
                                listOf(Color.Transparent, Color.Black.copy(alpha = 0.72f))
                            )
                        )
                        .padding(12.dp)
                ) {
                    Text(
                        text = "Visual Frame",
                        style = MaterialTheme.typography.labelSmall,
                        color = WarmIvory
                    )
                }
            }

            PresetArtPickerRow(
                selectedKey = scene.imageKey,
                onSelectPreset = onSelectPreset,
                onLaunchPhotoPicker = onPickPhoto
            )

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = "CAMERA MOTION",
                    style = MaterialTheme.typography.labelSmall,
                    color = StudioMuted
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    motions.forEach { (key, label) ->
                        val selected = motionStyle == key
                        FilterChip(
                            selected = selected,
                            onClick = { onMotionStyleChange(key) },
                            label = { Text(label) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = CinemaAmber,
                                selectedLabelColor = ObsidianBg,
                                containerColor = StudioSurfaceElevated,
                                labelColor = StudioMuted
                            )
                        )
                    }
                }
            }

            if (scene.audioPath.isNullOrBlank()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "SILENT SLIDE DURATION",
                        style = MaterialTheme.typography.labelSmall,
                        color = StudioMuted
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        durations.forEach { (ms, label) ->
                            val selected = slideDurationMs == ms
                            FilterChip(
                                selected = selected,
                                onClick = { onSlideDurationChange(ms) },
                                label = { Text(label) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = WaveTeal,
                                    selectedLabelColor = ObsidianBg,
                                    containerColor = StudioSurfaceElevated,
                                    labelColor = StudioMuted
                                )
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SceneScriptEditorCard(
    sceneTitle: String,
    sceneScript: String,
    onTitleChange: (String) -> Unit,
    onScriptChange: (String) -> Unit
) {
    val wordCount = sceneScript.trim().split(Regex("\\s+")).count { it.isNotBlank() }
    val estSeconds = ((wordCount / 2.2f).toInt()).coerceAtLeast(3)

    Surface(
        color = StudioSurface,
        shape = RoundedCornerShape(20.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, StudioOutline, RoundedCornerShape(20.dp))
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "SCENE SCRIPT & SUBTITLE",
                    style = MaterialTheme.typography.labelSmall,
                    color = StudioMuted
                )
                Text(
                    text = "$wordCount words • ~${estSeconds}s read",
                    style = MaterialTheme.typography.labelSmall,
                    color = CinemaAmber
                )
            }

            OutlinedTextField(
                value = sceneTitle,
                onValueChange = onTitleChange,
                label = { Text("Scene Heading") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = CinemaAmber,
                    unfocusedBorderColor = StudioOutline,
                    focusedTextColor = WarmIvory,
                    unfocusedTextColor = WarmIvory
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("scene_title_input")
            )

            OutlinedTextField(
                value = sceneScript,
                onValueChange = onScriptChange,
                label = { Text("Narration Script") },
                placeholder = { Text("Write what you will narrate and show as cinema subtitles...") },
                minLines = 4,
                maxLines = 8,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = CinemaAmber,
                    unfocusedBorderColor = StudioOutline,
                    focusedTextColor = WarmIvory,
                    unfocusedTextColor = WarmIvory
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("scene_script_input")
            )
        }
    }
}

@Composable
private fun EditStoryMetaDialog(
    initialTitle: String,
    initialSynopsis: String,
    initialMood: String,
    onDismiss: () -> Unit,
    onSave: (String, String, String) -> Unit
) {
    var title by remember { mutableStateOf(initialTitle) }
    var synopsis by remember { mutableStateOf(initialSynopsis) }
    var mood by remember { mutableStateOf(initialMood) }
    val moods = listOf("Cinema", "Documentary", "Poetry", "Podcast")

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = StudioSurfaceElevated,
        titleContentColor = WarmIvory,
        title = {
            Text(
                text = "Story Details",
                style = MaterialTheme.typography.headlineMedium
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Story Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = synopsis,
                    onValueChange = { synopsis = it },
                    label = { Text("Synopsis") },
                    minLines = 2,
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth()
                )
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    itemsIndexed(moods) { _, item ->
                        FilterChip(
                            selected = mood == item,
                            onClick = { mood = item },
                            label = { Text(item) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = CinemaAmber,
                                selectedLabelColor = ObsidianBg
                            )
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onSave(title, synopsis, mood) },
                colors = ButtonDefaults.buttonColors(
                    containerColor = CinemaAmber,
                    contentColor = ObsidianBg
                )
            ) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = StudioMuted)
            }
        }
    )
}
