package com.openodeon.app.update

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Construction
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.brandTint
import com.openodeon.app.ui.elementIds

@Composable
private fun GateScreen(id: String, icon: ImageVector, title: String, message: String, action: (@Composable () -> Unit)? = null) {
    Surface(Modifier.fillMaxSize().testTag(id), color = MaterialTheme.colorScheme.background) {
        Box(Modifier.safeDrawingPadding().padding(32.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(72.dp).clip(CircleShape).background(brandTint(LocalBrand.current.primaryIcon)), contentAlignment = Alignment.Center) {
                    Icon(icon, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(36.dp))
                }
                Text(title, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() })
                Text(message, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
                action?.invoke()
            }
        }
    }
}

/** Below `minSupportedBuild`: nothing else shows until the app is updated. */
@Composable
fun ForceUpdateScreen(onUpdate: () -> Unit) {
    GateScreen("gate.forceUpdate", Icons.Rounded.SystemUpdate, stringResource(R.string.app_update_title), stringResource(R.string.app_update_required_body)) {
        Button(onClick = onUpdate, shape = LocalRadii.current.pill, modifier = Modifier.padding(top = 8.dp).testTag("gate.update")) { Text(stringResource(R.string.app_update_button)) }
    }
}

/** Maintenance mode: its message, else the app's own. */
@Composable
fun MaintenanceScreen(message: String?) {
    GateScreen("gate.maintenance", Icons.Rounded.Construction, stringResource(R.string.app_maintenance_title), message ?: stringResource(R.string.app_maintenance_default))
}

/** Below `recommendedBuild`: a prompt over the content, dismissed for that build. */
@Composable
fun RecommendUpdateDialog(onUpdate: () -> Unit, onLater: () -> Unit) {
    AlertDialog(
        onDismissRequest = onLater,
        modifier = Modifier.elementIds(),
        icon = { Icon(Icons.Rounded.SystemUpdate, null) },
        iconContentColor = BrandDefaults.dialogIcon,
        title = { Text(stringResource(R.string.app_update_available_title)) },
        text = { Text(stringResource(R.string.app_update_available_body)) },
        confirmButton = { TextButton(onClick = onUpdate, colors = BrandDefaults.textButtonColors()) { Text(stringResource(R.string.app_update_button)) } },
        dismissButton = { TextButton(onClick = onLater, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("gate.later")) { Text(stringResource(R.string.app_update_later)) } },
    )
}
