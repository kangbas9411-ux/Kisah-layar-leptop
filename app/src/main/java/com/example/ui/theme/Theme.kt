package com.example.ui.theme

import android.app.Activity
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat

private val StudioDarkColorScheme = darkColorScheme(
    primary = CinemaAmber,
    onPrimary = ObsidianBg,
    primaryContainer = CinemaAmberDark,
    onPrimaryContainer = CinemaAmberSoft,
    secondary = WaveTeal,
    onSecondary = ObsidianBg,
    secondaryContainer = WaveTealDark,
    onSecondaryContainer = WaveTeal,
    tertiary = RecordCoral,
    onTertiary = WarmIvory,
    tertiaryContainer = RecordCoralDark,
    onTertiaryContainer = RecordCoral,
    background = ObsidianBg,
    onBackground = WarmIvory,
    surface = StudioSurface,
    onSurface = WarmIvory,
    surfaceVariant = StudioSurfaceElevated,
    onSurfaceVariant = StudioMuted,
    surfaceContainerLowest = ObsidianBg,
    surfaceContainerLow = StudioSurface,
    surfaceContainer = StudioSurfaceElevated,
    surfaceContainerHigh = StudioSurfaceHigh,
    outline = StudioOutline,
    outlineVariant = StudioOutlineVariant,
    error = RecordCoral,
    onError = WarmIvory,
    errorContainer = RecordCoralDark,
    onErrorContainer = RecordCoral
)

private val StudioShapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp),
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(22.dp),
    extraLarge = RoundedCornerShape(28.dp)
)

@Composable
fun KisahLayarTheme(
    content: @Composable () -> Unit
) {
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window
            if (window != null) {
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = false
                    isAppearanceLightNavigationBars = false
                }
            }
        }
    }

    MaterialTheme(
        colorScheme = StudioDarkColorScheme,
        typography = KisahLayarTypography,
        shapes = StudioShapes,
        content = content
    )
}
