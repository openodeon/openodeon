package com.openodeon.scan.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bolt
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.core.CheckInAdmits
import com.openodeon.core.ScanConnectivity
import com.openodeon.core.ScanList
import com.openodeon.scan.R
import com.openodeon.scan.ScanState
import android.text.format.DateFormat
import android.text.format.DateUtils
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** Times and dates on the device's clock and in its language. */
class Formats(val zone: ZoneId = ZoneId.systemDefault()) {
    fun time(ms: Long): String = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withZone(zone).format(Instant.ofEpochMilli(ms))

    fun dateTime(ms: Long): String = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withZone(zone).format(Instant.ofEpochMilli(ms))

    /** A festival day (`YYYY-MM-DD`) as words, without the year: `Saturday 10 July`. */
    fun day(iso: String): String = runCatching {
        val locale = Locale.getDefault()
        DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "EEEEdMMMM"), locale).format(LocalDate.parse(iso))
    }.getOrDefault(iso)
}

/** "5 minutes ago", in the device's language. */
fun agoText(then: Long, now: Long): String =
    DateUtils.getRelativeTimeSpanString(then, now, DateUtils.MINUTE_IN_MILLIS, DateUtils.FORMAT_ABBREV_RELATIVE).toString()

/** Where a list stands at [now] by its window: open, not open yet, closed. */
enum class ListWindow { Open, NotYet, Closed, Cancelled }

fun ScanList.window(now: Long): ListWindow = when {
    sessionCancelled -> ListWindow.Cancelled
    validFromMs?.let { now < it } == true -> ListWindow.NotYet
    validUntilMs?.let { now >= it } == true -> ListWindow.Closed
    else -> ListWindow.Open
}

/**
 * A list's name, else what it admits: its session's title (else "Session"), its date, or the whole
 * edition (the automatic list of an edition that sells passes or day tickets has no name).
 */
@Composable
fun ScanList.title(formats: Formats): String = name?.takeIf { it.isNotBlank() } ?: when (val a = admits) {
    is CheckInAdmits.Session -> sessionTitle ?: stringResource(R.string.app_scan_list_session)
    is CheckInAdmits.Day -> formats.day(a.day)
    CheckInAdmits.Edition -> stringResource(R.string.app_scan_list_edition)
}

/**
 * The header of every paired screen: the device's name and gate, the connection ("Offline,
 * synced 4 min ago"), what waits to upload, sync now, and the device's screen.
 */
@Composable
fun StatusHeader(state: ScanState, now: Long, onSync: () -> Unit, onDevice: () -> Unit, modifier: Modifier = Modifier) {
    val device = state.status?.device
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(
                    device?.let { d -> d.gate?.let { "${d.name} · $it" } ?: d.name }.orEmpty(),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            IconButton(onClick = onSync, enabled = !state.syncing, modifier = Modifier.testTag("scan.sync")) {
                if (state.syncing) {
                    CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
                } else {
                    Icon(Icons.Rounded.Sync, contentDescription = stringResource(R.string.app_scan_sync))
                }
            }
            IconButton(onClick = onDevice, modifier = Modifier.testTag("scan.device.open")) {
                Icon(Icons.Rounded.PhoneAndroid, contentDescription = stringResource(R.string.app_scan_device_title))
            }
        }
        Column(Modifier.testTag("scan.status").semantics(mergeDescendants = true) {}) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val (dot, text) = connectivityLine(state, now)
                Box(Modifier.size(10.dp).background(dot, CircleShape))
                Spacer(Modifier.width(8.dp))
                Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            val queued = state.status?.queued?.toInt() ?: 0
            if (queued > 0) {
                Text(
                    pluralStringResource(R.plurals.app_scan_status_queued, queued, queued),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color(0xFFFACC15),
                    modifier = Modifier.padding(start = 18.dp),
                )
            }
        }
        if (state.suspended || state.syncFailed) {
            Text(
                stringResource(if (state.suspended) R.string.app_scan_suspended else R.string.app_scan_sync_failed),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
    }
}

@Composable
private fun connectivityLine(state: ScanState, now: Long): Pair<Color, String> {
    val status = state.status
    return when (status?.connectivity) {
        ScanConnectivity.Online, null -> Color(0xFF22C55E) to stringResource(R.string.app_scan_status_online)
        is ScanConnectivity.LocalFirst -> Color(0xFFFACC15) to stringResource(R.string.app_scan_sync_unreachable)
        ScanConnectivity.Offline -> {
            val last = status.lastSyncAtMs
            val minutes = last?.let { ((now - it) / 60_000L).toInt().coerceAtLeast(0) }
            Color(0xFF9CA3AF) to when {
                minutes == null -> stringResource(R.string.app_scan_status_offlineNever)
                minutes < 1 -> stringResource(R.string.app_scan_status_offline, stringResource(R.string.app_scan_status_justNow))
                else -> stringResource(R.string.app_scan_status_offline, agoText(last, now))
            }
        }
    }
}

/** The device's check-in lists: pick the one this door scans. */
@Composable
fun ListsScreen(state: ScanState, now: Long, formats: Formats, onList: (String) -> Unit, onSync: () -> Unit, onDevice: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        StatusHeader(state, now, onSync, onDevice)
        HorizontalDivider()
        Text(
            stringResource(R.string.app_scan_lists_title),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 8.dp).semantics { heading() },
        )
        if (state.lists.isEmpty()) {
            Text(
                stringResource(R.string.app_scan_lists_empty),
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(16.dp),
            )
        }
        LazyColumn(Modifier.fillMaxSize().testTag("scan.lists"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(state.lists, key = { it.id }) { list -> ListRow(list, now, formats) { onList(list.id) } }
        }
    }
}

@Composable
private fun ListRow(list: ScanList, now: Long, formats: Formats, onClick: () -> Unit) {
    val window = list.window(now)
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.padding(horizontal = 16.dp).fillMaxWidth().heightIn(min = 72.dp)
            .clickable(onClick = onClick).testTag("scan.list.${list.id}"),
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(list.title(formats), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                val line = listOfNotNull(
                    list.sessionStartsAtMs?.let(formats::dateTime),
                    list.placeName,
                ).joinToString(" · ")
                if (line.isNotEmpty()) Text(line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    WindowChip(window)
                    if (list.fastMode) {
                        Icon(Icons.Rounded.Bolt, contentDescription = null, tint = Color(0xFFFACC15), modifier = Modifier.size(18.dp))
                        Text(stringResource(R.string.app_scan_list_fast), style = MaterialTheme.typography.labelLarge, color = Color(0xFFFACC15))
                    }
                }
            }
            Icon(Icons.Rounded.ChevronRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun WindowChip(window: ListWindow) {
    val (color, text) = when (window) {
        ListWindow.Open -> Color(0xFF86EFAC) to stringResource(R.string.app_scan_list_open)
        ListWindow.NotYet -> Color(0xFFD4D4D8) to stringResource(R.string.app_scan_list_notYet)
        ListWindow.Closed -> Color(0xFFD4D4D8) to stringResource(R.string.app_scan_list_closed)
        ListWindow.Cancelled -> Color(0xFFFCA5A5) to stringResource(R.string.app_scan_list_cancelled)
    }
    Text(text, style = MaterialTheme.typography.labelLarge, color = color)
}
