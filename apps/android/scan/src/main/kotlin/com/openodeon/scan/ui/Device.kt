package com.openodeon.scan.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.openodeon.core.ScanProfile
import com.openodeon.core.ScanTicketMatch
import com.openodeon.core.TicketRecordState
import com.openodeon.scan.R
import com.openodeon.scan.ScanState

@Composable
private fun TopBar(title: String, onBack: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = stringResource(R.string.app_scan_back))
        }
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
    }
}

/** openodeon's repository: where the source of the release this app names is published (LICENSE-APP-STORE). */
const val SOURCE_CODE_URL = "https://github.com/openodeon/openodeon"

/**
 * The paired device: what staff chose for it in the admin, its sync, where the app's source is
 * published, and "Unpair and erase".
 */
@Composable
fun DeviceScreen(state: ScanState, formats: Formats, appVersion: String, onBack: () -> Unit, onUnpair: () -> Unit) {
    var confirm by rememberSaveable { mutableStateOf(false) }
    val uriHandler = LocalUriHandler.current
    val status = state.status
    val device = status?.device
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.app_scan_device_title), onBack)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
            Fact(stringResource(R.string.app_scan_device_name), device?.name.orEmpty())
            device?.gate?.let { Fact(stringResource(R.string.app_scan_device_gate), it) }
            Fact(
                stringResource(R.string.app_scan_device_profile),
                stringResource(if (device?.profile == ScanProfile.NAMES) R.string.app_scan_device_profile_names else R.string.app_scan_device_profile_gate),
            )
            state.edition?.let { e ->
                val dates = listOfNotNull(e.startsOn?.let(formats::day), e.endsOn?.takeIf { it != e.startsOn }?.let(formats::day)).joinToString(" – ")
                Fact(stringResource(R.string.app_scan_device_edition), dates.ifEmpty { e.id })
            }
            Fact(stringResource(R.string.app_scan_device_lastSync), status?.lastSyncAtMs?.let(formats::dateTime) ?: stringResource(R.string.app_scan_device_never))
            Fact(stringResource(R.string.app_scan_device_queued), (status?.queued ?: 0u).toString())
            status?.expiresAtMs?.let { Fact(stringResource(R.string.app_scan_device_expires), formats.dateTime(it)) }
            Fact(stringResource(R.string.app_scan_device_version), appVersion)
            Fact(
                stringResource(R.string.app_settings_sourceCode),
                stringResource(R.string.app_settings_sourceCode_detail, appVersion),
                Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { uriHandler.openUri(SOURCE_CODE_URL) }.testTag("scan.sourceCode"),
            )
            Button(
                onClick = { confirm = true },
                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError),
                modifier = Modifier.padding(vertical = 24.dp).fillMaxWidth().heightIn(min = 56.dp).testTag("scan.unpair"),
            ) {
                Text(stringResource(R.string.app_scan_unpair), style = MaterialTheme.typography.titleMedium)
            }
        }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            modifier = Modifier.elementIds(),
            title = { Text(stringResource(R.string.app_scan_unpair)) },
            text = { Text(stringResource(R.string.app_scan_unpair_warning)) },
            confirmButton = {
                TextButton(
                    onClick = { confirm = false; onUnpair() },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("scan.unpair.confirm"),
                ) { Text(stringResource(R.string.app_scan_unpair_confirm), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirm = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.app_scan_cancel)) }
            },
        )
    }
}

/**
 * An invite link opened on a paired scanner: pairing erases what the device holds, scans waiting
 * to upload among it, so the link is not used and this says how to use it.
 */
@Composable
fun LinkWhilePairedDialog(onDone: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDone,
        modifier = Modifier.elementIds(),
        title = { Text(stringResource(R.string.app_scan_link_paired_title)) },
        text = { Text(stringResource(R.string.app_scan_link_paired_body)) },
        confirmButton = {
            TextButton(onClick = onDone, modifier = Modifier.heightIn(min = 48.dp).testTag("scan.link.paired.ok")) {
                Text(stringResource(R.string.app_scan_done))
            }
        },
    )
}

@Composable
private fun Fact(label: String, value: String, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(vertical = 10.dp).semantics(mergeDescendants = true) {}) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyLarge)
    }
    HorizontalDivider()
}

/**
 * Search by name or order code (`names` devices): what the phone holds at once, the server's
 * answer while online. A ticket found is checked in online.
 */
@Composable
fun SearchScreen(state: ScanState, formats: Formats, onBack: () -> Unit, onQuery: (String) -> Unit, onCheckIn: (String) -> Unit) {
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    val search = state.search
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.app_scan_search_open), onBack)
        OutlinedTextField(
            value = search.query,
            onValueChange = onQuery,
            label = { Text(stringResource(R.string.app_scan_search_placeholder)) },
            singleLine = true,
            trailingIcon = {
                if (search.query.isNotEmpty()) {
                    IconButton(onClick = { onQuery("") }, modifier = Modifier.testTag("scan.search.clear")) {
                        Icon(Icons.Rounded.Close, stringResource(R.string.app_search_clear))
                    }
                }
            },
            modifier = Modifier.padding(horizontal = 16.dp).fillMaxWidth().testTag("scan.search.field"),
        )
        if (!state.online) {
            Text(
                stringResource(R.string.app_scan_search_fromDevice),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
        }
        if (search.searching) CircularProgressIndicator(Modifier.padding(16.dp).align(Alignment.CenterHorizontally))
        if (search.query.trim().length >= 2 && search.matches.isEmpty() && !search.searching) {
            Text(stringResource(R.string.app_scan_search_none), modifier = Modifier.padding(16.dp), style = MaterialTheme.typography.bodyLarge)
        }
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(search.matches, key = { it.ticketId }) { m ->
                MatchRow(m, formats, open = selected == m.ticketId, busy = search.checkingIn == m.ticketId, onClick = {
                    selected = if (selected == m.ticketId) null else m.ticketId
                }, onCheckIn = { onCheckIn(m.ticketId) })
            }
        }
    }
}

@Composable
private fun MatchRow(m: ScanTicketMatch, formats: Formats, open: Boolean, busy: Boolean, onClick: () -> Unit, onCheckIn: () -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.padding(horizontal = 16.dp).fillMaxWidth().heightIn(min = 64.dp)
            .clickable(onClick = onClick).testTag("scan.search.row.${m.ticketId}"),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(m.holderName ?: m.orderCode.orEmpty(), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            val line = listOfNotNull(m.typeName, m.sessionTitle, m.orderCode).joinToString(" · ")
            if (line.isNotEmpty()) Text(line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            when (m.state) {
                TicketRecordState.CANCELLED -> Text(stringResource(R.string.app_scan_outcome_cancelled), color = MaterialTheme.colorScheme.error)
                TicketRecordState.BLOCKED -> Text(stringResource(R.string.app_scan_outcome_blocked), color = MaterialTheme.colorScheme.error)
                TicketRecordState.VALID -> {}
            }
            m.scans.firstOrNull()?.let {
                Text(stringResource(R.string.app_scan_search_in, formats.time(it.atMs), it.device), color = MaterialTheme.colorScheme.error)
            }
            if (open) {
                Button(
                    onClick = onCheckIn,
                    enabled = !busy,
                    modifier = Modifier.padding(top = 8.dp).fillMaxWidth().heightIn(min = 56.dp).testTag("scan.checkin"),
                ) {
                    if (busy) CircularProgressIndicator(Modifier.padding(end = 8.dp), strokeWidth = 2.dp)
                    Text(stringResource(R.string.app_scan_checkin), style = MaterialTheme.typography.titleMedium)
                }
            }
        }
    }
}
