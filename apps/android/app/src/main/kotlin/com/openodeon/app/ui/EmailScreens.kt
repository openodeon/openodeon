package com.openodeon.app.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Email
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.MarkEmailUnread
import androidx.compose.material.icons.rounded.RemoveCircleOutline
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.gutter
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.app.tickets.EmailException
import com.openodeon.app.tickets.EmailFailure
import com.openodeon.app.tickets.MyTickets
import com.openodeon.app.tickets.TicketsState

// A verified address in My tickets (CONTRACT.md, My tickets): "Find my tickets by email" mails a
// 6-digit code to the address the person bought with; typed back, it links the address to the
// install, which then brings every order made with it, from the web or another phone. My tickets
// shows the address with a way to change or remove it.
//
// Tags: `tickets.email.open`, `tickets.email.field`, `tickets.email.send`, `tickets.email.code`,
// `tickets.email.verify`, `tickets.email.resend`, `tickets.email.linked`, `tickets.email.change`,
// `tickets.email.remove`, `tickets.email.remove.confirm`.

/** The wait before another code may be asked for. */
private const val RESEND_WAIT_MS = 30_000L

/**
 * The full-screen dialog that finds tickets by email: the address, then the code mailed to it.
 * [initialEmail]: the address to start with (Change, Confirm again); the code's step when a code
 * sent to it is still good.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FindByEmailDialog(state: TicketsState, actions: MyTickets, initialEmail: String?, onDismiss: () -> Unit) {
    val start = initialEmail ?: state.codeSent?.first ?: ""
    var email by rememberSaveable { mutableStateOf(start) }
    var codeStep by rememberSaveable { mutableStateOf(start.isNotEmpty() && actions.codeWaiting(start)) }
    var code by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<EmailFailure?>(null) }
    var working by remember { mutableStateOf(false) }
    var resendAt by rememberSaveable { mutableLongStateOf(state.codeSent?.second?.plus(RESEND_WAIT_MS) ?: 0L) }
    val scope = rememberCoroutineScope()

    fun fail(e: EmailFailure) {
        error = e
        if (e is EmailFailure.RateLimited) resendAt = System.currentTimeMillis() + e.seconds * 1000
    }

    fun send() {
        if (!plausible(email) || working) return
        working = true
        error = null
        scope.launch {
            try {
                actions.sendEmailCode(email)
                resendAt = System.currentTimeMillis() + RESEND_WAIT_MS
                code = ""
                codeStep = true
            } catch (e: EmailException) {
                fail(e.failure)
            }
            working = false
        }
    }

    fun verify() {
        if (code.length != 6 || working) return
        working = true
        error = null
        scope.launch {
            try {
                actions.verifyEmail(email, code)
                working = false
                onDismiss()
            } catch (e: EmailException) {
                fail(e.failure)
                code = ""
                working = false
            }
        }
    }

    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(resendAt) {
        while (true) {
            now = System.currentTimeMillis()
            if (now >= resendAt) break
            delay(1000)
        }
    }
    Dialog(onDismissRequest = { if (!working) onDismiss() }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // The dialog's own window: its status bar's icons dark on the light ground, as the app's.
        val view = androidx.compose.ui.platform.LocalView.current
        val dark = com.openodeon.app.theme.LocalIsDark.current
        androidx.compose.runtime.SideEffect {
            (view.parent as? androidx.compose.ui.window.DialogWindowProvider)?.window?.let {
                androidx.core.view.WindowCompat.getInsetsController(it, view).isAppearanceLightStatusBars = !dark
            }
        }
        EmailSteps(
            codeStep = codeStep,
            email = email,
            onEmail = {
                email = it
                error = null
            },
            code = code,
            onCode = { typed ->
                // Typed, pasted ("123 456") or filled from the mail: the digits, six at most.
                code = typed.filter { it in '0'..'9' }.take(6)
                if (code.isNotEmpty()) error = null
                if (code.length == 6) verify()
            },
            error = error,
            working = working,
            resendLeft = ((resendAt - now + 999) / 1000).coerceAtLeast(0),
            onSend = ::send,
            onVerify = ::verify,
            onOtherAddress = {
                error = null
                codeStep = false
            },
            onClose = onDismiss,
        )
    }
}

/** The steps of [FindByEmailDialog] as they stand: the address, or the code with [resendLeft] seconds before a new one. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EmailSteps(
    codeStep: Boolean,
    email: String,
    onEmail: (String) -> Unit,
    code: String,
    onCode: (String) -> Unit,
    error: EmailFailure?,
    working: Boolean,
    resendLeft: Long,
    onSend: () -> Unit,
    onVerify: () -> Unit,
    onOtherAddress: () -> Unit,
    onClose: () -> Unit,
    focus: Boolean = true,
) {
    val scheme = MaterialTheme.colorScheme
    Scaffold(
        modifier = Modifier.fillMaxSize().elementIds(),
        containerColor = scheme.background,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.app_tickets_email_title)) },
                navigationIcon = {
                    IconButton(onClick = onClose, enabled = !working, modifier = Modifier.testTag("tickets.email.close")) {
                        Icon(Icons.Rounded.Close, stringResource(R.string.app_tickets_email_cancel))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = scheme.background),
            )
        },
    ) { inner ->
        AnimatedContent(
            codeStep,
            modifier = Modifier.padding(inner).imePadding(),
            transitionSpec = { (slideInHorizontally(tween(260)) { if (targetState) it / 3 else -it / 3 } + fadeIn(tween(200))) togetherWith fadeOut(tween(120)) },
            label = "step",
        ) { showsCode ->
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(top = 8.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                val requester = remember { FocusRequester() }
                if (focus) LaunchedEffect(showsCode) { runCatching { requester.requestFocus() } }
                if (!showsCode) {
                    Heading(Icons.Rounded.MarkEmailUnread, stringResource(R.string.app_tickets_email_lead_title), stringResource(R.string.app_tickets_email_intro))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = email,
                            onValueChange = onEmail,
                            label = { Text(stringResource(R.string.app_tickets_email_field)) },
                            singleLine = true,
                            isError = error != null,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Send, capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
                            keyboardActions = KeyboardActions(onSend = { onSend() }),
                            shape = RoundedCornerShape(LocalRadii.current.medium),
                            modifier = Modifier.fillMaxWidth().focusRequester(requester).semantics { contentType = ContentType.EmailAddress }.testTag("tickets.email.field"),
                        )
                        error?.let { ErrorLine(it) }
                    }
                    PrimaryButton(stringResource(R.string.app_tickets_email_send), enabled = plausible(email), working = working, id = "tickets.email.send", onClick = onSend)
                } else {
                    Heading(Icons.Rounded.Lock, stringResource(R.string.app_tickets_email_code_title), stringResource(R.string.app_tickets_email_code_sent, email.trim()))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = code,
                            onValueChange = onCode,
                            label = { Text(stringResource(R.string.app_tickets_email_code_field)) },
                            singleLine = true,
                            isError = error != null,
                            textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 28.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 8.sp, textAlign = TextAlign.Center, color = scheme.onSurface),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { onVerify() }),
                            shape = RoundedCornerShape(LocalRadii.current.medium),
                            modifier = Modifier.fillMaxWidth().focusRequester(requester).semantics { contentType = ContentType.SmsOtpCode }.testTag("tickets.email.code"),
                        )
                        error?.let { ErrorLine(it) }
                    }
                    PrimaryButton(stringResource(R.string.app_tickets_email_verify), enabled = code.length == 6, working = working, id = "tickets.email.verify", onClick = onVerify)
                    Column {
                        TextButton(onClick = onSend, enabled = resendLeft == 0L && !working, modifier = Modifier.heightIn(min = 48.dp).testTag("tickets.email.resend")) {
                            Text(
                                if (resendLeft > 0) stringResource(R.string.app_tickets_email_resendIn, "%d:%02d".format(Locale.getDefault(Locale.Category.FORMAT), resendLeft / 60, resendLeft % 60)) else stringResource(R.string.app_tickets_email_resend),
                                color = if (resendLeft > 0) scheme.onSurfaceVariant else LocalBrand.current.primaryText,
                            )
                        }
                        TextButton(onClick = onOtherAddress, enabled = !working, modifier = Modifier.heightIn(min = 48.dp)) {
                            Text(stringResource(R.string.app_tickets_email_otherAddress), color = LocalBrand.current.primaryText)
                        }
                    }
                }
            }
        }
    }
}

/** Something@something: the server says the rest. */
private fun plausible(email: String): Boolean {
    val e = email.trim()
    val at = e.indexOf('@')
    return at > 0 && at < e.length - 1 && ' ' !in e
}

@Composable
private fun Heading(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, text: String) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(icon, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(30.dp))
        Text(title, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onBackground, modifier = Modifier.semantics { heading() })
        Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ErrorLine(failure: EmailFailure) {
    val text = when (failure) {
        EmailFailure.InvalidAddress -> stringResource(R.string.app_tickets_email_error_invalid)
        EmailFailure.CodeInvalid -> stringResource(R.string.app_tickets_email_error_code)
        is EmailFailure.RateLimited -> ((failure.seconds + 59) / 60).toInt().coerceAtLeast(1).let { pluralStringResource(R.plurals.app_tickets_email_error_rateLimited, it, it) }
        EmailFailure.MailFailed -> stringResource(R.string.app_tickets_email_error_mail)
        EmailFailure.Unavailable -> stringResource(R.string.app_tickets_email_error_unavailable)
        EmailFailure.Offline -> stringResource(R.string.app_tickets_email_error_offline)
        EmailFailure.Paused -> stringResource(R.string.app_tickets_claim_paused)
    }
    Row(
        Modifier.testTag("tickets.email.error").semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Assertive },
        verticalAlignment = Alignment.Top,
    ) {
        Icon(Icons.Rounded.ErrorOutline, null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp).padding(top = 1.dp))
        Spacer(Modifier.width(8.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
    }
}

@Composable
private fun PrimaryButton(text: String, enabled: Boolean, working: Boolean, id: String, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled && !working, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag(id)) {
        if (working) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary) else Text(text)
    }
}

/**
 * My tickets' part of the verified address: "Find my tickets by email" while none is linked, else
 * the address with Change and Remove from this phone; and, while the tickets it brought wait for it
 * to be confirmed again, that notice instead.
 */
@Composable
fun EmailTicketsSection(state: TicketsState, actions: MyTickets?, onFind: (String?) -> Unit) {
    val scope = rememberCoroutineScope()
    var confirmRemove by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val link = state.emailLink
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when {
            state.emailLapsed -> Column(
                Modifier
                    .padding(horizontal = gutter())
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(LocalRadii.current.large))
                    .background(scheme.surfaceContainerLow)
                    .testTag("tickets.email.lapsed")
                    .padding(LocalSpacing.current.card),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(Modifier.semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.Top) {
                    Icon(Icons.Rounded.MarkEmailUnread, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(22.dp))
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(stringResource(R.string.app_tickets_email_lapsed), style = MaterialTheme.typography.titleSmall, color = scheme.onSurface)
                        link?.email?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant) }
                    }
                }
                FilledTonalButton(onClick = { onFind(link?.email) }, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tickets.email.open")) {
                    Text(stringResource(R.string.app_tickets_email_confirm))
                }
            }
            link != null -> EmailCard(
                header = stringResource(R.string.app_tickets_email_header),
                footer = stringResource(R.string.app_tickets_email_linked_hint),
                rows = listOf(
                    { GroupRow(link.email, Modifier.semantics(mergeDescendants = true) {}.testTag("tickets.email.linked"), icon = Icons.Rounded.Email) },
                    {
                        GroupRow(
                            stringResource(R.string.app_tickets_email_change),
                            Modifier.testTag("tickets.email.change").clickable(enabled = !working, role = Role.Button) { onFind(null) },
                            icon = Icons.Rounded.SwapHoriz,
                        )
                    },
                    {
                        GroupRow(
                            stringResource(R.string.app_tickets_email_remove),
                            Modifier.testTag("tickets.email.remove").clickable(enabled = !working, role = Role.Button) { confirmRemove = true },
                            icon = Icons.Rounded.RemoveCircleOutline,
                            titleColor = scheme.error,
                        )
                    },
                ),
            )
            state.offersEmail -> EmailCard(
                rows = listOf({
                    GroupRow(
                        stringResource(R.string.app_tickets_email_open),
                        Modifier.testTag("tickets.email.open").clickable(role = Role.Button) { onFind(null) },
                        icon = Icons.Rounded.Email,
                    ) { RowChevron() }
                }),
            )
        }
        if (failed) Text(stringResource(R.string.app_tickets_email_remove_failed), style = MaterialTheme.typography.bodyMedium, color = scheme.error, modifier = Modifier.padding(horizontal = gutter() + 16.dp))
    }
    if (confirmRemove && link != null) {
        AlertDialog(
            onDismissRequest = { confirmRemove = false },
            modifier = Modifier.elementIds(),
            title = { Text(stringResource(R.string.app_tickets_email_remove_title)) },
            text = { Text(stringResource(R.string.app_tickets_email_remove_body)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmRemove = false
                        working = true
                        failed = false
                        scope.launch {
                            failed = runCatching { actions?.removeEmail() ?: throw EmailException(EmailFailure.Offline) }.isFailure
                            working = false
                        }
                    },
                    modifier = Modifier.testTag("tickets.email.remove.confirm"),
                ) { Text(stringResource(R.string.app_tickets_email_remove_confirm), color = scheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmRemove = false }, colors = com.openodeon.app.theme.BrandDefaults.textButtonColors()) { Text(stringResource(R.string.app_tickets_remove_keep)) }
            },
        )
    }
}

/** Rows on a card as My tickets draws its tickets, a header above and a footer below. */
@Composable
private fun EmailCard(rows: List<@Composable () -> Unit>, header: String? = null, footer: String? = null) {
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        header?.let {
            Text(it.uppercase(LocalBlockEnv.current.locale), style = MaterialTheme.typography.labelMedium, color = scheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp).semantics { heading() })
        }
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(LocalRadii.current.large)).background(scheme.surfaceContainerLow)) {
            rows.forEachIndexed { i, row ->
                row()
                if (i < rows.lastIndex) HorizontalDivider(Modifier.padding(start = ICON_DIVIDER_INSET), color = scheme.outlineVariant)
            }
        }
        footer?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp)) }
    }
}

/** The empty state's lead: tickets bought elsewhere are found by email; then buying, when the event sells. */
@Composable
fun EmailTicketsLead(onFind: () -> Unit, onBuy: (() -> Unit)?) {
    val scheme = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().padding(horizontal = gutter() + 8.dp).padding(top = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(Icons.Rounded.MarkEmailUnread, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(40.dp))
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(stringResource(R.string.app_tickets_empty), style = MaterialTheme.typography.titleLarge, color = scheme.onBackground, textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() })
            Text(stringResource(R.string.app_tickets_email_lead), style = MaterialTheme.typography.bodyLarge, color = scheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        Button(onClick = onFind, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("tickets.email.open")) {
            Text(stringResource(R.string.app_tickets_email_open))
        }
        onBuy?.let {
            FilledTonalButton(onClick = it, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sale.buy")) {
                Text(stringResource(R.string.app_tickets_buy))
            }
        }
    }
}

/** A ticket an address brought: why it has no "Remove from this phone" (`ticket.byEmail`). */
@Composable
fun ByEmailNote() {
    Row(Modifier.fillMaxWidth().testTag("ticket.byEmail").semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.Top) {
        Icon(Icons.Rounded.Email, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp).padding(top = 1.dp))
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.app_tickets_email_ticketNote), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
