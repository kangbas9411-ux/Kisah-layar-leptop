package com.example.ui.components

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.example.R
import com.example.ui.theme.CinemaAmber
import com.example.ui.theme.RecordCoral
import com.example.ui.theme.StudioOutline
import com.example.ui.theme.StudioSurfaceElevated
import com.example.ui.theme.WaveTeal
import java.io.File

data class StudioPresetArt(
    val key: String,
    val label: String,
    val resId: Int
)

val StudioPresetArts = listOf(
    StudioPresetArt("drawable:img_story_harbor", "Harbor Dusk", R.drawable.img_story_harbor),
    StudioPresetArt("drawable:img_story_lantern", "Lantern River", R.drawable.img_story_lantern),
    StudioPresetArt("drawable:img_story_forest", "Dawn Canopy", R.drawable.img_story_forest),
    StudioPresetArt("drawable:img_studio_hero", "Soundstage", R.drawable.img_studio_hero)
)

@Composable
fun StoryArtwork(
    imageKey: String,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop
) {
    if (imageKey.startsWith("file:")) {
        val file = File(imageKey.removePrefix("file:"))
        if (file.exists()) {
            AsyncImage(
                model = file,
                contentDescription = contentDescription,
                modifier = modifier,
                contentScale = contentScale
            )
            return
        }
    }

    val resId = when (imageKey) {
        "drawable:img_story_lantern" -> R.drawable.img_story_lantern
        "drawable:img_story_forest" -> R.drawable.img_story_forest
        "drawable:img_studio_hero" -> R.drawable.img_studio_hero
        else -> R.drawable.img_story_harbor
    }
    Image(
        painter = painterResource(id = resId),
        contentDescription = contentDescription,
        modifier = modifier,
        contentScale = contentScale
    )
}

@Composable
fun LiveWaveformCanvas(
    bars: List<Float>,
    isRecording: Boolean,
    isPlaying: Boolean = false,
    modifier: Modifier = Modifier
) {
    val activeColor = when {
        isRecording -> RecordCoral
        isPlaying -> WaveTeal
        else -> CinemaAmber.copy(alpha = 0.55f)
    }
    val secondaryColor = when {
        isRecording -> CinemaAmber
        isPlaying -> CinemaAmberSoftOrTeal()
        else -> StudioOutline
    }

    Canvas(modifier = modifier) {
        val count = bars.size.coerceAtLeast(1)
        val totalWidth = size.width
        val step = totalWidth / count
        val barWidth = (step * 0.56f).coerceAtLeast(3f)
        val centerY = size.height / 2f
        val maxHalfHeight = (size.height * 0.44f).coerceAtLeast(6f)

        bars.forEachIndexed { index, rawAmp ->
            val amp = rawAmp.coerceIn(0.06f, 1f)
            val halfH = amp * maxHalfHeight
            val x = index * step + (step - barWidth) / 2f
            val brush = Brush.verticalGradient(
                colors = listOf(activeColor, secondaryColor, activeColor),
                startY = centerY - halfH,
                endY = centerY + halfH
            )
            drawRoundRect(
                brush = brush,
                topLeft = Offset(x, centerY - halfH),
                size = Size(barWidth, halfH * 2f),
                cornerRadius = CornerRadius(barWidth / 2f, barWidth / 2f)
            )
        }
    }
}

@Composable
private fun CinemaAmberSoftOrTeal(): Color = MaterialTheme.colorScheme.secondary.copy(alpha = 0.65f)

@Composable
fun KeepScreenAwakeEffect(enabled: Boolean) {
    val view = LocalView.current
    val context = LocalContext.current
    DisposableEffect(enabled, view) {
        if (enabled) {
            view.keepScreenOn = true
            (context as? ComponentActivity)?.window?.addFlags(
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
        onDispose {
            view.keepScreenOn = false
            (context as? ComponentActivity)?.window?.clearFlags(
                WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }
    }
}

@Composable
fun PresetArtPickerRow(
    selectedKey: String,
    onSelectPreset: (String) -> Unit,
    onLaunchPhotoPicker: () -> Unit,
    modifier: Modifier = Modifier
) {
    LazyRow(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(horizontal = 2.dp)
    ) {
        item {
            Column(
                modifier = Modifier
                    .width(92.dp)
                    .height(68.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(StudioSurfaceElevated)
                    .border(
                        width = 1.dp,
                        color = CinemaAmber.copy(alpha = 0.7f),
                        shape = RoundedCornerShape(12.dp)
                    )
                    .clickable(onClick = onLaunchPhotoPicker)
                    .testTag("pick_device_photo_button"),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center
            ) {
                Icon(
                    imageVector = Icons.Rounded.AddPhotoAlternate,
                    contentDescription = "Choose photo from device",
                    tint = CinemaAmber,
                    modifier = Modifier.size(22.dp)
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Device Photo",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
        }
        items(StudioPresetArts, key = { it.key }) { preset ->
            val isSelected = selectedKey == preset.key
            Box(
                modifier = Modifier
                    .width(92.dp)
                    .height(68.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .border(
                        width = if (isSelected) 2.dp else 1.dp,
                        color = if (isSelected) CinemaAmber else StudioOutline,
                        shape = RoundedCornerShape(12.dp)
                    )
                    .clickable { onSelectPreset(preset.key) }
                    .testTag("preset_art_${preset.label.lowercase().replace(' ', '_')}")
            ) {
                Image(
                    painter = painterResource(id = preset.resId),
                    contentDescription = preset.label,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Crop
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                listOf(Color.Transparent, Color.Black.copy(alpha = 0.65f))
                            )
                        )
                )
                Text(
                    text = preset.label,
                    style = MaterialTheme.typography.labelSmall,
                    color = Color.White,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(6.dp)
                )
                if (isSelected) {
                    Icon(
                        imageVector = Icons.Rounded.CheckCircle,
                        contentDescription = "Selected",
                        tint = CinemaAmber,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(5.dp)
                            .size(16.dp)
                    )
                }
            }
        }
    }
}
