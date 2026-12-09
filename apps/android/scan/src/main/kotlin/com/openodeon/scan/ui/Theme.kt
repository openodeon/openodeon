package com.openodeon.scan.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import com.openodeon.scan.Feedback

/**
 * One dark, high-contrast scheme: a gate is often dim, the camera fills the scanner, and the
 * results' colours read best on black. */
private val scheme = darkColorScheme(
    primary = Color(0xFF86EFAC),
    onPrimary = Color(0xFF052E16),
    primaryContainer = Color(0xFF14532D),
    onPrimaryContainer = Color(0xFFDCFCE7),
    secondary = Color(0xFFE5E7EB),
    onSecondary = Color(0xFF111827),
    background = Color(0xFF0B0B0C),
    onBackground = Color(0xFFF5F5F4),
    surface = Color(0xFF0B0B0C),
    onSurface = Color(0xFFF5F5F4),
    surfaceVariant = Color(0xFF1F2023),
    onSurfaceVariant = Color(0xFFD4D4D8),
    surfaceContainer = Color(0xFF17181A),
    surfaceContainerHigh = Color(0xFF1F2023),
    surfaceContainerHighest = Color(0xFF2A2B2E),
    outline = Color(0xFF8A8A92),
    error = Color(0xFFFCA5A5),
    onError = Color(0xFF450A0A),
)

@Composable
fun ScanTheme(content: @Composable () -> Unit) = MaterialTheme(colorScheme = scheme, content = content)

/** The ground and text of each kind of result: green, red, amber, each text at a contrast of 5:1 or more. */
fun Feedback.background(): Color = when (this) {
    Feedback.Ok -> Color(0xFF15803D)
    Feedback.Refused -> Color(0xFFB91C1C)
    Feedback.Attention -> Color(0xFFFACC15)
}

fun Feedback.foreground(): Color = when (this) {
    Feedback.Ok, Feedback.Refused -> Color.White
    Feedback.Attention -> Color(0xFF1C1917)
}

/**
 * An element's id is its `testTag`, the same string as the iOS app's `accessibilityIdentifier`
 * (`scan.result`, `scan.list.<id>`), read by UI automation as its resource id. On the root of
 * every window: the activity's content and each dialog's and sheet's.
 */
@OptIn(ExperimentalComposeUiApi::class)
fun Modifier.elementIds(): Modifier = semantics { testTagsAsResourceId = true }
