package com.openodeon.app.ui

import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.tickets.LocalTicketActions
import android.Manifest
import android.os.Build
import android.text.format.DateFormat
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import com.openodeon.app.device.DeviceServices
import com.openodeon.app.push.NotificationAsk
import com.openodeon.app.tickets.ClaimStatus
import com.openodeon.app.forms.FormAddress
import com.openodeon.app.insights.Insights
import com.openodeon.app.insights.LocalInsights
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.navigation.PendingLinks
import com.openodeon.app.tickets.MyTickets
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.HttpUrl
import com.openodeon.app.AppModel
import com.openodeon.app.BuildConfig
import com.openodeon.app.R
import com.openodeon.app.SyncStatus
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.FavoriteSet
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.theme.RoleFontFiles
import com.openodeon.app.theme.ThemeFontFiles
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.Opener
import com.openodeon.app.navigation.Route
import com.openodeon.app.navigation.Tabs
import com.openodeon.app.sync.CoreBridge
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.update.ForceUpdateScreen
import com.openodeon.app.update.Gate
import com.openodeon.app.update.MaintenanceScreen
import com.openodeon.app.update.RecommendUpdateDialog
import com.openodeon.generated.HeroBlock
import com.openodeon.generated.Moment
import com.openodeon.generated.SnapshotEvent
import java.time.Duration
import java.time.Instant
import java.util.Locale
import com.openodeon.app.theme.BrandDefaults

/**
 * Where the edition stands, re-evaluated with the core's `moment` when it next changes (and at
 * least hourly, so a changed clock is caught).
 */
@Composable
fun rememberMoment(event: SnapshotEvent?, now: () -> Instant = Instant::now): Moment {
    val initial = remember(event) { event?.let { CoreBridge.moment(it, now()).moment } ?: Moment.Before }
    val moment by produceState(initial, event) {
        event ?: return@produceState
        while (true) {
            val at = CoreBridge.moment(event, now())
            value = at.moment
            val wait = at.nextTransition?.let { Duration.between(now(), it).toMillis() + 500 } ?: Duration.ofHours(1).toMillis()
            delay(wait.coerceIn(1_000, Duration.ofHours(1).toMillis()))
        }
    }
    return moment
}

/**
 * The root of the UI: the theme from the snapshot, the gates, then the shell. openodeon Go passes
 * no [services], no [links] and no [insights], and [gates] false: a preview shows no update or
 * maintenance screen and counts nothing. [fonts] holds the theme's own font files. [api] is the address the app talks to now, which a debug build on an emulator reaches a development server's forms at.
 */
@Composable
fun AppRoot(
    model: AppModel,
    media: MediaUrls,
    services: DeviceServices? = null,
    links: PendingLinks? = null,
    gates: Boolean = true,
    insights: Insights? = null,
    api: () -> HttpUrl? = { null },
    tickets: MyTickets? = null,
    fonts: ThemeFontFiles? = null,
) {
    val state by model.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val deviceState = services?.state?.collectAsStateWithLifecycle()?.value
    val ticketsState = tickets?.state?.collectAsStateWithLifecycle()?.value
    val activity = context as? android.app.Activity
    // Whether the system asks for a rationale before its prompt: how a refusal that ends the prompt shows.
    val rationale = {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && activity?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        scope.launch { services?.rationale(rationale()) }
    }
    // The system's prompt while it can show, else the app's notification settings in the system.
    val askPermission = {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && deviceState?.permission == NotificationAsk.Permission.CanAsk) {
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            openNotificationSettings(context)
        }
    }
    if (services != null) {
        LaunchedEffect(services, state.ready) {
            if (!state.ready) return@LaunchedEffect
            services.rationale(rationale())
            services.launched()
        }
        // A ticket reached the phone: a moment to offer notifications at.
        val claim = ticketsState?.claim
        LaunchedEffect(services, claim) {
            val brought = (claim as? ClaimStatus.Done)?.ids?.size ?: (claim as? ClaimStatus.EmailFound)?.count ?: 0
            if (brought > 0) services.offer(NotificationAsk.Moment.Ticket)
        }
    }
    // The theme's own font files: what the device holds draws from the first frame, what it lacks
    // is fetched once the media say where it is, and the theme is drawn again when it arrives.
    val themeFonts = state.snapshot?.app?.theme?.fonts
    val wantedFonts = remember(themeFonts, state.lookups.media) { ThemeFontFiles.wanted(themeFonts, state.lookups.media, media) }
    val heldFonts = fonts?.held?.collectAsStateWithLifecycle()?.value
    val fontFiles = remember(wantedFonts, heldFonts) { fonts?.files(wantedFonts) ?: RoleFontFiles.NONE }
    if (fonts != null) {
        val known = state.ready && state.snapshot != null && ThemeFontFiles.resolved(themeFonts, state.lookups.media)
        // Again after each round of sync: a file that could not be fetched is tried again.
        LaunchedEffect(wantedFonts, known, state.sync) { fonts.want(wantedFonts, prune = known) }
    }
    OpenodeonTheme(state.snapshot?.app?.theme, fontFiles = fontFiles) {
        val snapshot = state.snapshot
        val opener = remember(context) { Opener(context, 0) }
        // The Custom Tab in the app's ground and light or dark, whatever the phone's setting; the
        // checkout with its claim code (My tickets asks about it).
        val toolbar = MaterialTheme.colorScheme.background.toArgb()
        val dark = com.openodeon.app.theme.LocalIsDark.current
        val webOpener = remember(context, toolbar, dark, tickets) {
            Opener(context, toolbar, dark) { url -> tickets?.openingCheckout(url, model.state.value.snapshot?.event?.ticketsUrl) ?: url }
        }
        val ticketsUrl = snapshot?.event?.ticketsUrl
        LaunchedEffect(ticketsUrl) {
            if (ticketsUrl != null && tickets != null) com.openodeon.app.navigation.CheckoutTab.bind(context)
        }

        if (!state.ready && state.failed != null) {
            // The store could not be opened (a lock, a full disk): nothing was deleted, try again.
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                Box(contentAlignment = Alignment.Center) {
                    androidx.compose.foundation.layout.Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        EmptyState(Icons.Rounded.Warning, stringResource(R.string.app_error_generic), null, Modifier.padding(24.dp))
                        TextButton(onClick = model::retry, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("start.retry")) { Text(stringResource(R.string.app_retry)) }
                    }
                }
            }
            return@OpenodeonTheme
        }
        // The launch screen the build was made with stays up until the content shows, and one
        // with a launch image for LAUNCH_SHOWN_MS at least. Saved, so an Activity made again does
        // not show it again.
        val launch = remember(context) { BuiltLaunchScreen.of(context) }
        var launchHeld by rememberSaveable { mutableStateOf(launch?.hasImage == true) }
        if (launchHeld) {
            LaunchedEffect(Unit) {
                delay(LAUNCH_SHOWN_MS)
                launchHeld = false
            }
        }
        if (!state.ready || launchHeld) {
            if (launch != null) {
                launch.Show(fallback = MaterialTheme.colorScheme.background)
            } else {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    Box(contentAlignment = Alignment.Center) { CircularProgressIndicator(color = BrandDefaults.progress) }
                }
            }
            return@OpenodeonTheme
        }
        // The core's gate, asked again only when one of the things it reads changed.
        val gate = if (gates) {
            remember(state.build, state.snapshot, state.pointer, state.dismissedRecommendedBuild, state.suspended) { state.gate }
        } else {
            Gate.Open
        }
        when (gate) {
            Gate.ForceUpdate -> {
                ForceUpdateScreen(onUpdate = opener::storePage)
                return@OpenodeonTheme
            }
            is Gate.Maintenance -> {
                MaintenanceScreen(gate.message)
                return@OpenodeonTheme
            }
            else -> Unit
        }
        if (snapshot == null) {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                Box(contentAlignment = Alignment.Center) {
                    EmptyState(Icons.Rounded.CloudOff, stringResource(R.string.app_noContent), stringResource(R.string.app_noContentHint), Modifier.padding(24.dp))
                }
            }
            return@OpenodeonTheme
        }
        val tabs = remember(snapshot) { Tabs.of(snapshot) }
        val home = remember(snapshot, tabs) { Tabs.homeIndex(snapshot, tabs) }
        val navigator = rememberSaveable(saver = Navigator.saver({ tabs }, { home })) { Navigator(tabs, home) }
        LaunchedEffect(tabs, home) { navigator.sync(tabs, home) }
        val moment = rememberMoment(snapshot.event)
        val favorites = remember { FavoriteSet() }
        if (favorites.ids != state.favorites) favorites.ids = state.favorites
        // The pictures' thumbnails, and the screens' heroes at the window's width, come to the
        // disk ahead: lists and what a screen shows first then need no network.
        val windowWidth = LocalWindowInfo.current.containerSize.width
        LaunchedEffect(state.lookups.media, snapshot, windowWidth, model.syncs) {
            if (!model.syncs || windowWidth <= 0) return@LaunchedEffect
            val heroes = snapshot.screens.flatMap { it.blocks }.mapNotNull { (it as? HeroBlock)?.props?.imageId }
            Pictures.fetchAhead(context, media.ahead(state.lookups.media, heroes, windowWidth))
        }
        val env = BlockEnv(
            content = state.content,
            maps = state.maps,
            lookups = state.lookups,
            editions = state.editions,
            event = snapshot.event,
            screens = remember(snapshot) { snapshot.screens.associate { it.id to it.title } },
            logoDevToken = snapshot.logoDevToken,
            locale = Locale.forLanguageTag(state.locale),
            zone = state.eventZone,
            moment = moment,
            use24h = state.use24h ?: DateFormat.is24HourFormat(context),
            media = media,
            favoriteSet = favorites,
            killSwitches = state.killSwitches,
            onToggleFavorite = { id -> scope.launch { model.toggleFavorite(id) } },
            onOpen = { d ->
                if (d is Destination.Screen) navigator.openScreen(d.id) else Route.of(d)?.let(navigator::push) ?: webOpener.open(d)
            },
            formsUrl = remember(snapshot.event.formsUrl) {
                snapshot.event.formsUrl?.let { if (BuildConfig.DEBUG) FormAddress.onDevelopmentHost(it, api()) else it }
            },
            links = remember(snapshot.event.appLinkUrl) { LinkConfig.build.sharing(snapshot.event.appLinkUrl) },
        )
        val shell = ShellActions(
            navigator = navigator,
            open = env.onOpen,
            share = webOpener::share,
            addToCalendar = webOpener::addToCalendar,
            offline = state.offline,
        )
        val settings = SettingsModel(
            enabledLocales = state.enabledLocales,
            localeOverride = state.localeOverride,
            use24h = state.use24h,
            about = aboutLines(model, state),
            version = model.source?.release ?: model.client.version,
            actions = SettingsActions(
                setLocale = { tag ->
                    scope.launch { model.setLocaleOverride(tag) }
                    applyAppLocale(context, tag)
                },
                setUse24h = { scope.launch { model.setUse24h(it) } },
                openSourceCode = { webOpener.open(Destination.Web(model.source?.url ?: SOURCE_CODE_URL)) },
            ),
            device = if (services != null && deviceState != null) {
                DeviceSettings(
                    state = deviceState,
                    canAsk = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && deviceState.permission == NotificationAsk.Permission.CanAsk,
                    requestPermission = askPermission,
                    openSystemSettings = { openNotificationSettings(context) },
                    setLeadMinutes = { scope.launch { services.setLeadMinutes(it) } },
                )
            } else {
                null
            },
            measurement = state.measurement
                ?.takeIf { insights != null && !it.preview && it.setting != MEASUREMENT_OFF }
                ?.let { m -> MeasurementSettings(m.switchShown, m.switchOn) { on -> scope.launch { model.setMeasurementChoice(on) } } },
        )
        // A notification tap or deep link: opened once the content can say whether its target exists.
        val pending = links?.link?.collectAsStateWithLifecycle()?.value
        // The round asked for each custom item's link whose collection the store did not hold.
        val linkedRounds = remember { mutableMapOf<AppLink, Long>() }
        LaunchedEffect(pending, state.content, snapshot, state.sync) {
            val link = pending ?: return@LaunchedEffect
            if (link is AppLink.Claim || link is AppLink.BadClaim) {
                // A buyer's link: claimed by My tickets, which shows what it did.
                links.consume(link)
                tickets?.open(link)
                if (navigator.current != Route.Tickets) AppLinks.open(link, navigator, webOpener::open)
                return@LaunchedEffect
            }
            val resolved = withContext(Dispatchers.IO) { AppLinks.resolve(link, snapshot, state.content, state.lookups) }
            val item = (link as? AppLink.To)?.destination as? Destination.CollectionItem
            if (resolved != null) {
                AppLinks.open(resolved, navigator, webOpener::open)
                links.consume(link)
            } else if (item != null) {
                // The snapshot may not need its collection: a round reads it, then the link opens
                // or, still missing, is dropped. (A change of content meanwhile resolves it again.)
                val round = linkedRounds.getOrPut(link) { model.requestLinked(item.feed) }
                model.awaitRound(round)
                val after = withContext(Dispatchers.IO) { AppLinks.resolve(link, snapshot, model.state.value.content, model.state.value.lookups) }
                if (after != null) AppLinks.open(after, navigator, webOpener::open)
                links.consume(link)
            } else if (state.sync != SyncStatus.Never && !state.syncing) {
                // Not in the content even after a sync round: the target is gone.
                links.consume(link)
            }
        }
        // A checkout's order claimed with its code: My tickets shows it, as for a buyer's link.
        LaunchedEffect(ticketsState?.landed) {
            if (ticketsState?.landed != true) return@LaunchedEffect
            tickets.consumeLanded()
            navigator.showMyTickets()
        }
        if (insights != null && state.measurement?.mustAsk == true) {
            MeasurementQuestion { on -> scope.launch { model.setMeasurementChoice(on) } }
        } else if (services != null && deviceState?.sheet != null) {
            // Counted once a sheet: it is drawn again at each recomposition.
            LaunchedEffect(deviceState.sheet) { insights?.pushAskShown() }
            NotificationSheet(
                sheet = deviceState.sheet,
                withNews = services.push.available,
                onAllow = {
                    insights?.pushAskAllow()
                    services.sheetDone()
                    askPermission()
                },
                onLater = {
                    insights?.pushAskLater()
                    services.sheetDone()
                },
            )
        }
        val notificationsOff = remember(deviceState?.notificationsOff, deviceState?.permission) {
            deviceState?.takeIf { it.notificationsOff }?.let { NotificationsOff(blocked = it.permission == NotificationAsk.Permission.Blocked, turnOn = askPermission) }
        }
        CompositionLocalProvider(LocalNotificationsOff provides notificationsOff, LocalBlockEnv provides env, LocalShell provides shell, LocalInsights provides insights, LocalTickets provides ticketsState, LocalTicketActions provides tickets) {
            Shell(snapshot, navigator, remember(snapshot) { Tabs.moreOf(snapshot) }, settings)
        }
        if (gate == Gate.RecommendUpdate) {
            RecommendUpdateDialog(onUpdate = opener::storePage, onLater = { scope.launch { model.dismissRecommendedUpdate() } })
        }
    }
}

@Composable
private fun aboutLines(model: AppModel, state: AppModel.State): List<Pair<String, String>> = listOfNotNull(
    stringResource(R.string.app_settings_version) to "${model.client.version} (${model.client.build})",
    state.snapshot?.app?.version?.let { stringResource(R.string.app_settings_appVersion) to it.toString() },
)

/** Why the app asks for notifications, shown after a first favorite before the system dialog. */
/** The snapshot's `app.measurement` that counts nothing and says nothing about it. */
private const val MEASUREMENT_OFF = "off"

/**
 * The one question an event set to `ask` puts at first launch. Dismissing it answers no;
 * the switch in settings changes the answer later.
 */
@Composable
private fun MeasurementQuestion(onAnswer: (Boolean) -> Unit) {
    AlertDialog(
        onDismissRequest = { onAnswer(false) },
        modifier = Modifier.elementIds(),
        title = { Text(stringResource(R.string.app_measurement_ask_title)) },
        text = { Text(stringResource(R.string.app_measurement_ask_body)) },
        confirmButton = { TextButton(onClick = { onAnswer(true) }, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("measurement.ask.yes")) { Text(stringResource(R.string.app_measurement_ask_yes)) } },
        dismissButton = { TextButton(onClick = { onAnswer(false) }, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("measurement.ask.no")) { Text(stringResource(R.string.app_measurement_ask_no)) } },
    )
}

/** The app's notification settings in the system, where a denied permission is changed. */
private fun openNotificationSettings(context: android.content.Context) {
    val intent = android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName)
    runCatching { context.startActivity(intent) }
}

/**
 * The interface language follows the content language the attendee picked: per-app locales on
 * Android 13 and later, applied in place (MainActivity.onConfigurationChanged); before, MainActivity
 * applies the saved one when it is created, so the Activity is recreated.
 */
private fun applyAppLocale(context: android.content.Context, tag: String?) {
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
        val manager = context.getSystemService(android.app.LocaleManager::class.java) ?: return
        manager.applicationLocales = if (tag == null) android.os.LocaleList.getEmptyLocaleList() else android.os.LocaleList.forLanguageTags(tag)
    } else {
        com.openodeon.app.MainActivity.saveLocale(context, tag)
        (context as? android.app.Activity)?.recreate()
    }
}
