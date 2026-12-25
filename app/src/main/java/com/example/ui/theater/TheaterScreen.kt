package com.example.ui.theater

import android.app.Application
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ClosedCaption
import androidx.compose.material.icons.rounded.ClosedCaptionDisabled
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.data.local.SceneEntity
import com.example.media.formatDurationShort
import com.example.ui.components.KeepScreenAwakeEffect
import com.example.ui.components.StoryArtwork
import com.example.ui.theme.CinemaAmber
import com.example.ui.theme.ObsidianBg
import com.example.ui.theme.StudioMonoTimecode
import com.example.ui.theme.StudioMuted
import com.example.ui.theme.StudioSurface
import com.example.ui.theme.WarmIvory
import com.example.ui.theme.WaveTeal

@Composable
fun TheaterScreen(
    storyId: Long,
    onNavigateBack: () -> Unit
) {
    val context = LocalContext.current
    val viewModel: TheaterViewModel = viewModel(
        key = "theater_$storyId",
        factory = TheaterViewModel.factory(storyId, context.applicationContext as Application)
    )
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    var showHud by remember { mutableStateOf(true) }

    KeepScreenAwakeEffect(enabled = uiState.isPlaying)

    DisposableEffect(Unit) {
        onDispose { viewModel.stopAll() }
    }

    BackHandler {
        viewModel.stopAll()
        onNavigateBack()
    }

    val storyWithScenes = uiState.storyWithScenes
    val scene = uiState.currentScene

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
            ) { showHud = !showHud }
    ) {
        if (storyWithScenes == null || scene == null) {
            Text(
                text = "Preparing Theater...",
                style = MaterialTheme.typography.titleMedium,
                color = StudioMuted,
                modifier = Modifier.align(Alignment.Center)
            )
            return@Box
        }

        // Visual Theater Stage with Motion Style Transitions
        AnimatedContent(
            targetState = scene,
            transitionSpec = {
                if (targetState.motionStyle == SceneEntity.MOTION_SLIDE) {
                    (slideInHorizontally(tween(650)) { it / 2 } + fadeIn(tween(550)))
                        .togetherWith(slideOutHorizontally(tween(650)) { -it / 2 } + fadeOut(tween(450)))
                } else {
                    fadeIn(tween(700)).togetherWith(fadeOut(tween(500)))
                }
            },
            label = "theater_scene_stage",
            modifier = Modifier.fillMaxSize()
        ) { activeScene ->
            val targetProgress = (uiState.sceneElapsedMs.toFloat() / uiState.sceneDurationMs.coerceAtLeast(1L))
                .coerceIn(0f, 1f)
            val animatedZoom by animateFloatAsState(
                targetValue = if (activeScene.motionStyle == SceneEntity.MOTION_KEN_BURNS) {
                    1f + targetProgress * 0.11f
                } else {
                    1.02f
                },
                animationSpec = tween(durationMillis = 120, easing = LinearEasing),
                label = "ken_burns_zoom"
            )

            Box(modifier = Modifier.fillMaxSize()) {
                StoryArtwork(
                    imageKey = activeScene.imageKey,
                    contentDescription = activeScene.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = animatedZoom
                            scaleY = animatedZoom
                        }
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Black.copy(alpha = 0.65f),
                                    Color.Transparent,
                                    Color.Black.copy(alpha = 0.35f),
                                    Color.Black.copy(alpha = 0.90f)
                                )
                            )
                        )
                )
            }
        }

        // Cinema Subtitles Overlay
        if (uiState.showSubtitles && scene.scriptText.isNotBlank()) {
            Surface(
                color = ObsidianBg.copy(alpha = 0.72f),
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(horizontal = 24.dp)
                    .padding(bottom = if (showHud) 176.dp else 44.dp)
                    .widthIn(max = 620.dp)
                    .navigationBarsPadding()
            ) {
                Text(
                    text = scene.scriptText,
                    style = MaterialTheme.typography.titleMedium,
                    color = WarmIvory,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = 18.dp, vertical = 12.dp)
                )
            }
        }

        // Top HUD: Progress segments, Back, Story Title, Subtitles, Share
        AnimatedVisibility(
            visible = showHud,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.TopCenter)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                // Segmented Scene Progress Bars
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    uiState.scenes.forEachIndexed { idx, _ ->
                        val segmentProgress = when {
                            idx < uiState.currentSceneIndex -> 1f
                            idx > uiState.currentSceneIndex -> 0f
                            else -> (uiState.sceneElapsedMs.toFloat() / uiState.sceneDurationMs.coerceAtLeast(1L))
                                .coerceIn(0f, 1f)
                        }
                        LinearProgressIndicator(
                            progress = { segmentProgress },
                            color = CinemaAmber,
                            trackColor = Color.White.copy(alpha = 0.25f),
                            modifier = Modifier
                                .weight(1f)
                                .height(4.dp)
                                .clip(RoundedCornerShape(99.dp))
                                .clickable { viewModel.jumpToScene(idx) }
                        )
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f)
                    ) {
                        IconButton(
                            onClick = {
                                viewModel.stopAll()
                                onNavigateBack()
                            },
                            modifier = Modifier.testTag("theater_back_button")
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                                contentDescription = "Exit Theater",
                                tint = WarmIvory
                            )
                        }
                        Column {
                            Text(
                                text = storyWithScenes.story.title,
                                style = MaterialTheme.typography.titleMedium,
                                color = WarmIvory
                            )
                            Text(
                                text = "Scene ${uiState.currentSceneIndex + 1}/${uiState.scenes.size} • ${scene.title}",
                                style = MaterialTheme.typography.bodySmall,
                                color = CinemaAmber
                            )
                        }
                    }

                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(
                            onClick = viewModel::toggleSubtitles,
                            modifier = Modifier.testTag("theater_subtitle_toggle")
                        ) {
                            Icon(
                                imageVector = if (uiState.showSubtitles) {
                                    Icons.Rounded.ClosedCaption
                                } else {
                                    Icons.Rounded.ClosedCaptionDisabled
                                },
                                contentDescription = "Toggle subtitles",
                                tint = if (uiState.showSubtitles) CinemaAmber else StudioMuted
                            )
                        }
                        IconButton(
                            onClick = {
                                viewModel.exportStoryScript { uri, title ->
                                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                        type = "text/plain"
                                        putExtra(Intent.EXTRA_STREAM, uri)
                                        putExtra(Intent.EXTRA_SUBJECT, "$title — KisahLayar Script")
                                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                    }
                                    context.startActivity(Intent.createChooser(shareIntent, "Share Script"))
                                }
                            },
                            modifier = Modifier.testTag("theater_share_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Share,
                                contentDescription = "Share script",
                                tint = WarmIvory
                            )
                        }
                    }
                }
            }
        }

        // Bottom HUD: Playback Controls & BGM Mixer
        AnimatedVisibility(
            visible = showHud,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter)
        ) {
            Surface(
                color = StudioSurface.copy(alpha = 0.88f),
                shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 680.dp)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 20.dp, vertical = 14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = formatDurationShort(uiState.sceneElapsedMs),
                            style = StudioMonoTimecode,
                            color = WarmIvory
                        )

                        Row(
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            IconButton(
                                onClick = viewModel::previousScene,
                                modifier = Modifier.testTag("theater_prev_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.SkipPrevious,
                                    contentDescription = "Previous scene",
                                    tint = WarmIvory,
                                    modifier = Modifier.size(30.dp)
                                )
                            }

                            IconButton(
                                onClick = viewModel::togglePlayPause,
                                modifier = Modifier
                                    .size(56.dp)
                                    .clip(CircleShape)
                                    .background(CinemaAmber)
                                    .testTag("theater_play_pause_button")
                            ) {
                                Icon(
                                    imageVector = when {
                                        uiState.isCompleted -> Icons.Rounded.Replay
                                        uiState.isPlaying -> Icons.Rounded.Pause
                                        else -> Icons.Rounded.PlayArrow
                                    },
                                    contentDescription = when {
                                        uiState.isCompleted -> "Replay story"
                                        uiState.isPlaying -> "Pause"
                                        else -> "Play"
                                    },
                                    tint = ObsidianBg,
                                    modifier = Modifier.size(32.dp)
                                )
                            }

                            IconButton(
                                onClick = viewModel::nextScene,
                                enabled = uiState.currentSceneIndex < uiState.scenes.lastIndex,
                                modifier = Modifier.testTag("theater_next_button")
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.SkipNext,
                                    contentDescription = "Next scene",
                                    tint = if (uiState.currentSceneIndex < uiState.scenes.lastIndex) {
                                        WarmIvory
                                    } else {
                                        StudioMuted.copy(alpha = 0.4f)
                                    },
                                    modifier = Modifier.size(30.dp)
                                )
                            }
                        }

                        Text(
                            text = formatDurationShort(uiState.sceneDurationMs),
                            style = StudioMonoTimecode,
                            color = StudioMuted
                        )
                    }

                    if (!storyWithScenes.story.bgMusicPath.isNullOrBlank()) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.MusicNote,
                                contentDescription = "Background score volume",
                                tint = WaveTeal,
                                modifier = Modifier.size(18.dp)
                            )
                            Slider(
                                value = uiState.bgmVolume,
                                onValueChange = viewModel::updateBgmVolume,
                                valueRange = 0.05f..0.8f,
                                colors = SliderDefaults.colors(
                                    thumbColor = WaveTeal,
                                    activeTrackColor = WaveTeal
                                ),
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                text = "${(uiState.bgmVolume * 100).toInt()}%",
                                style = MaterialTheme.typography.labelSmall,
                                color = WaveTeal
                            )
                        }
                    }
                }
            }
        }
    }
}
