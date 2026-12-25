package com.example.ui.editor

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.FiberManualRecord
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.data.local.SceneEntity
import com.example.data.local.StoryEntity
import com.example.media.PlaybackState
import com.example.media.RecordingState
import com.example.media.formatTimecodeDetailed
import com.example.ui.components.LiveWaveformCanvas
import com.example.ui.theme.CinemaAmber
import com.example.ui.theme.ObsidianBg
import com.example.ui.theme.RecordCoral
import com.example.ui.theme.RecordCoralDark
import com.example.ui.theme.StudioMuted
import com.example.ui.theme.StudioOutline
import com.example.ui.theme.StudioSurface
import com.example.ui.theme.StudioSurfaceElevated
import com.example.ui.theme.StudioMonoTimecode
import com.example.ui.theme.WarmIvory
import com.example.ui.theme.WaveTeal
import com.example.ui.theme.WaveTealDark

@Composable
fun VoiceoverDeckCard(
    scene: SceneEntity,
    recordingState: RecordingState,
    playbackState: PlaybackState,
    hasMicPermission: Boolean,
    onRequestMicPermission: () -> Unit,
    onStartRecording: () -> Unit,
    onStopRecording: () -> Unit,
    onTogglePlayTake: () -> Unit,
    onShareTake: () -> Unit,
    onDeleteTake: () -> Unit,
    onOpenTeleprompter: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isRecordingThisScene = recordingState.isRecording && recordingState.activeSceneId == scene.id
    val isPlayingThisScene = playbackState.playingPath == scene.audioPath && playbackState.isVoicePlaying
    val hasTake = !scene.audioPath.isNullOrBlank()

    Surface(
        color = StudioSurface,
        shape = RoundedCornerShape(20.dp),
        modifier = modifier
            .fillMaxWidth()
            .border(
                width = 1.dp,
                color = if (isRecordingThisScene) RecordCoral else StudioOutline,
                shape = RoundedCornerShape(20.dp)
            )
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
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(
                                when {
                                    isRecordingThisScene -> RecordCoral
                                    isPlayingThisScene -> WaveTeal
                                    hasTake -> WaveTeal.copy(alpha = 0.7f)
                                    else -> StudioMuted.copy(alpha = 0.4f)
                                }
                            )
                    )
                    Text(
                        text = when {
                            isRecordingThisScene -> "RECORDING VOICEOVER"
                            isPlayingThisScene -> "PLAYING TAKE"
                            hasTake -> "VOICEOVER READY"
                            else -> "VOICEOVER STUDIO"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = if (isRecordingThisScene) RecordCoral else WarmIvory
                    )
                }

                val timeText = when {
                    isRecordingThisScene -> formatTimecodeDetailed(recordingState.elapsedMs)
                    playbackState.playingPath == scene.audioPath && playbackState.durationMs > 0 ->
                        "${formatTimecodeDetailed(playbackState.positionMs)} / ${formatTimecodeDetailed(playbackState.durationMs)}"
                    hasTake -> formatTimecodeDetailed(scene.audioDurationMs)
                    else -> "00:00.0"
                }
                Text(
                    text = timeText,
                    style = StudioMonoTimecode,
                    color = if (isRecordingThisScene) RecordCoral else CinemaAmber
                )
            }

            if (!hasMicPermission) {
                Surface(
                    color = RecordCoralDark.copy(alpha = 0.65f),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = stringResource(R.string.permission_mic_title),
                            style = MaterialTheme.typography.titleSmall,
                            color = WarmIvory
                        )
                        Text(
                            text = stringResource(R.string.permission_mic_rationale),
                            style = MaterialTheme.typography.bodySmall,
                            color = WarmIvory.copy(alpha = 0.85f)
                        )
                        Button(
                            onClick = onRequestMicPermission,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = CinemaAmber,
                                contentColor = ObsidianBg
                            ),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.testTag("grant_mic_permission_button")
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Mic,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(stringResource(R.string.grant_mic_permission))
                        }
                    }
                }
            }

            LiveWaveformCanvas(
                bars = recordingState.waveformBars,
                isRecording = isRecordingThisScene,
                isPlaying = isPlayingThisScene,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(64.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(StudioSurfaceElevated)
                    .padding(horizontal = 10.dp, vertical = 8.dp)
            )

            AnimatedVisibility(visible = playbackState.playingPath == scene.audioPath && playbackState.durationMs > 0) {
                val progress = (playbackState.positionMs.toFloat() / playbackState.durationMs.coerceAtLeast(1L))
                    .coerceIn(0f, 1f)
                LinearProgressIndicator(
                    progress = { progress },
                    color = WaveTeal,
                    trackColor = StudioSurfaceElevated,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .clip(RoundedCornerShape(99.dp))
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(
                    onClick = {
                        if (!hasMicPermission) {
                            onRequestMicPermission()
                        } else if (isRecordingThisScene) {
                            onStopRecording()
                        } else {
                            onStartRecording()
                        }
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (isRecordingThisScene) RecordCoral else RecordCoralDark,
                        contentColor = WarmIvory
                    ),
                    shape = RoundedCornerShape(14.dp),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                    modifier = Modifier
                        .weight(1f)
                        .testTag("record_voiceover_button")
                ) {
                    Icon(
                        imageVector = if (isRecordingThisScene) Icons.Rounded.Stop else Icons.Rounded.FiberManualRecord,
                        contentDescription = null,
                        tint = if (isRecordingThisScene) WarmIvory else RecordCoral,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = when {
                            isRecordingThisScene -> "Stop & Save"
                            hasTake -> "Re-record"
                            else -> "Record Take"
                        }
                    )
                }

                if (hasTake && !isRecordingThisScene) {
                    Button(
                        onClick = onTogglePlayTake,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = WaveTealDark,
                            contentColor = WaveTeal
                        ),
                        shape = RoundedCornerShape(14.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
                        modifier = Modifier.testTag("play_take_button")
                    ) {
                        Icon(
                            imageVector = if (isPlayingThisScene) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                            contentDescription = if (isPlayingThisScene) "Pause take" else "Play take"
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(if (isPlayingThisScene) "Pause" else "Play")
                    }

                    IconButton(
                        onClick = onShareTake,
                        modifier = Modifier.testTag("share_take_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Share,
                            contentDescription = "Share audio take",
                            tint = CinemaAmber
                        )
                    }

                    IconButton(
                        onClick = onDeleteTake,
                        modifier = Modifier.testTag("delete_take_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.DeleteOutline,
                            contentDescription = "Delete voiceover take",
                            tint = StudioMuted
                        )
                    }
                }
            }

            OutlinedButton(
                onClick = onOpenTeleprompter,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("open_teleprompter_from_editor")
            ) {
                Icon(
                    imageVector = Icons.Rounded.Mic,
                    contentDescription = null,
                    tint = CinemaAmber,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = "Open Teleprompter Booth (Read & Record)",
                    color = CinemaAmber
                )
            }
        }
    }
}

@Composable
fun SoundtrackStripCard(
    story: StoryEntity,
    onPickMusic: () -> Unit,
    onVolumeChange: (Float) -> Unit,
    onClearMusic: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        color = StudioSurface,
        shape = RoundedCornerShape(16.dp),
        modifier = modifier
            .fillMaxWidth()
            .border(1.dp, StudioOutline, RoundedCornerShape(16.dp))
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(StudioSurfaceElevated),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.MusicNote,
                            contentDescription = null,
                            tint = CinemaAmber,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    Column {
                        Text(
                            text = "AMBIENT SCORE",
                            style = MaterialTheme.typography.labelSmall,
                            color = StudioMuted
                        )
                        Text(
                            text = story.bgMusicLabel ?: "No background audio attached",
                            style = MaterialTheme.typography.bodyMedium,
                            color = WarmIvory,
                            maxLines = 1
                        )
                    }
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(
                        onClick = onPickMusic,
                        shape = RoundedCornerShape(10.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                        modifier = Modifier.testTag("pick_bgm_button")
                    ) {
                        Text(
                            text = if (story.bgMusicPath == null) "Attach Audio" else "Replace",
                            style = MaterialTheme.typography.labelLarge,
                            color = CinemaAmber
                        )
                    }
                    if (story.bgMusicPath != null) {
                        IconButton(onClick = onClearMusic) {
                            Icon(
                                imageVector = Icons.Rounded.DeleteOutline,
                                contentDescription = "Remove ambient track",
                                tint = StudioMuted
                            )
                        }
                    }
                }
            }

            if (story.bgMusicPath != null) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = "Mix",
                        style = MaterialTheme.typography.labelSmall,
                        color = StudioMuted
                    )
                    Slider(
                        value = story.bgMusicVolume,
                        onValueChange = onVolumeChange,
                        valueRange = 0.05f..0.8f,
                        colors = SliderDefaults.colors(
                            thumbColor = CinemaAmber,
                            activeTrackColor = CinemaAmber
                        ),
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = "${(story.bgMusicVolume * 100).toInt()}%",
                        style = MaterialTheme.typography.labelSmall,
                        color = CinemaAmber
                    )
                }
            }
        }
    }
}
