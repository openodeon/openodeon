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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.FlashlightOff
import androidx.compose.material.icons.rounded.FlashlightOn
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Undo
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.openodeon.core.CheckInOutcome
import com.openodeon.core.ScanConnectivity
import com.openodeon.core.ScanDecidedBy
import com.openodeon.core.ScanResult
import com.openodeon.core.ScanUndoResult
import com.openodeon.scan.Feedback
import com.openodeon.scan.Notice
import com.openodeon.scan.R
import com.openodeon.scan.ScanState
import com.openodeon.scan.ShownResult

class ScannerActions(
    val onBack: () -> Unit = {},
    val onSync: () -> Unit = {},
    val onDevice: () -> Unit = {},
    val onTorch: (Boolean) -> Unit = {},
    val onOffline: (Boolean) -> Unit = {},
    val onUndoLast: () -> Unit = {},
    val onUndo: (String) -> Unit = {},
    val onSearch: () -> Unit = {},
    val onDismiss: () -> Unit = {},
    val onNotice: () -> Unit = {},
)

/**
 * The scanner of one list: the camera always live under the header, the list and its counts at
 * the top, the tools at the bottom, and each result over the camera.
 */
@Composable
fun ScannerScreen(
    state: ScanState,
    now: Long,
    formats: Formats,
    actions: ScannerActions,
    torchAvailable: Boolean = true,
    camera: @Composable (Modifier) -> Unit,
) {
    var recentOpen by rememberSaveable { mutableStateOf(false) }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        camera(Modifier.fillMaxSize().testTag("scan.scanner"))
        Column(Modifier.fillMaxSize()) {
            Surface(color = Color.Black.copy(alpha = 0.72f)) {
                Column {
                    // The arrow on the header's first row (the device's name), not the middle of the block.
                    Row(verticalAlignment = Alignment.Top) {
                        IconButton(onClick = actions.onBack, modifier = Modifier.padding(top = 8.dp)) {
                            Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = stringResource(R.string.app_scan_back))
                        }
                        StatusHeader(state, now, actions.onSync, actions.onDevice, Modifier.weight(1f))
                    }
                    Row(Modifier.padding(horizontal = 16.dp).padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            state.list?.title(formats).orEmpty(),
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.weight(1f),
                        )
                        state.counts?.let { c ->
                            Text(
                                c.expected?.let { stringResource(R.string.app_scan_counts_of, c.admitted.toInt(), it.toInt()) }
                                    ?: stringResource(R.string.app_scan_counts_admitted, c.admitted.toInt()),
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.testTag("scan.counts"),
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.weight(1f))
            if (state.result == null) {
                Text(
                    stringResource(R.string.app_scan_scanner_hint),
                    style = MaterialTheme.typography.bodyLarge,
                    color = Color.White,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(16.dp)
                        .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(12.dp)).padding(12.dp),
                )
            }
            state.notice?.let { NoticeBar(it, actions.onNotice) }
            if (recentOpen) RecentPanel(state, formats, onUndo = { actions.onUndo(it); recentOpen = false })
            ToolBar(state, torchAvailable, actions, recentOpen) { recentOpen = !recentOpen }
        }
        state.result?.let { ResultOverlay(it, formats, actions.onDismiss) }
    }
}

@Composable
private fun ToolBar(state: ScanState, torchAvailable: Boolean, actions: ScannerActions, recentOpen: Boolean, onRecent: () -> Unit) {
    val offline = state.status?.connectivity == ScanConnectivity.Offline
    Surface(color = Color.Black.copy(alpha = 0.8f)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
            if (torchAvailable) {
                Tool(
                    if (state.torch) Icons.Rounded.FlashlightOn else Icons.Rounded.FlashlightOff,
                    stringResource(R.string.app_scan_torch),
                    "scan.torch",
                    selected = state.torch,
                ) { actions.onTorch(!state.torch) }
            }
            Tool(Icons.Rounded.CloudOff, stringResource(R.string.app_scan_offline), "scan.offline", selected = offline) { actions.onOffline(!offline) }
            Tool(Icons.Rounded.Undo, stringResource(R.string.app_scan_undo), "scan.undo", enabled = state.recent.isNotEmpty()) { actions.onUndoLast() }
            Tool(Icons.Rounded.History, stringResource(R.string.app_scan_undo_recent), "scan.recent", selected = recentOpen) { onRecent() }
            if (state.names) Tool(Icons.Rounded.Search, stringResource(R.string.app_scan_search_open), "scan.search.open") { actions.onSearch() }
        }
    }
}

@Composable
private fun Tool(icon: ImageVector, label: String, tag: String, selected: Boolean? = null, enabled: Boolean = true, onClick: () -> Unit) {
    val tint = when {
        !enabled -> Color.White.copy(alpha = 0.4f)
        selected == true -> Color(0xFFFACC15)
        else -> Color.White
    }
    Column(
        Modifier.widthIn(min = 64.dp).heightIn(min = 56.dp)
            .clickable(enabled = enabled, onClick = onClick)
            .semantics(mergeDescendants = true) {
                role = if (selected != null) Role.Switch else Role.Button
                if (selected != null) this.selected = selected
            }
            .testTag(tag)
            .padding(6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(26.dp))
        Text(label, style = MaterialTheme.typography.labelMedium, color = tint)
    }
}

@Composable
private fun RecentPanel(state: ScanState, formats: Formats, onUndo: (String) -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp)) {
        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
            Text(
                stringResource(R.string.app_scan_undo_recent),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
            if (state.recent.isEmpty()) {
                Text(stringResource(R.string.app_scan_undo_nothing), modifier = Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            state.recent.take(5).forEach { r ->
                HorizontalDivider()
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(formats.time(r.scan.atMs), style = MaterialTheme.typography.titleSmall)
                        r.label?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                    TextButton(onClick = { onUndo(r.scan.nonce) }, modifier = Modifier.heightIn(min = 48.dp)) {
                        Text(stringResource(R.string.app_scan_undo_one))
                    }
                }
            }
        }
    }
}

@Composable
private fun NoticeBar(notice: Notice, onDismiss: () -> Unit) {
    val text = stringResource(
        when (notice) {
            is Notice.Undo -> when (notice.result) {
                ScanUndoResult.UNDONE -> R.string.app_scan_undo_undone
                ScanUndoResult.QUEUED -> R.string.app_scan_undo_queued
                ScanUndoResult.ALREADY_UNDONE -> R.string.app_scan_undo_alreadyUndone
                ScanUndoResult.NOT_FOUND -> R.string.app_scan_undo_notFound
                ScanUndoResult.TOO_LATE -> R.string.app_scan_undo_tooLate
            }
            Notice.NothingToUndo -> R.string.app_scan_undo_nothing
            Notice.NeedsConnection -> R.string.app_scan_checkin_needsConnection
            Notice.Failed -> R.string.app_scan_failed
        },
    )
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHighest,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.padding(12.dp).fillMaxWidth().clickable(onClick = onDismiss)
            .semantics { liveRegion = LiveRegionMode.Polite },
    ) {
        Text(text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(16.dp))
    }
}

/** What an outcome is called on screen. */
@Composable
fun outcomeText(outcome: CheckInOutcome): String = stringResource(
    when (outcome) {
        CheckInOutcome.OK -> R.string.app_scan_outcome_ok
        CheckInOutcome.ALREADY_USED -> R.string.app_scan_outcome_alreadyUsed
        CheckInOutcome.CANCELLED -> R.string.app_scan_outcome_cancelled
        CheckInOutcome.BLOCKED -> R.string.app_scan_outcome_blocked
        CheckInOutcome.REVOKED -> R.string.app_scan_outcome_revoked
        CheckInOutcome.WRONG_LIST -> R.string.app_scan_outcome_wrongList
        CheckInOutcome.NOT_YET_VALID -> R.string.app_scan_outcome_notYetValid
        CheckInOutcome.EXPIRED -> R.string.app_scan_outcome_expired
        CheckInOutcome.TEST -> R.string.app_scan_outcome_test
        CheckInOutcome.UNKNOWN -> R.string.app_scan_outcome_unknown
    },
)

/**
 * A result over the camera: its colour, its icon and its word, then what the ticket is. Read out
 * by TalkBack as it appears. A tap or "OK" dismisses it; one with the type's check-in text stays
 * until then.
 */
@Composable
fun ResultOverlay(shown: ShownResult, formats: Formats, onDismiss: () -> Unit) {
    val r = shown.result
    val kind = shown.feedback
    val fg = kind.foreground()
    val title = outcomeText(r.outcome)
    val lines = resultLines(r, formats)
    val spoken = (listOf(title) + listOfNotNull(r.checkInText?.takeIf { r.outcome == CheckInOutcome.OK }) + lines).joinToString(". ")
    Box(
        Modifier.fillMaxSize().background(kind.background())
            .clickable(onClick = onDismiss)
            .testTag("scan.result")
            .semantics {
                liveRegion = LiveRegionMode.Assertive
                contentDescription = spoken
            },
    ) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Spacer(Modifier.height(48.dp))
            Icon(
                when (kind) {
                    Feedback.Ok -> Icons.Rounded.CheckCircle
                    Feedback.Refused -> Icons.Rounded.Block
                    Feedback.Attention -> Icons.Rounded.Warning
                },
                contentDescription = null,
                tint = fg,
                modifier = Modifier.size(120.dp),
            )
            Spacer(Modifier.height(16.dp))
            Text(title, style = MaterialTheme.typography.displayMedium, fontWeight = FontWeight.Black, color = fg, textAlign = TextAlign.Center)
            // What staff check before admitting: on an admission only, not on a refusal or a test.
            r.checkInText?.takeIf { r.outcome == CheckInOutcome.OK }?.let {
                Spacer(Modifier.height(16.dp))
                Text(
                    it,
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    color = kind.background(),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.background(fg, RoundedCornerShape(12.dp)).padding(horizontal = 20.dp, vertical = 12.dp),
                )
            }
            Spacer(Modifier.height(20.dp))
            lines.forEachIndexed { i, line ->
                Text(
                    line,
                    style = if (i == 0) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.titleMedium,
                    fontWeight = if (i == 0) FontWeight.SemiBold else FontWeight.Normal,
                    color = fg,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(vertical = 2.dp),
                )
            }
            Spacer(Modifier.height(32.dp))
            Button(
                onClick = onDismiss,
                colors = ButtonDefaults.buttonColors(containerColor = fg, contentColor = kind.background()),
                modifier = Modifier.heightIn(min = 56.dp).widthIn(min = 160.dp).testTag("scan.result.dismiss"),
            ) {
                Text(stringResource(R.string.app_scan_done), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            }
        }
    }
}

/** The holder, the type, the session, the order, the first scan, where it was decided. */
@Composable
private fun resultLines(r: ScanResult, formats: Formats): List<String> = buildList {
    r.holderName?.let(::add)
    listOfNotNull(r.typeName, r.sessionTitle).takeIf { it.isNotEmpty() }?.let { add(it.joinToString(" · ")) }
    r.orderCode?.let { add(stringResource(R.string.app_scan_result_order, it)) }
    if (r.outcome == CheckInOutcome.ALREADY_USED) {
        r.firstScan?.let { add(stringResource(R.string.app_scan_result_firstScan, formats.time(it.atMs), it.device)) }
        if (r.scanCount > 1u) add(pluralStringResource(R.plurals.app_scan_result_count, r.scanCount.toInt(), r.scanCount.toInt()))
    }
    if (r.decidedBy is ScanDecidedBy.Device) {
        add(stringResource(if (r.queued) R.string.app_scan_result_queued else R.string.app_scan_result_onDevice))
    }
}
