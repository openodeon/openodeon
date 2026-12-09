package com.openodeon.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.HighlightOff
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.gutter
import com.openodeon.app.blocks.rememberRead
import com.openodeon.app.content.decodeEach
import com.openodeon.app.theme.LocalBrand
import com.openodeon.app.theme.LocalMotion
import com.openodeon.app.theme.LocalRadii
import com.openodeon.app.tickets.LocalTicketActions
import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.tickets.SaleOption
import com.openodeon.app.tickets.SessionPrice
import com.openodeon.app.tickets.TicketRules
import com.openodeon.app.tickets.sellsInTestMode
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.TicketTypeItem
import java.time.LocalDate

// Choosing tickets in the app (CONTRACT.md, In the apps): the `sale` block's cards and a session's
// sheet. A tap on a card chooses one of it, a − and + then change how many, and a tap on a chosen
// card leaves it out again; a bar at the bottom says how many tickets and what they cost, Clear
// drops the whole choice (with Undo for a few seconds), and Continue opens the checkout with the
// choice in its address, which holds it on arrival. Choosing works offline; Continue needs a
// connection.

/** A price in minor units of the snapshot's currency, "Free" for 0. */
@Composable
private fun money(minor: Long): String {
    val env = LocalBlockEnv.current
    val formats = remember(env) { Formats.of(env) }
    val currency = env.event?.ticketsCurrency
    return if (minor == 0L) stringResource(R.string.app_tickets_free) else formats.price(TicketRules.amount(minor, currency), currency)
}

/** Why a type cannot be chosen now, or "few left"; null for nothing to say. */
@Composable
private fun stateText(option: SaleOption): String? {
    val env = LocalBlockEnv.current
    val formats = remember(env) { Formats.of(env) }
    return when (val c = option.closed) {
        SaleOption.Closed.SoldOut -> stringResource(R.string.app_tickets_soldOut)
        SaleOption.Closed.InCheckout -> stringResource(R.string.app_tickets_inCheckout)
        SaleOption.Closed.Ended -> stringResource(R.string.app_sale_ended)
        is SaleOption.Closed.Opens -> c.at?.let { stringResource(R.string.app_session_onSale, formats.ticketWhen(it, null, env.now(), short = true)) } ?: stringResource(R.string.app_tickets_comingSoon)
        SaleOption.Closed.Unavailable -> null
        null -> if (option.fewLeft) stringResource(R.string.app_session_fewLeft) else null
    }
}

/**
 * A type to choose: its name, days, description and price, its state, and once chosen a − and +
 * with the quantity. A tap on the card chooses one, a tap on a chosen card leaves it out. A type
 * that cannot be chosen now says why and takes no tap.
 *
 * Tags: `sale.type.<id>` (the card, which chooses one or leaves the type out; TalkBack offers "one
 * more" and "one fewer" as actions), `sale.type.<id>.minus`, `.plus` and `.count`.
 */
@Composable
fun SaleTypeCard(option: SaleOption, quantity: Int, onQuantity: (Int) -> Unit, modifier: Modifier = Modifier) {
    val env = LocalBlockEnv.current
    val formats = remember(env) { Formats.of(env) }
    val scheme = MaterialTheme.colorScheme
    val brand = LocalBrand.current
    val haptics = LocalHapticFeedback.current
    val motion = LocalMotion.current
    val chosen = quantity > 0
    val open = option.closed == null
    val shape = RoundedCornerShape(LocalRadii.current.large)
    val step = { by: Int ->
        val next = TicketRules.step(quantity, by, option.min, option.max)
        if (next != quantity) {
            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
            onQuantity(next)
        }
    }
    val border by animateColorAsState(if (chosen) brand.primaryIcon else scheme.outlineVariant, tween(motion.ms(200)), label = "border")
    val price = money(option.price)
    val state = stateText(option)
    val days = option.days.mapNotNull { runCatching { LocalDate.parse(it) }.getOrNull() }.takeIf { it.isNotEmpty() }?.let { days -> formats.list(days.map { formats.ticketShortDay(it, env.now()) }) }
    val count = pluralStringResource(R.plurals.app_sale_count, quantity, quantity)
    val more = stringResource(R.string.app_sale_more, option.name)
    val less = stringResource(R.string.app_sale_less, option.name)
    val spoken = listOfNotNull(option.name, price, days, state).joinToString(", ")
    // Chosen, the card's stepper comes into view, with room under it for the bar that shows with it.
    val requester = remember { BringIntoViewRequester() }
    var cardSize by remember { mutableStateOf(IntSize.Zero) }
    val room = with(LocalDensity.current) { 160.dp.toPx() }
    LaunchedEffect(chosen) {
        if (chosen) {
            kotlinx.coroutines.delay(motion.ms(260).toLong())
            requester.bringIntoView(Rect(0f, 0f, cardSize.width.toFloat(), cardSize.height + room))
        }
    }
    Column(
        modifier
            .bringIntoViewRequester(requester)
            .onSizeChanged { cardSize = it }
            .fillMaxWidth()
            .clip(shape)
            .background(if (chosen) scheme.primaryContainer.copy(alpha = 0.35f).compositeOver(scheme.surfaceContainerLow) else scheme.surfaceContainerLow)
            .border(BorderStroke(if (chosen) 2.dp else 1.dp, border), shape),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(enabled = open, role = Role.Button) {
                    if (chosen) {
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onQuantity(0)
                    } else {
                        step(1)
                    }
                }
                .testTag("sale.type.${option.id}")
                .semantics(mergeDescendants = true) {
                    contentDescription = spoken
                    selected = chosen
                    if (chosen) stateDescription = count
                    if (open) customActions = listOf(
                        CustomAccessibilityAction(more) { step(1); true },
                        CustomAccessibilityAction(less) { step(-1); true },
                    )
                }
                .padding(16.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Mark(option, chosen)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.Top) {
                    Text(option.name, style = MaterialTheme.typography.titleMedium, color = if (open) scheme.onSurface else scheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        price,
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                        color = if (option.closed == SaleOption.Closed.SoldOut) scheme.onSurfaceVariant else scheme.onSurface,
                        textDecoration = if (option.closed == SaleOption.Closed.SoldOut) TextDecoration.LineThrough else null,
                    )
                }
                days?.let { Text(it, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = brand.primaryText) }
                option.description?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant) }
                state?.let {
                    if (option.closed == SaleOption.Closed.InCheckout) {
                        Text(it, style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = scheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
                    } else {
                        // A pill that wraps: a date at a large font size stays whole.
                        Text(
                            it,
                            style = MaterialTheme.typography.labelMedium,
                            color = scheme.onSecondaryContainer,
                            modifier = Modifier.padding(top = 4.dp).clip(LocalRadii.current.pill).background(scheme.secondaryContainer).padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }
            }
        }
        AnimatedVisibility(chosen, enter = expandVertically(tween(motion.ms(220))) + fadeIn(tween(motion.ms(220))), exit = shrinkVertically(tween(motion.ms(180))) + fadeOut(tween(motion.ms(120)))) {
            Column {
                HorizontalDivider(color = scheme.outlineVariant)
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(money(option.price * quantity.coerceAtLeast(1)), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold), color = scheme.onSurface)
                        val limit = when {
                            quantity >= option.max -> stringResource(R.string.app_sale_max, option.max)
                            option.min > 1 -> stringResource(R.string.app_sale_min, option.min)
                            else -> null
                        }
                        limit?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant) }
                    }
                    SaleStepper(quantity, canAdd = quantity < option.max, less = less, more = more, count = count, tag = "sale.type.${option.id}", onStep = step)
                }
            }
        }
    }
}

/** Chosen: a filled circle with a check; free to choose: an empty circle; closed: why, as an icon. */
@Composable
private fun Mark(option: SaleOption, chosen: Boolean) {
    val scheme = MaterialTheme.colorScheme
    Box(Modifier.padding(top = 1.dp).size(24.dp), contentAlignment = Alignment.Center) {
        when {
            option.closed != null -> Icon(if (option.closed == SaleOption.Closed.SoldOut) Icons.Rounded.HighlightOff else Icons.Rounded.Schedule, null, tint = scheme.onSurfaceVariant, modifier = Modifier.size(22.dp))
            chosen -> Box(Modifier.size(24.dp).clip(CircleShape).background(scheme.primary), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Check, null, tint = scheme.onPrimary, modifier = Modifier.size(16.dp))
            }
            else -> Box(Modifier.size(24.dp).border(1.5.dp, scheme.outline, CircleShape))
        }
    }
}

/** − quantity +: 48 dp targets, named for the type. */
@Composable
fun SaleStepper(quantity: Int, canAdd: Boolean, less: String, more: String, count: String, tag: String, onStep: (Int) -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedIconButton(
            onClick = { onStep(-1) },
            enabled = quantity > 0,
            border = BorderStroke(1.5.dp, if (quantity > 0) LocalBrand.current.primaryIcon else scheme.outlineVariant),
            modifier = Modifier.size(48.dp).testTag("$tag.minus").semantics { contentDescription = less },
        ) { Icon(Icons.Rounded.Remove, null) }
        Text(
            "$quantity",
            style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
            color = scheme.onSurface,
            modifier = Modifier.widthIn(min = 36.dp).padding(horizontal = 4.dp).testTag("$tag.count")
                .clearAndSetSemantics { contentDescription = count; liveRegion = LiveRegionMode.Polite },
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        FilledIconButton(
            onClick = { onStep(1) },
            enabled = canAdd,
            modifier = Modifier.size(48.dp).testTag("$tag.plus").semantics { contentDescription = more },
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = scheme.primary, contentColor = scheme.onPrimary),
        ) { Icon(Icons.Rounded.Add, null) }
    }
}

/**
 * The bar under a choice: how many tickets and what they cost, Clear, and Continue. Offline it
 * says the checkout needs a connection, and Continue waits for one.
 *
 * Tags: `sale.bar`, `sale.total`, `sale.clear`, `sale.buy`.
 */
@Composable
fun SaleBar(count: Int, amount: Long, offline: Boolean, modifier: Modifier = Modifier, onClear: () -> Unit, onContinue: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val tickets = pluralStringResource(R.plurals.app_sale_count, count, count)
    val total = money(amount)
    val spoken = "$tickets, " + stringResource(R.string.app_sale_total, total)
    Surface(modifier.fillMaxWidth().testTag("sale.bar"), color = scheme.surfaceContainer, tonalElevation = 3.dp, shadowElevation = 8.dp) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FlowRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(16.dp, Alignment.End),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f).widthIn(min = 120.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            tickets,
                            style = MaterialTheme.typography.bodyMedium,
                            color = scheme.onSurfaceVariant,
                            modifier = Modifier.testTag("sale.total").clearAndSetSemantics { contentDescription = spoken; liveRegion = LiveRegionMode.Polite },
                        )
                        Text(" · ", style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant, modifier = Modifier.clearAndSetSemantics {})
                        // A 48 dp target around the word, without growing the bar.
                        Box(
                            Modifier
                                .touchMargin(14.dp)
                                .clickable(role = Role.Button, onClick = onClear)
                                .testTag("sale.clear")
                                .padding(horizontal = 4.dp, vertical = 14.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(stringResource(R.string.app_sale_clear), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = LocalBrand.current.primaryText)
                        }
                    }
                    Text(total, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold), color = scheme.onSurface, modifier = Modifier.clearAndSetSemantics {})
                }
                Button(
                    onClick = onContinue,
                    enabled = !offline,
                    shape = LocalRadii.current.pill,
                    modifier = Modifier.heightIn(min = 52.dp).sizeIn(minWidth = 148.dp).testTag("sale.buy"),
                ) { Text(stringResource(R.string.app_sale_continue), style = MaterialTheme.typography.titleMedium) }
            }
            Text(
                stringResource(if (offline) R.string.app_sale_offline else R.string.app_sale_code),
                style = MaterialTheme.typography.bodySmall,
                color = scheme.onSurfaceVariant,
            )
            if (LocalBlockEnv.current.event?.sellsInTestMode == true) TestModeNote()
        }
    }
}

/** What the bar becomes for a few seconds after Clear: "Selection cleared" and Undo (`sale.undo`). */
@Composable
fun SaleUndoBar(modifier: Modifier = Modifier, onUndo: () -> Unit) {
    val scheme = MaterialTheme.colorScheme
    Surface(modifier.fillMaxWidth(), color = scheme.surfaceContainer, tonalElevation = 3.dp, shadowElevation = 8.dp) {
        Row(Modifier.padding(start = 20.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(R.string.app_sale_cleared),
                style = MaterialTheme.typography.bodyMedium,
                color = scheme.onSurfaceVariant,
                modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
            )
            TextButton(onClick = onUndo, modifier = Modifier.heightIn(min = 48.dp).testTag("sale.undo")) {
                Text(stringResource(R.string.app_sale_undo), style = MaterialTheme.typography.titleMedium, color = LocalBrand.current.primaryText)
            }
        }
    }
}

/**
 * The bar of a choice, wherever it is made: shown while something is chosen; after Clear, the undo
 * bar for five seconds (ten with TalkBack on), then nothing. [onChoice] sets the whole choice
 * (empty for Clear, the earlier one for Undo); [onContinue] gets the lines of the choice that hold.
 */
@Composable
fun ChoiceBar(
    choice: Map<String, Int>,
    options: List<SaleOption>,
    onChoice: (Map<String, Int>) -> Unit,
    modifier: Modifier = Modifier,
    barModifier: Modifier = Modifier,
    fillWhenEmpty: Boolean = false,
    onContinue: (List<Pair<String, Int>>) -> Unit,
) {
    val (count, amount) = TicketRules.total(choice, options)
    val offline = LocalShell.current?.offline == true
    val motion = LocalMotion.current
    val haptics = LocalHapticFeedback.current
    val talkBack = androidx.compose.ui.platform.LocalAccessibilityManager.current
    // The choice Clear dropped, while Undo can bring it back.
    var cleared by remember { mutableStateOf<Map<String, Int>?>(null) }
    LaunchedEffect(count > 0) { if (count > 0) cleared = null }
    LaunchedEffect(cleared) {
        if (cleared != null) {
            kotlinx.coroutines.delay(talkBack?.calculateRecommendedTimeoutMillis(5_000, containsControls = true, containsText = true) ?: 5_000L)
            cleared = null
        }
    }
    Box(modifier) {
        // Nothing to show: the room the bar would take under it (a sheet's navigation bar), kept.
        if (fillWhenEmpty && count == 0 && cleared == null) Spacer(barModifier)
        AnimatedVisibility(
            count > 0,
            enter = slideInVertically(tween(motion.ms(260))) { it } + fadeIn(tween(motion.ms(200))),
            exit = slideOutVertically(tween(motion.ms(200))) { it } + fadeOut(tween(motion.ms(160))),
        ) {
            SaleBar(count, amount, offline, barModifier, onClear = {
                haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                cleared = choice
                onChoice(emptyMap())
            }) {
                onContinue(TicketRules.lines(choice, options).map { (o, q) -> o.id to q })
            }
        }
        AnimatedVisibility(count == 0 && cleared != null, enter = fadeIn(tween(motion.ms(200))), exit = fadeOut(tween(motion.ms(160)))) {
            SaleUndoBar(barModifier) {
                cleared?.let(onChoice)
                cleared = null
            }
        }
    }
}

/** The `sale` block's choices: its passes and day tickets now, with the states of the moment. */
@Composable
fun rememberPassOptions(): List<SaleOption>? {
    val env = LocalBlockEnv.current
    val tickets = LocalTickets.current
    val types = rememberRead("ticket-types") { it.ticketTypes().decodeEach(TicketTypeItem.serializer()) } ?: return null
    return remember(types, tickets?.availability, env) {
        TicketRules.saleOptions(types, tickets?.availability, env.now())
    }
}

/** The bar of the `sale` block's choice, under the screen that shows the block ([ScreenPage]). */
@Composable
fun PassSaleBar(modifier: Modifier = Modifier) {
    val env = LocalBlockEnv.current
    val tickets = LocalTickets.current
    val actions = LocalTicketActions.current
    val options = rememberPassOptions().orEmpty()
    val insights = com.openodeon.app.insights.LocalInsights.current
    ChoiceBar(tickets?.passChoice.orEmpty(), options, onChoice = { actions?.setPassChoice(it) }, modifier) { lines ->
        val url = env.event?.ticketsUrl ?: return@ChoiceBar
        insights?.ticketClick()
        env.onOpen(com.openodeon.app.navigation.Destination.Web(TicketRules.checkout(url, lines = lines)))
    }
}

/**
 * A session's sheet: its public types and their prices for it (the checkout's catalog), each to
 * choose as the `sale` block's are, and the same bar. A session with one type still shows it: the
 * quantity matters. When every type that can be chosen has few left (they share the session's
 * seats), it says so once, under the time and place, not on each card. The choice is kept for the
 * session while the app runs: closing the sheet keeps it, Clear drops it. When the prices cannot be
 * read (offline, the server failing), it says so, with a way to try again.
 *
 * Tags: `session.sale.sheet`, `session.sale.close`, and the `sale.*` tags of the block.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SessionSaleSheet(session: SessionUpsert, onOpen: (String) -> Unit, onDismiss: () -> Unit) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = state,
        modifier = Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 8.dp).elementIds(),
        contentWindowInsets = { WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal) },
    ) {
        SessionSaleContent(session, onOpen = { url -> scope.launch { state.hide() }.invokeOnCompletion { onDismiss(); onOpen(url) } }, onClose = {
            scope.launch { state.hide() }.invokeOnCompletion { onDismiss() }
        })
    }
}

/** What [SessionSaleSheet] holds; [prices] and [initial] as already known (golden images), else read and the session's kept choice. */
@Composable
fun SessionSaleContent(
    session: SessionUpsert,
    onOpen: (String) -> Unit,
    onClose: () -> Unit,
    prices: List<SessionPrice>? = null,
    initial: Map<String, Int> = emptyMap(),
) {
    val env = LocalBlockEnv.current
    val formats = remember(env) { Formats.of(env) }
    val tickets = LocalTickets.current
    val actions = LocalTicketActions.current
    val scheme = MaterialTheme.colorScheme
    val offline = LocalShell.current?.offline == true
    var read by remember(session.id) { mutableStateOf(prices) }
    var failed by remember(session.id) { mutableStateOf(false) }
    var attempt by remember(session.id) { mutableStateOf(0) }
    val choice = remember(session.id) {
        mutableStateMapOf<String, Int>().apply { putAll(initial.ifEmpty { tickets?.sessionChoices?.get(session.id).orEmpty() }) }
    }
    // Kept for the session while the app runs: closing the sheet keeps it.
    LaunchedEffect(session.id) {
        androidx.compose.runtime.snapshotFlow { choice.toMap() }.collect { actions?.chooseSession(session.id, it) }
    }
    val types = rememberRead("ticket-types") { it.ticketTypes().decodeEach(TicketTypeItem.serializer()) }
    LaunchedEffect(session.id, attempt) {
        failed = false
        actions?.refreshAvailability()
        val got = actions?.sessionPrices(session.id, env.event?.ticketsUrl)
        if (got != null) {
            read = got
        } else if (read == null) {
            failed = true
        }
    }
    val options = remember(read, types, tickets?.availability, env) {
        val p = read ?: return@remember null
        TicketRules.sessionOptions(session.id, p, types.orEmpty(), tickets?.availability, env.now())
    }
    val open = options.orEmpty().filter { it.closed == null }
    // Few left of every type: the session's seats, said once.
    val fewLeft = options.orEmpty().size > 1 && open.isNotEmpty() && open.all { it.fewLeft }
    Column(Modifier.testTag("session.sale.sheet")) {
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(session.title, style = MaterialTheme.typography.headlineSmall, color = scheme.onSurface, modifier = Modifier.semantics { heading() })
                    val start = session.startsAt?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() }
                    val place = session.placeId?.let { env.lookups.places[it]?.name }
                    listOfNotNull(start?.let { formats.ticketWhen(it, null, env.now(), short = true) }, place).takeIf { it.isNotEmpty() }?.let {
                        Text(it.joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
                    }
                    if (fewLeft) {
                        Text(
                            stringResource(R.string.app_session_fewLeft),
                            style = MaterialTheme.typography.labelMedium,
                            color = scheme.onSecondaryContainer,
                            modifier = Modifier.padding(top = 8.dp).clip(LocalRadii.current.pill).background(scheme.secondaryContainer).padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }
                IconButton(onClick = onClose, modifier = Modifier.testTag("session.sale.close")) {
                    Icon(Icons.Rounded.Close, stringResource(R.string.app_sale_close))
                }
            }
            when {
                options == null && !failed -> Box(Modifier.fillMaxWidth().padding(vertical = 32.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                failed || options.isNullOrEmpty() -> {
                    Text(stringResource(if (offline) R.string.app_sale_session_offline else R.string.app_sale_session_failed), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
                    OutlinedButton(onClick = { attempt++ }, shape = LocalRadii.current.pill) { Text(stringResource(R.string.app_retry)) }
                }
                else -> options.forEach { o ->
                    SaleTypeCard(if (fewLeft) o.copy(fewLeft = false) else o, choice[o.id] ?: 0, { q -> if (q > 0) choice[o.id] = q else choice.remove(o.id) })
                }
            }
        }
        ChoiceBar(
            choice.toMap(),
            options.orEmpty(),
            onChoice = { next -> choice.clear(); choice.putAll(next) },
            barModifier = Modifier.windowInsetsPadding(WindowInsets.navigationBars),
            fillWhenEmpty = true,
        ) { lines ->
            val url = env.event?.ticketsUrl ?: return@ChoiceBar
            onOpen(TicketRules.checkout(url, session = session.id, lines = lines))
        }
    }
}

/** Lays the element out [margin] smaller on top and bottom than it draws and takes touches: a larger target in a tight row. */
private fun Modifier.touchMargin(margin: androidx.compose.ui.unit.Dp): Modifier = layout { measurable, constraints ->
    val p = measurable.measure(constraints)
    val m = margin.roundToPx()
    layout(p.width, (p.height - 2 * m).coerceAtLeast(0)) { p.place(0, -m) }
}
