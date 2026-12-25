package com.example.ui.navigation

import androidx.compose.runtime.Composable
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.example.ui.editor.StoryEditorScreen
import com.example.ui.studio.StudioHubScreen
import com.example.ui.teleprompter.TeleprompterScreen
import com.example.ui.theater.TheaterScreen

object KisahRoutes {
    const val STUDIO_HUB = "studio_hub"
    const val STORY_EDITOR = "story_editor/{storyId}"
    const val TELEPROMPTER = "teleprompter/{storyId}"
    const val THEATER = "theater/{storyId}"

    fun editor(storyId: Long) = "story_editor/$storyId"
    fun teleprompter(storyId: Long) = "teleprompter/$storyId"
    fun theater(storyId: Long) = "theater/$storyId"
}

@Composable
fun KisahNavHost() {
    val navController = rememberNavController()

    NavHost(
        navController = navController,
        startDestination = KisahRoutes.STUDIO_HUB
    ) {
        composable(route = KisahRoutes.STUDIO_HUB) {
            StudioHubScreen(
                onOpenEditor = { storyId ->
                    navController.navigate(KisahRoutes.editor(storyId))
                },
                onOpenTheater = { storyId ->
                    navController.navigate(KisahRoutes.theater(storyId))
                },
                onOpenTeleprompter = { storyId ->
                    navController.navigate(KisahRoutes.teleprompter(storyId))
                }
            )
        }

        composable(
            route = KisahRoutes.STORY_EDITOR,
            arguments = listOf(navArgument("storyId") { type = NavType.LongType })
        ) { backStackEntry ->
            val storyId = backStackEntry.arguments?.getLong("storyId") ?: 0L
            StoryEditorScreen(
                storyId = storyId,
                onNavigateBack = { navController.popBackStack() },
                onOpenTheater = { id -> navController.navigate(KisahRoutes.theater(id)) },
                onOpenTeleprompter = { id -> navController.navigate(KisahRoutes.teleprompter(id)) }
            )
        }

        composable(
            route = KisahRoutes.TELEPROMPTER,
            arguments = listOf(navArgument("storyId") { type = NavType.LongType })
        ) { backStackEntry ->
            val storyId = backStackEntry.arguments?.getLong("storyId") ?: 0L
            TeleprompterScreen(
                storyId = storyId,
                onNavigateBack = { navController.popBackStack() },
                onOpenTheater = { id ->
                    navController.navigate(KisahRoutes.theater(id)) {
                        popUpTo(KisahRoutes.TELEPROMPTER) { inclusive = true }
                    }
                }
            )
        }

        composable(
            route = KisahRoutes.THEATER,
            arguments = listOf(navArgument("storyId") { type = NavType.LongType })
        ) { backStackEntry ->
            val storyId = backStackEntry.arguments?.getLong("storyId") ?: 0L
            TheaterScreen(
                storyId = storyId,
                onNavigateBack = { navController.popBackStack() }
            )
        }
    }
}
