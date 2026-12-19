package com.openodeon.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.NotificationsOff
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.blocks.gutter
import com.openodeon.app.push.NotificationAsk
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.LocalRadii

/**
 * Why the app would like to notify, before the system asks ([NotificationAsk]). Once the system's
 * prompt cannot show any more, the same sheet leads to the system's settings. [withNews]: the
 * build can be sent the organizers' news, else reminders are all there is to say.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotificationSheet(sheet: NotificationAsk.Sheet, withNews: Boolean, onAllow: () -> Unit, onLater: () -> Unit) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    fun close(then: () -> Unit) {
        scope.launch { state.hide() }.invokeOnCompletion { then() }
    }
    ModalBottomSheet(
        onDismissRequest = onLater,
        sheetState = state,
        modifier = Modifier.elementIds(),
        contentWindowInsets = { WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal) },
    ) {
        NotificationSheetContent(sheet, withNews, onAllow = { close(onAllow) }, onLater = { close(onLater) })
    }
}

/** What [NotificationSheet] holds. */
@Composable
fun NotificationSheetContent(sheet: NotificationAsk.Sheet, withNews: Boolean, onAllow: () -> Unit, onLater: () -> Unit) {
    val ask = sheet == NotificationAsk.Sheet.Ask
    Column(
        Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 24.dp, end = 24.dp, bottom = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Icon(Icons.Rounded.NotificationsActive, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(44.dp))
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.app_push_prompt_title),
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
                textAlign = TextAlign.Center,
            )
            Text(
                stringResource(
                    when {
                        !ask -> R.string.app_push_prompt_blocked
                        withNews -> R.string.app_push_prompt_body
                        else -> R.string.app_reminders_prompt_body
                    },
                ),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Button(onClick = onAllow, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("push.prompt.allow")) {
                Text(stringResource(if (ask) R.string.app_push_prompt_allow else R.string.app_push_openSettings))
            }
            TextButton(onClick = onLater, colors = BrandDefaults.textButtonColors(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("push.prompt.later")) {
                Text(stringResource(R.string.app_push_prompt_later))
            }
        }
    }
}

/** What a screen needs to say that notifications are off and to turn them on. */
@Immutable
data class NotificationsOff(
    /** The system's prompt cannot show any more: the button leads to the system's settings. */
    val blocked: Boolean,
    val turnOn: () -> Unit,
)

/** Null while notifications are on, there is nothing to notify about, or the app has none (a preview). */
val LocalNotificationsOff = compositionLocalOf<NotificationsOff?> { null }

/**
 * While notifications are off, at the top of the favorites and of My tickets: what the person
 * misses there ([message]), and the button that turns them on. Nothing while they are on.
 */
@Composable
fun NotificationsOffRow(message: String, modifier: Modifier = Modifier) {
    val off = LocalNotificationsOff.current ?: return
    val scheme = MaterialTheme.colorScheme
    Row(
        modifier
            .padding(horizontal = gutter())
            .fillMaxWidth()
            .clip(RoundedCornerShape(LocalRadii.current.large))
            .background(scheme.surfaceContainerLow)
            .testTag("push.off")
            .padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.NotificationsOff, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(22.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(stringResource(R.string.app_push_off_title), style = MaterialTheme.typography.titleSmall, color = scheme.onSurface)
            Text(message, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant)
        }
        TextButton(onClick = off.turnOn, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("push.off.turnOn")) {
            Text(stringResource(if (off.blocked) R.string.app_push_openSettings else R.string.app_push_turnOn))
        }
    }
}
