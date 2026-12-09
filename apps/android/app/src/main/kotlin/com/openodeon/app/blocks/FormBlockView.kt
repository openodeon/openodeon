package com.openodeon.app.blocks

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openodeon.app.R
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.navigation.Destination
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.FormBlock
import com.openodeon.generated.FormUpsert

/**
 * `form@1`: a form of the `forms` feed by id, as the card that opens it. The heading, the intro
 * and the button are on one card (`card`), or the same column without the card (`inline`). The
 * button is titled by the form's `submitLabel`, else "Open the form", and opens the form's page
 * on the event's website in a sheet ([com.openodeon.app.ui.FormSheet]).
 *
 * A form that is not in the feed (a draft, a deleted one) renders nothing, the heading included,
 * and neither does any form while the snapshot names no address for the forms' pages ([BlockEnv.formsUrl]).
 */
@Composable
fun FormBlockView(block: FormBlock) {
    val env = LocalBlockEnv.current
    val p = block.props
    val form = rememberForm(p.formId) ?: return
    if (env.formsUrl == null) return
    val column: @Composable () -> Unit = {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            p.heading?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onBackground, modifier = Modifier.semantics { heading() })
            }
            p.intro?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Button(
                onClick = { env.onOpen(Destination.Form(form.id)) },
                shape = LocalRadii.current.pill,
                modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("form.open.${form.key}"),
            ) {
                Text(
                    form.submitLabel?.takeIf { it.isNotBlank() } ?: stringResource(R.string.app_form_open),
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
    Box(Modifier.padding(horizontal = gutter()).fillMaxWidth()) {
        if (block.variant == "inline") {
            column()
        } else {
            Box(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow, RoundedCornerShape(LocalRadii.current.large)).padding(LocalSpacing.current.card)) { column() }
        }
    }
}

/** The form [id] of the `forms` feed; null while it loads and when it is not there. */
@Composable
fun rememberForm(id: String): FormUpsert? = rememberItems("forms", listOf(id), ItemTypes.forms)?.firstOrNull()
