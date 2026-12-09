package com.openodeon.app.ui

import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId

/**
 * An element's id is its `testTag`, the same string as the iOS app's `accessibilityIdentifier`
 * (`tab.<id>`, `session.<id>`, `detail.favorite`), so one Maestro flow names an element of either
 * app by `id:`. This makes the tags under it the resource ids UI automation reads. It goes on the
 * root of every window: the activity's content, and the content of each sheet, dialog and menu,
 * which are windows of their own.
 */
@OptIn(ExperimentalComposeUiApi::class)
fun Modifier.elementIds(): Modifier = semantics { testTagsAsResourceId = true }
