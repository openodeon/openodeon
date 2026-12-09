package com.openodeon.scan.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.openodeon.core.ScanUnpairReason
import com.openodeon.scan.PairingProblem
import com.openodeon.scan.PairingUi
import com.openodeon.scan.R

/** Whether the camera may be used: asked on this screen, with its reason. */
enum class CameraAccess { Unknown, Granted, Denied }

class PairingActions(
    val onPair: (String) -> Unit = {},
    val onCamera: () -> Unit = {},
    val onSettings: () -> Unit = {},
    val onClipboard: () -> String? = { null },
)

/**
 * Pairing: scan the code the admin shows (Check-in, a new scanner), or paste its text. Says why
 * the device came back here when it was unpaired.
 */
@Composable
fun PairingScreen(
    pairing: PairingUi,
    camera: CameraAccess,
    cameraOn: Boolean,
    actions: PairingActions,
    viewfinder: @Composable (Modifier) -> Unit,
) {
    var text by rememberSaveable { mutableStateOf("") }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(stringResource(R.string.app_scan_title), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
        Text(
            stringResource(R.string.app_scan_pair_title),
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        pairing.problem?.let { problem ->
            Text(
                problemText(problem),
                style = MaterialTheme.typography.bodyLarge,
                color = Color(0xFFFEE2E2),
                modifier = Modifier.fillMaxWidth()
                    .background(Color(0xFF450A0A), RoundedCornerShape(12.dp))
                    .padding(16.dp)
                    .semantics { liveRegion = LiveRegionMode.Assertive },
            )
        }
        Text(stringResource(R.string.app_scan_pair_intro), style = MaterialTheme.typography.bodyLarge)
        if (cameraOn && camera == CameraAccess.Granted) {
            Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(20.dp)).background(Color.Black)) {
                viewfinder(Modifier.fillMaxSize())
            }
        } else {
            Text(
                stringResource(if (camera == CameraAccess.Denied) R.string.app_scan_camera_denied else R.string.app_scan_camera_why),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Button(
                onClick = if (camera == CameraAccess.Denied) actions.onSettings else actions.onCamera,
                enabled = !pairing.busy,
                modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("scan.pair.camera"),
            ) {
                Icon(Icons.Rounded.QrCodeScanner, contentDescription = null)
                Text(
                    stringResource(if (camera == CameraAccess.Denied) R.string.app_scan_camera_settings else R.string.app_scan_pair_camera),
                    modifier = Modifier.padding(start = 8.dp),
                    style = MaterialTheme.typography.titleMedium,
                )
            }
        }
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            label = { Text(stringResource(R.string.app_scan_pair_placeholder)) },
            singleLine = true,
            enabled = !pairing.busy,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
            keyboardActions = KeyboardActions(onGo = { if (text.isNotBlank()) actions.onPair(text) }),
            trailingIcon = {
                IconButton(onClick = { actions.onClipboard()?.let { text = it } }) {
                    Icon(Icons.Rounded.ContentPaste, contentDescription = stringResource(R.string.app_scan_pair_clipboard))
                }
            },
            modifier = Modifier.fillMaxWidth().testTag("scan.pair.paste"),
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(
                onClick = { actions.onPair(text) },
                enabled = text.isNotBlank() && !pairing.busy,
                modifier = Modifier.heightIn(min = 48.dp).testTag("scan.pair.submit"),
            ) {
                Text(stringResource(R.string.app_scan_pair_submit), style = MaterialTheme.typography.titleMedium)
            }
            if (pairing.busy) {
                CircularProgressIndicator(Modifier.padding(start = 16.dp).size(24.dp), strokeWidth = 3.dp)
                Text(stringResource(R.string.app_scan_pair_pairing), modifier = Modifier.padding(start = 12.dp))
            }
        }
    }
}

@Composable
private fun problemText(problem: PairingProblem): String = stringResource(
    when (problem) {
        PairingProblem.NotACode -> R.string.app_scan_pair_notACode
        PairingProblem.Invalid -> R.string.app_scan_pair_invalid
        PairingProblem.Suspended -> R.string.app_scan_suspended
        PairingProblem.Unreachable -> R.string.app_scan_pair_unreachable
        PairingProblem.Failed -> R.string.app_scan_pair_failed
        is PairingProblem.Unpaired -> when (problem.reason) {
            ScanUnpairReason.REVOKED -> R.string.app_scan_unpaired_revoked
            ScanUnpairReason.EXPIRED -> R.string.app_scan_unpaired_expired
            ScanUnpairReason.UNAUTHORIZED -> R.string.app_scan_unpaired_unauthorized
            ScanUnpairReason.LOCAL_EXPIRY -> R.string.app_scan_unpaired_localExpiry
        }
    },
)

/** The store could not be opened: say so, and try again. */
@Composable
fun FailedScreen(onRetry: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(stringResource(R.string.app_scan_openFailed), style = MaterialTheme.typography.titleMedium)
        Button(onClick = onRetry, modifier = Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.app_retry)) }
    }
}
