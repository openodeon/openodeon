package com.openodeon.app.go

import android.content.ClipboardManager
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.EditNote
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.TouchApp
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.IntOffset
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlin.math.roundToInt
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.LinkOff
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material.icons.rounded.TimerOff
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.theme.LocalIsDark
import com.openodeon.app.theme.OpenodeonTheme
import coil3.compose.AsyncImage
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.ui.layout.ContentScale
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.app.ui.AppRoot
import com.openodeon.app.ui.LAUNCH_IMAGE_DP
import com.openodeon.app.ui.LaunchScreen
import com.openodeon.app.ui.elementIds
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand

/**
 * openodeon Go's UI: the start screen without a link, the error screens, and with a
 * link the event's shell, unchanged and on the whole screen, with a preview button floating over
 * it. The button opens a menu that says it is a draft, names the host, asks for the draft again
 * and closes the preview; the button is hidden until the person shows it, and a shake opens the menu either way. Go's
 * own screens wear openodeon's look ([GoBrandTheme]); the shell wears the event's.
 */
@Composable
fun GoRoot(go: GoController, scanner: CodeScanner? = CodeScanner.current) {
    val state by go.state.collectAsStateWithLifecycle()
    when (val s = state) {
        GoState.Start -> GoBrandTheme { StartScreen(go, scanner, error = null) }
        is GoState.Opening -> GoBrandTheme {
            BackHandler(onBack = go::close)
            OpeningScreen(onCancel = go::close)
        }
        is GoState.Failed -> GoBrandTheme {
            BackHandler(onBack = go::close)
            StartScreen(go, scanner, error = s.error)
        }
        is GoState.Open -> OpenodeonTheme(null) { PreviewScreen(go, s.session) }
    }
}

/**
 * The shell of the opened draft, the whole screen its own. What says it is a draft floats over
 * it: the preview button, the menu it opens (a shake opens it too) and "Draft updated".
 */
@Composable
private fun PreviewScreen(go: GoController, session: GoSession) {
    // "Draft updated" for a moment when a new draft of the same language is applied.
    var updated by remember(session) { mutableStateOf(false) }
    LaunchedEffect(session) {
        var last: Pair<String, String?>? = null
        session.model.state
            .map { it.locale to it.snapshotName }
            .distinctUntilChanged()
            .collectLatest { current ->
                val before = last
                last = current
                // Another language is another snapshot, not a new draft.
                if (before?.second != null && current.second != null && before.first == current.first) {
                    updated = true
                    delay(UPDATED_SHOWN_MS)
                    updated = false
                }
            }
    }
    val button by go.button.collectAsStateWithLifecycle()
    var menu by rememberSaveable { mutableStateOf(false) }
    // The draft's launch screen, over the shell when the preview opens and from the menu.
    val shown by session.model.state.collectAsStateWithLifecycle()
    val launch = remember(shown.snapshot?.app, shown.lookups.media) { GoLaunch.of(shown.snapshot?.app, shown.lookups.media) }
    var showsLaunch by rememberSaveable(session) { mutableStateOf(launch.customised) }
    val canShake = rememberShake { menu = true }
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        AppRoot(session.model, session.media, links = session.links, gates = false, api = { session.link.base }, tickets = session.tickets, fonts = go.fontFiles)
        DraftUpdated(updated, Modifier.align(Alignment.TopCenter))
        // A phone that cannot tell a shake keeps its button: nothing else opens the menu.
        AnimatedVisibility(!button.hidden || !canShake, enter = fadeIn() + scaleIn(), exit = fadeOut() + scaleOut()) {
            PreviewButton(button.placement, onPlaced = go::placeButton, onOpen = { menu = true })
        }
        AnimatedVisibility(showsLaunch, enter = fadeIn(), exit = fadeOut()) {
            LaunchPreview(launch, session.media, onDone = { showsLaunch = false })
        }
    }
    if (menu) {
        PreviewMenu(
            host = session.link.host,
            buttonShown = !button.hidden,
            canHide = canShake,
            onButtonShown = { go.hideButton(!it) },
            onReload = {
                session.model.requestSync()
                menu = false
            },
            onShowLaunch = {
                menu = false
                showsLaunch = true
            },
            onClose = {
                menu = false
                go.close()
            },
            onDismiss = { menu = false },
        )
    }
}

/** "Draft updated", under the status bar for a moment and read out by TalkBack. */
@Composable
private fun DraftUpdated(shown: Boolean, modifier: Modifier = Modifier) {
    AnimatedVisibility(
        shown,
        modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 6.dp),
        enter = fadeIn() + slideInVertically { -it },
        exit = fadeOut() + slideOutVertically { -it },
    ) {
        Surface(shape = CircleShape, color = MaterialTheme.colorScheme.inverseSurface, shadowElevation = 4.dp) {
            Row(Modifier.padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.CheckCircle, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.inversePrimary)
                Text(
                    stringResource(R.string.app_go_updated),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.inverseOnSurface,
                    modifier = Modifier.padding(start = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
        }
    }
}

/**
 * The draft's launch screen over the shell, as the event's app shows it while it starts. It goes by
 * itself a moment after it is whole, or at a tap or Back.
 */
@Composable
private fun LaunchPreview(launch: GoLaunch, media: MediaUrls, onDone: () -> Unit) {
    val label = stringResource(R.string.app_go_launch)
    val url = media.image(launch.image, with(LocalDensity.current) { LAUNCH_IMAGE_DP.dp.roundToPx() })
    var loaded by remember(url) { mutableStateOf(false) }
    val done by rememberUpdatedState(onDone)
    LaunchedEffect(url, loaded) {
        // A new preview's store gets the image's item with its first sync round.
        if (launch.imageId != null && !loaded) delay(GoLaunch.IMAGE_WAIT_MS)
        delay(GoLaunch.SHOWN_MS)
        done()
    }
    BackHandler(onBack = onDone)
    LaunchScreen(
        ThemeEngine.parseColor(launch.background, Color.White),
        Modifier
            .testTag("go.launch")
            .clickable(interactionSource = null, indication = null, role = Role.Button, onClick = onDone)
            .semantics { contentDescription = label },
    ) {
        if (url != null) {
            AsyncImage(
                model = url,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize(),
                onSuccess = { loaded = true },
            )
        }
    }
}

/**
 * The preview button: a tap opens the menu, a drag moves it, and it comes to rest against the
 * nearer side. It lives inside the system bars and in screen coordinates.
 */
@Composable
private fun PreviewButton(placement: GoButtonPlacement, onPlaced: (GoButtonPlacement) -> Unit, onOpen: () -> Unit) {
    val label = stringResource(R.string.app_go_menu_open)
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding()) {
        val density = LocalDensity.current
        val width = constraints.maxWidth.toFloat()
        val height = constraints.maxHeight.toFloat()
        val diameter = with(density) { BUTTON_SIZE.toPx() }
        val margin = with(density) { BUTTON_MARGIN.toPx() }
        val inset = margin + diameter / 2
        val rest = Offset(placement.centerX(width, diameter, margin), placement.centerY(height, diameter, margin))
        val center = remember { Animatable(rest, Offset.VectorConverter) }
        val scope = rememberCoroutineScope()
        val settle = spring<Offset>(dampingRatio = 0.7f, stiffness = Spring.StiffnessMediumLow)
        // A new resting place (a drag ended, the window changed size): the button goes there.
        LaunchedEffect(rest) { center.animateTo(rest, settle) }
        val currentPlacement by rememberUpdatedState(placement)
        val currentRest by rememberUpdatedState(rest)
        Surface(
            onClick = onOpen,
            shape = CircleShape,
            color = Color(0xFF1C1C1E),
            border = BorderStroke(1.dp, Color.White.copy(alpha = 0.28f)),
            shadowElevation = 6.dp,
            modifier = Modifier
                .offset { IntOffset((center.value.x - diameter / 2).roundToInt(), (center.value.y - diameter / 2).roundToInt()) }
                .size(BUTTON_SIZE)
                .pointerInput(width, height) {
                    fun drop() {
                        val dropped = GoButtonPlacement.nearest(center.value.x, center.value.y, width, height, diameter, margin)
                        if (dropped == currentPlacement) {
                            scope.launch { center.animateTo(currentRest, settle) }
                        } else {
                            onPlaced(dropped)
                        }
                    }
                    detectDragGestures(
                        onDrag = { change, amount ->
                            change.consume()
                            val next = center.value + amount
                            val held = Offset(
                                next.x.coerceIn(inset, maxOf(inset, width - inset)),
                                next.y.coerceIn(inset, maxOf(inset, height - inset)),
                            )
                            scope.launch { center.snapTo(held) }
                        },
                        onDragEnd = ::drop,
                        onDragCancel = ::drop,
                    )
                }
                .semantics { contentDescription = label }
                .testTag("go.button"),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.EditNote, null, Modifier.size(24.dp), tint = Color(0xFFFF9F0A))
            }
        }
    }
}

/**
 * The preview menu: that this is a draft and where it is read from, asking for the draft again,
 * showing or hiding the button, and the way out.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PreviewMenu(
    host: String,
    buttonShown: Boolean,
    canHide: Boolean,
    onButtonShown: (Boolean) -> Unit,
    onReload: () -> Unit,
    onShowLaunch: () -> Unit,
    onClose: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val row = ListItemDefaults.colors(containerColor = Color.Transparent)
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.elementIds().testTag("go.menu").padding(bottom = 16.dp)) {
            Column(Modifier.padding(horizontal = 24.dp).padding(bottom = 12.dp)) {
                Text(stringResource(R.string.app_go_banner), style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
                Text(
                    stringResource(R.string.app_go_host, host),
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.MiddleEllipsis,
                )
            }
            ListItem(
                headlineContent = { Text(stringResource(R.string.app_go_menu_reload)) },
                leadingContent = { Icon(Icons.Rounded.Refresh, null) },
                colors = row,
                modifier = Modifier.testTag("go.reload").clickable(role = Role.Button, onClick = onReload).padding(horizontal = 8.dp),
            )
            ListItem(
                headlineContent = { Text(stringResource(R.string.app_go_menu_launch)) },
                leadingContent = { Icon(Icons.Rounded.AutoAwesome, null) },
                colors = row,
                modifier = Modifier.testTag("go.launch.show").clickable(role = Role.Button, onClick = onShowLaunch).padding(horizontal = 8.dp),
            )
            if (canHide) {
                ListItem(
                    headlineContent = { Text(stringResource(R.string.app_go_menu_button)) },
                    supportingContent = { Text(stringResource(R.string.app_go_menu_shake)) },
                    leadingContent = { Icon(Icons.Rounded.TouchApp, null) },
                    trailingContent = { Switch(checked = buttonShown, onCheckedChange = null) },
                    colors = row,
                    modifier = Modifier.testTag("go.button.shown").toggleable(buttonShown, role = Role.Switch, onValueChange = onButtonShown).padding(horizontal = 8.dp),
                )
            }
            ListItem(
                headlineContent = { Text(stringResource(R.string.app_go_close), color = colors.error) },
                leadingContent = { Icon(Icons.Rounded.Close, null, tint = colors.error) },
                colors = row,
                modifier = Modifier.testTag("go.close").clickable(role = Role.Button, onClick = onClose).padding(horizontal = 8.dp),
            )
        }
    }
}

/**
 * Calls [onShake] when the device is shaken while the screen is in front. False on a device
 * without an accelerometer.
 */
@Composable
private fun rememberShake(onShake: () -> Unit): Boolean {
    val context = LocalContext.current
    val sensors = remember(context) { context.getSystemService(SensorManager::class.java) }
    val accelerometer = remember(sensors) { sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) }
    val shaken by rememberUpdatedState(onShake)
    LifecycleResumeEffect(accelerometer) {
        val detector = ShakeDetector()
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                if (detector.sample(event.values[0], event.values[1], event.values[2], event.timestamp)) shaken()
            }

            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }
        if (accelerometer != null) sensors?.registerListener(listener, accelerometer, SensorManager.SENSOR_DELAY_GAME)
        onPauseOrDispose { sensors?.unregisterListener(listener) }
    }
    return accelerometer != null
}

/**
 * No link yet, or one that did not open: the brand's symbol and the product's name with what Go
 * is for (or what went wrong), then scan and paste. One centred column, the same in the iOS app.
 */
@Composable
private fun StartScreen(go: GoController, scanner: CodeScanner?, error: GoError?) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val canScan = remember(scanner, context) { scanner?.available(context) == true }
    // A note under the buttons: the clipboard held no link, or the scanner failed.
    var note by rememberSaveable { mutableStateOf<Int?>(null) }
    val colors = MaterialTheme.colorScheme
    StatusBarIconsFor(lightBackground = !LocalIsDark.current)
    Surface(Modifier.fillMaxSize().testTag(error?.let { "go.error.${it.name.lowercase()}" } ?: "go.start"), color = colors.background) {
        Box(Modifier.safeDrawingPadding(), contentAlignment = Alignment.Center) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).widthIn(max = 420.dp).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (error == null) {
                    OdeonSymbol(Modifier.width(96.dp))
                    GoWordmark(Modifier.padding(top = 20.dp))
                    Text(
                        stringResource(R.string.app_go_intro),
                        Modifier.padding(top = 8.dp),
                        style = MaterialTheme.typography.bodyLarge,
                        color = colors.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                } else {
                    val (icon, title, body) = error.texts()
                    Box(Modifier.size(72.dp).background(colors.surfaceContainer, CircleShape), contentAlignment = Alignment.Center) {
                        Icon(icon, null, Modifier.size(32.dp), tint = colors.onBackground)
                    }
                    Text(
                        stringResource(title),
                        Modifier.padding(top = 20.dp).semantics { heading() },
                        style = MaterialTheme.typography.headlineSmall,
                        textAlign = TextAlign.Center,
                    )
                    Text(
                        stringResource(body),
                        Modifier.padding(top = 8.dp),
                        style = MaterialTheme.typography.bodyLarge,
                        color = colors.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
                Column(Modifier.padding(top = 32.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (error == GoError.Offline) {
                        GoButton(stringResource(R.string.app_retry), icon = null, prominent = true, tag = "go.retry", onClick = go::retry)
                    }
                    GoButton(
                        stringResource(R.string.app_go_scan),
                        Icons.Rounded.QrCodeScanner,
                        prominent = error != GoError.Offline,
                        tag = "go.scan",
                        enabled = canScan,
                    ) {
                        note = null
                        scope.launch {
                            try {
                                scanner?.scan(context)?.let(go::openText)
                            } catch (e: CancellationException) {
                                throw e
                            } catch (e: Exception) {
                                note = R.string.app_go_scan_unavailable
                            }
                        }
                    }
                    GoButton(stringResource(R.string.app_go_paste), Icons.Rounded.ContentPaste, prominent = false, tag = "go.paste") {
                        val text = clipboardText(context)
                        if (text.isNullOrBlank()) note = R.string.app_go_clipboard_empty else go.openText(text)
                    }
                }
                val shown = note ?: R.string.app_go_scan_unavailable.takeIf { !canScan }
                if (shown != null) {
                    Text(
                        stringResource(shown),
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .padding(top = 16.dp)
                            .semantics { liveRegion = LiveRegionMode.Polite }
                            .testTag(if (shown == R.string.app_go_scan_unavailable) "go.scan.unavailable" else "go.notice"),
                    )
                }
            }
        }
    }
}

/**
 * A button of Go's own screens, as wide as the column: filled in the primary tone for the one
 * thing to do, outlined for the others.
 */
@Composable
private fun GoButton(text: String, icon: ImageVector?, prominent: Boolean, tag: String, enabled: Boolean = true, onClick: () -> Unit) {
    val modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag(tag)
    val label: @Composable RowScope.() -> Unit = {
        if (icon != null) Icon(icon, null, Modifier.padding(end = 8.dp).size(20.dp))
        Text(text, style = MaterialTheme.typography.titleMedium)
    }
    if (prominent) {
        Button(onClick = onClick, modifier = modifier, enabled = enabled, shape = GoBrand.buttonShape, content = label)
    } else {
        OutlinedButton(
            onClick = onClick,
            modifier = modifier,
            enabled = enabled,
            shape = GoBrand.buttonShape,
            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onBackground),
            border = BorderStroke(1.dp, LocalBrand.current.border),
            content = label,
        )
    }
}

@Composable
private fun OpeningScreen(onCancel: () -> Unit) {
    StatusBarIconsFor(lightBackground = !LocalIsDark.current)
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Box(Modifier.safeDrawingPadding().padding(24.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.onBackground)
                Text(stringResource(R.string.app_go_opening), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
                TextButton(onClick = onCancel, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("go.cancel")) {
                    Text(stringResource(R.string.app_go_cancel), style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}

/** The icon, title and body of an error screen. */
private fun GoError.texts(): Triple<ImageVector, Int, Int> = when (this) {
    GoError.Expired -> Triple(Icons.Rounded.TimerOff, R.string.app_go_error_expired_title, R.string.app_go_error_expired_body)
    GoError.Invalid -> Triple(Icons.Rounded.LinkOff, R.string.app_go_error_invalid_title, R.string.app_go_error_invalid_body)
    GoError.Offline -> Triple(Icons.Rounded.CloudOff, R.string.app_go_error_offline_title, R.string.app_go_error_offline_body)
    GoError.Unsupported -> Triple(Icons.Rounded.SystemUpdate, R.string.app_go_error_unsupported_title, R.string.app_go_error_unsupported_body)
}

/** Dark status bar icons over a light background, light ones over a dark one. */
@Composable
private fun StatusBarIconsFor(lightBackground: Boolean) {
    val activity = LocalActivity.current ?: return
    val view = LocalView.current
    SideEffect { WindowCompat.getInsetsController(activity.window, view).isAppearanceLightStatusBars = lightBackground }
}

/** The clipboard's text; Android shows that it was read. */
private fun clipboardText(context: Context): String? {
    val clip = context.getSystemService(ClipboardManager::class.java)?.primaryClip ?: return null
    if (clip.itemCount == 0) return null
    return clip.getItemAt(0).coerceToText(context)?.toString()
}

private const val UPDATED_SHOWN_MS = 2_500L
private val BUTTON_SIZE = 48.dp
private val BUTTON_MARGIN = 10.dp
