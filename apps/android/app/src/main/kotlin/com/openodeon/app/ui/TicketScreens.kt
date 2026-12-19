package com.openodeon.app.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.WindowManager
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.ConfirmationNumber
import androidx.compose.material.icons.rounded.Science
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.Pill
import com.openodeon.app.blocks.gutter
import com.openodeon.app.insights.LocalInsights
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Route
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.app.tickets.ClaimFailure
import com.openodeon.app.tickets.ClaimStatus
import com.openodeon.app.tickets.DeviceTicket
import com.openodeon.app.tickets.LocalTicketActions
import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.tickets.MyTickets
import com.openodeon.app.tickets.PassSession
import com.openodeon.app.tickets.QrCode
import com.openodeon.app.tickets.TicketCallException
import com.openodeon.app.tickets.TicketRules
import com.openodeon.app.tickets.TicketsState
import com.openodeon.app.tickets.sellsInTestMode
import com.openodeon.app.tickets.testSessions
import com.openodeon.generated.SessionAvailability
import com.openodeon.generated.SessionUpsert
import java.time.Instant

// ---------------------------------------------------------------- My tickets

/**
 * My tickets: what a link's claim did ([ClaimNote]), then the tickets this phone holds in three
 * groups ([TicketRules.group]): sessions to come by time, passes and day tickets, then what is over
 * or cancelled, dimmed, its state in words. Pull to refresh from the server; offline it says the
 * tickets are the phone's.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TicketsPage(isRoot: Boolean, bottom: PaddingValues) {
    val state = LocalTickets.current ?: TicketsState(loaded = true)
    val actions = LocalTicketActions.current
    val shell = LocalShell.current
    val env = LocalBlockEnv.current
    val scope = rememberCoroutineScope()
    val groups = remember(state.tickets, env) { TicketRules.group(state.tickets, env.now()) }
    val scheme = MaterialTheme.colorScheme
    // The dialog that finds tickets by email, with the address it starts with ("" for none).
    var findingEmail by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(actions) { actions?.readEmailOffer() }
    if (findingEmail != null && actions != null) {
        FindByEmailDialog(state, actions, findingEmail?.takeIf { it.isNotEmpty() }, onDismiss = { findingEmail = null })
    }
    StatusBarIcons(light = false)
    Scaffold(
        containerColor = scheme.background,
        contentWindowInsets = androidx.compose.foundation.layout.WindowInsets(0),
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.app_tickets_title), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("screen.title")) },
                navigationIcon = { if (!isRoot) BackButton { shell?.navigator?.pop() } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = scheme.background),
            )
        },
    ) { inner ->
        PullToRefreshBox(
            isRefreshing = state.refreshing,
            onRefresh = { scope.launch { actions?.refresh(force = true) } },
            modifier = Modifier.fillMaxSize().padding(top = inner.calculateTopPadding()),
        ) {
            val notificationsOff = LocalNotificationsOff.current != null
            LazyColumn(
                Modifier.fillMaxSize().testTag("tickets.list"),
                contentPadding = PaddingValues(top = 4.dp, bottom = bottom.calculateBottomPadding() + 32.dp),
                verticalArrangement = Arrangement.spacedBy(LocalSpacing.current.item),
            ) {
                state.claim?.let { claim -> item("claim") { ClaimNote(claim, onDismiss = { actions?.dismissClaim() }) } }
                if (state.offline && state.tickets.isNotEmpty()) {
                    item("offline") {
                        Row(Modifier.padding(horizontal = gutter()), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.CloudOff, null, tint = scheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(stringResource(R.string.app_tickets_offline), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
                        }
                    }
                }
                if (state.loaded && groups.isEmpty && state.claim !is ClaimStatus.Working) {
                    item("empty") {
                        if (state.offersEmail && state.emailLink == null && !state.emailLapsed) {
                            // Bought on the web or another phone: found by email first.
                            val url = env.event?.ticketsUrl
                            EmailTicketsLead(onFind = { findingEmail = "" }, onBuy = url?.let { { env.onOpen(Destination.Web(TicketRules.checkout(it))) } })
                        } else {
                            EmptyState(Icons.Rounded.ConfirmationNumber, stringResource(R.string.app_tickets_empty), stringResource(R.string.app_tickets_empty_hint), Modifier.padding(top = 24.dp))
                        }
                    }
                }
                // No item while notifications are on: an empty one would still take the list's spacing.
                if (notificationsOff && (groups.upcoming.isNotEmpty() || groups.passes.isNotEmpty())) {
                    item("push-off") { NotificationsOffRow(stringResource(R.string.app_push_off_tickets)) }
                }
                ticketGroup("upcoming", R.string.app_tickets_upcoming, groups.upcoming, past = false)
                ticketGroup("passes", R.string.app_tickets_passes, groups.passes, past = false)
                ticketGroup("past", R.string.app_tickets_past, groups.past, past = true)
                if (state.loaded && (state.emailLink != null || state.emailLapsed || (!groups.isEmpty && state.offersEmail))) {
                    item("email") { Box(Modifier.padding(top = 12.dp)) { EmailTicketsSection(state, actions) { findingEmail = it ?: "" } } }
                }
            }
        }
    }
}

private fun LazyListScope.ticketGroup(key: String, title: Int, tickets: List<DeviceTicket>, past: Boolean) {
    if (tickets.isEmpty()) return
    item("$key-title") { Box(Modifier.padding(horizontal = gutter())) { SectionTitle(stringResource(title)) } }
    tickets.forEach { t -> item("$key-${t.id}") { TicketRow(t, past, Modifier.padding(horizontal = gutter())) } }
}

/** One ticket in a list: the session (or the type), when and where, the holder; tapped, its screen. */
@Composable
fun TicketRow(ticket: DeviceTicket, past: Boolean, modifier: Modifier = Modifier, id: String = "ticket.${ticket.id}") {
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    val formats = remember(env) { Formats.of(env) }
    val scheme = MaterialTheme.colorScheme
    val title = ticket.session?.title?.takeIf { it.isNotBlank() } ?: ticket.name
    val lines = listOfNotNull(
        ticket.name.takeIf { it.isNotBlank() && it != title },
        whenOf(ticket, formats, env.now(), short = true),
        ticket.session?.placeName,
        ticket.holderName?.takeIf { it.isNotBlank() },
    )
    val stateText = pastState(ticket, LocalBlockEnv.current.now())
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(LocalRadii.current.large))
            .background(scheme.surfaceContainerLow)
            .testTag(id)
            .clickable(role = Role.Button) { shell?.navigator?.push(Route.Ticket(ticket.id)) }
            .padding(LocalSpacing.current.card)
            .alpha(if (past) 0.6f else 1f),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (ticket.valid) Icons.Rounded.ConfirmationNumber else Icons.Rounded.Block, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(24.dp))
        Column(Modifier.padding(start = 14.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = scheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
            lines.forEach { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            ticket.pass?.let { Text(passUses(it), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant) }
            if (stateText != null || ticket.test) {
                Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    stateText?.let { Pill(it, container = if (ticket.valid) scheme.surfaceContainerHigh else scheme.errorContainer, content = if (ticket.valid) scheme.onSurface else scheme.onErrorContainer) }
                    if (ticket.test) Pill(stringResource(R.string.app_tickets_test), Modifier.testTag("tickets.test"), container = scheme.tertiaryContainer, content = scheme.onTertiaryContainer)
                }
            }
        }
        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = scheme.onSurfaceVariant)
    }
}

/** A session's day and times in the event's zone ([Formats.ticketWhen]); null without a start. */
private fun whenOf(ticket: DeviceTicket, formats: Formats, now: Instant, short: Boolean): String? {
    val start = formats.parse(ticket.session?.startsAt) ?: return null
    return formats.ticketWhen(start, formats.parse(ticket.session?.endsAt), now, short)
}

/** What a ticket under "past and cancelled" is, in words; null for one that stands. */
@Composable
private fun pastState(ticket: DeviceTicket, now: Instant): String? = when {
    ticket.state == DeviceTicket.CANCELLED -> stringResource(R.string.app_tickets_state_cancelled)
    ticket.state == DeviceTicket.BLOCKED -> stringResource(R.string.app_tickets_state_blocked)
    ticket.session?.cancelled == true -> stringResource(R.string.app_tickets_state_sessionCancelled)
    TicketRules.isPast(ticket, now) -> stringResource(R.string.app_tickets_state_over)
    else -> null
}

@Composable
private fun passUses(uses: com.openodeon.app.tickets.PassUses): String {
    val left = uses.usesLeft
    return if (left != null) pluralStringResource(R.plurals.app_tickets_pass_left, left, left) else pluralStringResource(R.plurals.app_tickets_pass_booked, uses.uses, uses.uses)
}

/** What the claim of a link did, at the top of My tickets until dismissed (`tickets.claimed`). */
@Composable
fun ClaimNote(claim: ClaimStatus, onDismiss: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val (text, error) = when (claim) {
        ClaimStatus.Working -> stringResource(R.string.app_tickets_claim_working) to false
        is ClaimStatus.Done -> (if (claim.ids.isEmpty()) stringResource(R.string.app_tickets_claim_unpaid) else pluralStringResource(R.plurals.app_tickets_claim_done, claim.ids.size, claim.ids.size)) to false
        is ClaimStatus.Waiting -> stringResource(if (claim.offline) R.string.app_tickets_claim_waiting else R.string.app_tickets_claim_unavailable) to false
        is ClaimStatus.EmailFound -> (if (claim.count == 0) stringResource(R.string.app_tickets_email_none) else pluralStringResource(R.plurals.app_tickets_email_found, claim.count, claim.count)) to false
        is ClaimStatus.Failed -> stringResource(
            when (claim.reason) {
                ClaimFailure.NotFound -> R.string.app_tickets_claim_notFound
                ClaimFailure.Anonymized -> R.string.app_tickets_claim_anonymized
                ClaimFailure.Invalid -> R.string.app_tickets_claim_invalid
                ClaimFailure.Paused -> R.string.app_tickets_claim_paused
                ClaimFailure.Unavailable -> R.string.app_tickets_book_failed
            },
        ) to true
    }
    Row(
        Modifier
            .padding(horizontal = gutter())
            .fillMaxWidth()
            .clip(RoundedCornerShape(LocalRadii.current.large))
            .background(if (error) scheme.errorContainer else scheme.primaryContainer)
            .testTag("tickets.claimed")
            .semantics { liveRegion = LiveRegionMode.Polite }
            .padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (claim == ClaimStatus.Working) {
            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = scheme.onPrimaryContainer)
            Spacer(Modifier.width(12.dp))
        }
        Text(text, style = MaterialTheme.typography.bodyMedium, color = if (error) scheme.onErrorContainer else scheme.onPrimaryContainer, modifier = Modifier.weight(1f).padding(vertical = 8.dp))
        if (claim != ClaimStatus.Working) {
            TextButton(onClick = onDismiss, modifier = Modifier.testTag("tickets.claimed.dismiss")) {
                Text(stringResource(R.string.app_tickets_claim_dismiss), color = if (error) scheme.onErrorContainer else scheme.onPrimaryContainer)
            }
        }
    }
}

// ---------------------------------------------------------------- a ticket

/**
 * One ticket: its QR code on an opaque white card with its quiet zone, at full brightness while it
 * shows (put back on leaving), or why it has none; the type, the session's title, time and place,
 * the holder, the order's code; a pass's uses and bookings, a booking's pass. Share sends its
 * page on the website; "Remove from this phone" asks first. All of it from the phone, offline.
 */
@Composable
fun TicketDetail(id: String, bottom: PaddingValues) {
    val state = LocalTickets.current ?: TicketsState(loaded = true)
    val ticket = state.tickets.firstOrNull { it.id == id }
    if (ticket == null) {
        if (state.loaded) NotFound(bottom)
        return
    }
    val env = LocalBlockEnv.current
    val shell = LocalShell.current
    val actions = LocalTicketActions.current
    val formats = remember(env) { Formats.of(env) }
    val scheme = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    var confirmRemove by remember { mutableStateOf(false) }
    var removeFailed by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    val title = ticket.session?.title?.takeIf { it.isNotBlank() } ?: ticket.name
    val pass = ticket.bookedWith?.let { p -> state.tickets.firstOrNull { it.id == p } }
    val bookings = TicketRules.bookingsOf(ticket.id, state.tickets)
    DetailScaffold(title, bottom) {
        item("qr") {
            Column(Modifier.padding(horizontal = gutter()).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                val secret = ticket.secret?.takeIf { ticket.valid }
                if (secret != null) {
                    FullBrightness()
                    TicketQr(secret, Modifier.widthIn(max = 360.dp).fillMaxWidth())
                } else {
                    NoQr(ticket)
                }
            }
        }
        item("about") {
            Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, style = MaterialTheme.typography.headlineSmall, color = scheme.onBackground, modifier = Modifier.semantics { heading() })
                if (ticket.name.isNotBlank() && ticket.name != title) Text(ticket.name, style = MaterialTheme.typography.titleMedium, color = scheme.onSurfaceVariant)
                if (ticket.test) Pill(stringResource(R.string.app_tickets_test), Modifier.padding(top = 4.dp).testTag("tickets.test"), container = scheme.tertiaryContainer, content = scheme.onTertiaryContainer)
                Spacer(Modifier.size(8.dp))
                whenOf(ticket, formats, env.now(), short = false)?.let { Fact(Icons.Rounded.Schedule, it) }
                ticket.session?.placeName?.takeIf { it.isNotBlank() }?.let { Fact(Icons.Rounded.Place, it) }
                ticket.holderName?.takeIf { it.isNotBlank() }?.let { Labelled(stringResource(R.string.app_tickets_holder), it) }
                ticket.orderCode?.let { Labelled(stringResource(R.string.app_tickets_order), it) }
                ticket.pass?.let { Fact(Icons.Rounded.ConfirmationNumber, passUses(it)) }
                pass?.let { p -> Text(stringResource(R.string.app_tickets_bookedWith, p.name), style = MaterialTheme.typography.bodyMedium, color = LocalBrand.current.primaryText, modifier = Modifier.clickable(role = Role.Button) { shell?.navigator?.push(Route.Ticket(p.id)) }.padding(vertical = 6.dp)) }
            }
        }
        if (bookings.isNotEmpty()) {
            item("bookings-title") { Box(Modifier.padding(horizontal = gutter())) { SectionTitle(stringResource(R.string.app_tickets_pass_bookings)) } }
            bookings.forEach { b -> item("booking-${b.id}") { TicketRow(b, TicketRules.isPast(b, env.now()), Modifier.padding(horizontal = gutter())) } }
        }
        item("actions") {
            Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                ticket.shareUrl?.let { url ->
                    OutlinedButton(onClick = { shell?.share(url, null) }, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("ticket.share")) {
                        Icon(Icons.Rounded.Share, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_tickets_share))
                    }
                    // The holder's name is changed on the ticket's page, which the manage link opens.
                    if (ticket.personalized && ticket.manages && ticket.valid) {
                        OutlinedButton(onClick = { shell?.open?.invoke(Destination.Web(url)) }, shape = LocalRadii.current.pill, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("ticket.editName")) {
                            Icon(Icons.Rounded.Edit, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(stringResource(R.string.app_tickets_editName))
                        }
                    }
                }
                // A booking goes with its pass, not on its own; a ticket an address brought goes
                // with the address (`409 order_from_email`).
                if (ticket.byEmail && ticket.bookedWith == null) ByEmailNote()
                if (ticket.bookedWith == null && !ticket.byEmail) {
                    TextButton(onClick = { confirmRemove = true }, enabled = !removing, modifier = Modifier.fillMaxWidth().testTag("ticket.remove")) {
                        Icon(Icons.Rounded.DeleteOutline, null, Modifier.size(18.dp), tint = scheme.error)
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.app_tickets_remove), color = scheme.error)
                    }
                }
                if (removeFailed) Text(stringResource(R.string.app_tickets_remove_failed), style = MaterialTheme.typography.bodyMedium, color = scheme.error)
            }
        }
    }
    if (confirmRemove) {
        AlertDialog(
            onDismissRequest = { confirmRemove = false },
            modifier = Modifier.elementIds(),
            title = { Text(stringResource(R.string.app_tickets_remove_title)) },
            text = { Text(stringResource(R.string.app_tickets_remove_body)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmRemove = false
                        removing = true
                        scope.launch {
                            val ok = runCatching { actions?.remove(ticket.id) ?: throw TicketCallException(null, true) }.isSuccess
                            removing = false
                            removeFailed = !ok
                            if (ok) shell?.navigator?.pop()
                        }
                    },
                    modifier = Modifier.testTag("ticket.remove.confirm"),
                ) { Text(stringResource(R.string.app_tickets_remove_confirm), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmRemove = false }, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("ticket.remove.keep")) { Text(stringResource(R.string.app_tickets_remove_keep)) }
            },
        )
    }
}

@Composable
private fun Fact(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 2.dp)) {
        Icon(icon, null, tint = LocalBrand.current.primaryIcon, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
private fun Labelled(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(120.dp))
        Text(value, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
    }
}

/** Why a ticket shows no QR code: cancelled, blocked, or its order not paid yet. */
@Composable
private fun NoQr(ticket: DeviceTicket) {
    val scheme = MaterialTheme.colorScheme
    val text = when (ticket.state) {
        DeviceTicket.CANCELLED -> stringResource(R.string.app_tickets_qr_cancelled)
        DeviceTicket.BLOCKED -> stringResource(R.string.app_tickets_qr_blocked)
        else -> stringResource(R.string.app_tickets_qr_unpaid)
    }
    Box(
        Modifier
            .widthIn(max = 360.dp)
            .fillMaxWidth()
            .aspectRatio(1.6f)
            .clip(RoundedCornerShape(LocalRadii.current.large))
            .background(if (ticket.valid) scheme.surfaceContainerHigh else scheme.errorContainer)
            .testTag("ticket.noqr")
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Rounded.Block, null, tint = if (ticket.valid) scheme.onSurfaceVariant else scheme.onErrorContainer, modifier = Modifier.size(32.dp))
            Spacer(Modifier.size(12.dp))
            Text(text, style = MaterialTheme.typography.bodyLarge, color = if (ticket.valid) scheme.onSurface else scheme.onErrorContainer)
        }
    }
}

/**
 * A ticket's QR code (G2): dark modules on an opaque white card, the quiet zone of 4 modules
 * inside the white, whatever the theme. Modules are whole pixels, so the code stays sharp.
 */
@Composable
fun TicketQr(secret: String, modifier: Modifier = Modifier) {
    val code = remember(secret) { QrCode.of(secret) } ?: return
    val description = stringResource(R.string.app_tickets_qr_description)
    Box(
        modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Color.White)
            .testTag("ticket.qr")
            .semantics { contentDescription = description }
            .padding(8.dp),
    ) {
        Canvas(Modifier.fillMaxWidth().aspectRatio(1f)) {
            val module = kotlin.math.floor(size.minDimension / code.size).coerceAtLeast(1f)
            val origin = (size.minDimension - module * code.size) / 2
            drawRect(Color.White)
            for (y in 0 until code.size) {
                var x = 0
                while (x < code.size) {
                    if (!code.isDark(x, y)) {
                        x++
                        continue
                    }
                    val start = x
                    while (x < code.size && code.isDark(x, y)) x++
                    drawRect(Color.Black, Offset(origin + start * module, origin + y * module), Size((x - start) * module, module))
                }
            }
        }
    }
}

/** The screen at full brightness while this is composed; the window's own setting comes back after. */
@Composable
private fun FullBrightness() {
    val activity = LocalContext.current.findActivity() ?: return
    DisposableEffect(activity) {
        val window = activity.window
        val before = window.attributes.screenBrightness
        window.attributes = window.attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL }
        onDispose { window.attributes = window.attributes.apply { screenBrightness = before } }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

// ---------------------------------------------------------------- a session's screen

/**
 * The ticket button of a session's screen (CONTRACT.md, In the apps). One that sells natively
 * opens its sheet to choose tickets ([SessionSaleSheet], whose Continue opens the checkout holding
 * them in a Custom Tab) until its `saleUntil` (`session.buy`), saying its state
 * of the moment: few left, all in checkouts, sold out; coming soon before `onSaleAt`. One that does
 * not keeps its own `tickets` link ([external]), or says sold out.
 */
@Composable
fun SessionTicketButton(session: SessionUpsert, external: String?) {
    val env = LocalBlockEnv.current
    val state = LocalTickets.current
    val actions = LocalTicketActions.current
    val insights = LocalInsights.current
    val formats = remember(env) { Formats.of(env) }
    val sale = TicketRules.sessionSale(session, env.event?.ticketsUrl, state?.availability, env.now(), env.event?.testSessions().orEmpty())
    if (sale !is TicketRules.SessionSale.External) LaunchedEffect(session.id) { actions?.refreshAvailability() }
    val scheme = MaterialTheme.colorScheme
    val modifier = Modifier.padding(horizontal = gutter()).fillMaxWidth().heightIn(min = 52.dp)
    when (sale) {
        TicketRules.SessionSale.None -> Unit
        TicketRules.SessionSale.External -> {
            if (session.cancelledAt != null || (external == null && session.availability != SessionAvailability.SoldOut)) return
            val soldOut = session.availability == SessionAvailability.SoldOut
            TicketButton(if (soldOut) stringResource(R.string.app_tickets_soldOut) else stringResource(R.string.app_tickets_buy), enabled = !soldOut, modifier.testTag("detail.tickets")) {
                insights?.ticketClick()
                external?.let { env.onOpen(Destination.Web(it)) }
            }
        }
        is TicketRules.SessionSale.ComingSoon -> {
            val text = sale.at?.let { stringResource(R.string.app_session_onSale, formats.ticketWhen(it, null, env.now(), short = true)) } ?: stringResource(R.string.app_session_comingSoon)
            TicketButton(text, enabled = false, modifier.testTag("session.buy"))
        }
        is TicketRules.SessionSale.Buy -> {
            val soldOut = sale.state == SessionAvailability.SoldOut
            val inCheckout = sale.state == SessionAvailability.InCheckout
            var choosing by rememberSaveable(session.id) { mutableStateOf(false) }
            if (choosing) {
                SessionSaleSheet(session, onOpen = { url -> env.onOpen(Destination.Web(url)) }, onDismiss = { choosing = false })
            }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                TicketButton(stringResource(if (soldOut) R.string.app_tickets_soldOut else R.string.app_tickets_buy), enabled = !soldOut && !inCheckout, modifier.testTag("session.buy")) {
                    insights?.ticketClick()
                    choosing = true
                }
                val note = when (sale.state) {
                    SessionAvailability.FewLeft -> stringResource(R.string.app_session_fewLeft)
                    SessionAvailability.InCheckout -> stringResource(R.string.app_tickets_inCheckout)
                    else -> null
                }
                note?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = gutter())) }
                if (env.event?.sellsInTestMode == true) TestModeNote(Modifier.padding(horizontal = gutter()))
            }
        }
    }
}

/**
 * Where openodeon Go sells (`ticketsTest`): the checkout is the test checkout. Nothing is charged
 * and its tickets are test tickets, which check-in scans as `test` (`tickets.test`).
 */
@Composable
fun TestModeNote(modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(LocalRadii.current.medium))
            .background(scheme.tertiaryContainer)
            .semantics(mergeDescendants = true) {}
            .testTag("tickets.test")
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.Science, null, Modifier.size(18.dp), tint = scheme.onTertiaryContainer)
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.app_tickets_testMode), style = MaterialTheme.typography.bodyMedium, color = scheme.onTertiaryContainer)
    }
}

@Composable
private fun TicketButton(text: String, enabled: Boolean, modifier: Modifier, onClick: () -> Unit = {}) {
    Button(onClick = onClick, enabled = enabled, shape = LocalRadii.current.pill, modifier = modifier) {
        Icon(Icons.Rounded.ConfirmationNumber, null, Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text(text)
    }
}

/** The tickets this phone holds for a session, each opening its screen (`session.ticket.<id>`). */
@Composable
fun SessionTickets(sessionId: String) {
    val state = LocalTickets.current ?: return
    val mine = state.tickets.filter { it.sessionKey == sessionId }
    if (mine.isEmpty()) return
    val now = LocalBlockEnv.current.now()
    Column(Modifier.padding(horizontal = gutter()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionTitle(stringResource(R.string.app_tickets_yours))
        mine.forEach { TicketRow(it, TicketRules.isPast(it, now), id = "session.ticket.${it.id}") }
    }
}

/** What a pass can do for one session, as the server answered (`PassSessions`). */
data class PassOption(val pass: DeviceTicket, val entry: PassSession)

/**
 * "Book with my pass" on a session's screen, for a holder of a pass claimed with `manage` that
 * can book it: the state of each pass for this session is asked of the server when the screen
 * opens (booking needs a connection, and says so offline). Null without such a pass. A bookable
 * pass books; with several, the person picks one (`session.book.pass.<ticketId>`). A booking
 * made shows with its cancel button (`booking.cancel.<bookingId>`).
 */
@Composable
fun rememberSessionBooking(sessionId: String): SessionBookingState? {
    val state = LocalTickets.current ?: return null
    val actions = LocalTicketActions.current ?: return null
    val passes = remember(state.tickets) { TicketRules.bookingPasses(state.tickets) }
    if (passes.isEmpty()) return null
    val scope = rememberCoroutineScope()
    val booking = remember(sessionId) { SessionBookingState(sessionId, actions, scope) }
    LaunchedEffect(sessionId, passes.map { it.id }, booking.round) { booking.load(passes) }
    return booking
}

/** What [rememberSessionBooking] knows and does. */
@androidx.compose.runtime.Stable
class SessionBookingState(private val sessionId: String, private val actions: MyTickets, private val scope: kotlinx.coroutines.CoroutineScope) {
    var options by mutableStateOf<List<PassOption>?>(null)
    var offline by mutableStateOf(false)
    var busy by mutableStateOf(false)
    var refused by mutableStateOf<String?>(null)
    var round by mutableStateOf(0)

    /** Whether there is anything to show: a pass that books this session, or no answer. */
    val shown: Boolean get() = options?.isNotEmpty() == true || offline

    suspend fun load(passes: List<DeviceTicket>) {
        var noAnswer = false
        options = passes.mapNotNull { p ->
            try {
                actions.passSessions(p.id).sessions.firstOrNull { it.session.id == sessionId }?.let { PassOption(p, it) }
            } catch (e: TicketCallException) {
                if (e.offline) noAnswer = true
                null
            }
        }
        offline = noAnswer
    }

    fun book(pass: DeviceTicket) = run { actions.book(pass.id, sessionId) }

    fun cancel(pass: DeviceTicket, bookingId: String) = run { actions.cancelBooking(pass.id, bookingId) }

    private fun run(call: suspend () -> Unit) {
        busy = true
        refused = null
        scope.launch {
            try {
                call()
            } catch (e: TicketCallException) {
                refused = if (e.offline) OFFLINE else e.code
            }
            busy = false
            round++
        }
    }
}

private const val OFFLINE = "offline"

/**
 * [SessionBooking] drawn from what the server answered: null [options] while asking. Nothing when
 * no pass books this session.
 */
@Composable
fun PassBookingView(
    options: List<PassOption>?,
    offline: Boolean,
    busy: Boolean,
    refused: String?,
    onBook: (DeviceTicket) -> Unit,
    onCancel: (DeviceTicket, String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    val env = LocalBlockEnv.current
    val formats = remember(env) { Formats.of(env) }
    var picking by remember { mutableStateOf(false) }
    if (options == null && !offline) return
    if (options != null && options.isEmpty() && !offline) return
    val booked = options.orEmpty().mapNotNull { o -> o.entry.bookingId?.takeIf { o.entry.state == "booked" }?.let { o to it } }
    val bookable = options.orEmpty().filter { it.entry.state == "bookable" }
    Column(Modifier.padding(horizontal = gutter()).testTag("session.booking"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        booked.forEach { (o, bookingId) ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.app_tickets_bookedWith, o.pass.name), style = MaterialTheme.typography.bodyLarge, color = scheme.onSurface, modifier = Modifier.weight(1f))
                TextButton(onClick = { onCancel(o.pass, bookingId) }, enabled = !busy && !offline, modifier = Modifier.testTag("booking.cancel.$bookingId")) {
                    Text(stringResource(R.string.app_tickets_book_cancel), color = scheme.error)
                }
            }
        }
        if (booked.isEmpty()) {
            Button(
                onClick = { if (bookable.size == 1) onBook(bookable.single().pass) else picking = true },
                enabled = bookable.isNotEmpty() && !busy && !offline,
                shape = LocalRadii.current.pill,
                modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("session.book"),
            ) {
                if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = scheme.onPrimary) else Icon(Icons.Rounded.ConfirmationNumber, null, Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.app_tickets_book))
            }
            // Why it cannot book: the reason of each pass that cannot, once per reason.
            if (bookable.isEmpty()) {
                options.orEmpty().map { passReason(it, formats) }.distinct().forEach { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant) }
            }
        }
        if (offline) Text(stringResource(R.string.app_tickets_book_offline), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
        refused?.let { Text(refusal(it), style = MaterialTheme.typography.bodyMedium, color = scheme.error) }
    }
    if (picking) {
        AlertDialog(
            onDismissRequest = { picking = false },
            modifier = Modifier.elementIds(),
            title = { Text(stringResource(R.string.app_tickets_book_pick)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    options.orEmpty().forEach { o ->
                        val can = o.entry.state == "bookable"
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(LocalRadii.current.medium))
                                .testTag("session.book.pass.${o.pass.id}")
                                .clickable(enabled = can, role = Role.Button) {
                                    picking = false
                                    onBook(o.pass)
                                }
                                .padding(12.dp)
                                .alpha(if (can) 1f else 0.6f),
                        ) {
                            Text(o.pass.name, style = MaterialTheme.typography.titleMedium)
                            Text(listOfNotNull(o.pass.holderName, o.pass.pass?.let { passUses(it) }, if (can) null else passReason(o, formats)).joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { picking = false }, colors = BrandDefaults.textButtonColors()) { Text(stringResource(R.string.app_tickets_claim_dismiss)) } },
        )
    }
}

/** Why a pass cannot book a session now, in words. */
@Composable
private fun passReason(o: PassOption, formats: Formats): String = when (o.entry.state) {
    "overlaps" -> o.entry.conflict.let { c ->
        val time = formats.parse(c?.startsAt)?.let { formats.ticketWhen(it, null, LocalBlockEnv.current.now(), short = true) }
        if (c?.title != null && time != null) stringResource(R.string.app_tickets_book_overlaps, c.title, time) else stringResource(R.string.app_tickets_book_overlapsOther)
    }
    "closed" -> stringResource(R.string.app_tickets_book_closed)
    "notOpen" -> formats.parse(o.entry.opensAt)?.let { stringResource(R.string.app_tickets_book_notOpen, formats.ticketWhen(it, null, LocalBlockEnv.current.now(), short = true)) } ?: stringResource(R.string.app_tickets_book_closed)
    "soldOut" -> stringResource(R.string.app_tickets_soldOut)
    "noUsesLeft" -> stringResource(R.string.app_tickets_book_noUsesLeft)
    "cancelled" -> stringResource(R.string.app_session_cancelled)
    "booked" -> stringResource(R.string.app_tickets_bookedWith, o.pass.name)
    else -> stringResource(R.string.app_tickets_book_failed)
}

/** A booking or a cancellation the server refused, by its code. */
@Composable
private fun refusal(code: String): String = when (code) {
    OFFLINE -> stringResource(R.string.app_tickets_book_offline)
    "booking_overlap" -> stringResource(R.string.app_tickets_book_overlapsOther)
    "booking_closed" -> stringResource(R.string.app_tickets_book_closed)
    "no_uses_left" -> stringResource(R.string.app_tickets_book_noUsesLeft)
    "sold_out" -> stringResource(R.string.app_tickets_soldOut)
    "session_cancelled" -> stringResource(R.string.app_session_cancelled)
    "booking_checked_in" -> stringResource(R.string.app_tickets_book_checkedIn)
    else -> stringResource(R.string.app_tickets_book_failed)
}
