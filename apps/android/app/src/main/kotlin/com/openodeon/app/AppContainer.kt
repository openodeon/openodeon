package com.openodeon.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.LocaleList
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.device.DeviceClient
import com.openodeon.app.device.DeviceServices
import com.openodeon.app.device.DeviceSync
import com.openodeon.app.device.KeystoreIdentityStore
import com.openodeon.app.insights.Insights
import com.openodeon.app.insights.StatsJob
import com.openodeon.app.navigation.InstallLink
import com.openodeon.app.navigation.InstallReferrerSource
import com.openodeon.app.navigation.PendingLinks
import com.openodeon.app.push.FcmTransport
import com.openodeon.app.push.Notifier
import com.openodeon.app.push.Push
import com.openodeon.app.reminders.AndroidAlarms
import com.openodeon.app.reminders.Reminders
import com.openodeon.app.sync.ApiAddress
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.LiveChannel
import com.openodeon.app.sync.MapFiles
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.Syncer
import com.openodeon.app.tickets.MyTickets
import com.openodeon.app.tickets.SealedCheckoutCodes
import com.openodeon.app.tickets.SealedPendingClaims
import com.openodeon.app.tickets.TicketClient
import com.openodeon.core.Store
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The app's object graph, built by hand once per process (no DI framework). Everything a screen
 * needs comes from here; tests build the pieces themselves. openodeon Go never builds it: it has no
 * bundle, and builds a smaller graph per opened link instead (go/GoSession).
 */
class AppContainer(context: Context) {
    private val app = context.applicationContext
    val client: ClientInfo = ClientInfo.current

    /** Sync and the live channel run here, independent of any screen's lifecycle. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val http: OkHttpClient = httpClient()

    val bundle = ContentBundle { path -> app.assets.open("bundle/$path") }
    private val manifest = bundle.manifest()

    /** BuildConfig.EVENT (an event id) overrides the bundle's for development. */
    val event: String = BuildConfig.EVENT.ifEmpty { manifest.event }

    /** Where an earlier move of the API address was kept, by event id. */
    private val keptAddresses = app.getSharedPreferences("api-address", Context.MODE_PRIVATE)

    /**
     * The server's address: BuildConfig.API_URL for development, else the address a
     * pointer moved the app to, else the bundle's. Every client reads it per request; a move is
     * kept for the next launch. Null in a build without a server.
     */
    val api: ApiAddress? = ApiAddress.launch(BuildConfig.API_URL, keptAddresses.getString(event, null), manifest.apiUrl)
        ?.let { start ->
            ApiAddress(
                start,
                event,
                keep = { keptAddresses.edit().putString(event, ApiAddress.text(it)).apply() },
                // A development override has nothing to fall back to.
                built = if (BuildConfig.API_URL.isEmpty()) (manifest.installApiUrl ?: manifest.apiUrl).toHttpUrlOrNull() else null,
            )
        }

    /**
     * One SQLite file per install and event, opened off the main thread by the model's
     * start ([AppModel.start]), which shows a failed state with a retry when it cannot be.
     */
    val store = OfflineStore.opening { Store.open(File(app.filesDir, "store-${event.replace(Regex("[^A-Za-z0-9_-]"), "_")}.sqlite").path) }

    val media = MediaUrls { api?.url }

    /** The theme's own font files, kept under the app's files. */
    val fontFiles = com.openodeon.app.theme.ThemeFontFiles.of(app.filesDir, http)

    private val syncClient = api?.let { SyncClient(it, client, http) }

    /** The maps' styles and offline files, beside the store they are recorded in. */
    val mapFiles = MapFiles(
        dir = File(app.filesDir, "maps/store-${event.replace(Regex("[^A-Za-z0-9_-]"), "_")}"),
        store = store,
        http = http,
        api = api,
        client = client,
        scope = scope,
        wanted = { Feeds.drawsMaps(model.state.value.snapshot) },
        unmetered = { unmetered(app) },
        log = ::log,
    )

    val model: AppModel = AppModel(
        bundle = bundle,
        store = store,
        syncer = syncClient?.let { Syncer(it, store, event, ::log) },
        client = client,
        scope = scope,
        preferredLanguages = ::deviceLanguages,
        log = ::log,
        mapFiles = mapFiles,
    ).also { model ->
        syncClient?.let { sc ->
            val channel = LiveChannel(sc, http, scope, model::onLiveSync, model::onLiveStop, { model.isBehind }, ::log)
            model.live = object : Live {
                override fun start(edition: String) = channel.start(edition)
                override fun stop() = channel.stop()
                override fun retryNow() = channel.retryNow()
            }
        }
    }

    /**
     * The event's id (a uuid) that registration, claims and the sale's calls name: the bundle
     * manifest's (or the development override's), as the store, the sync and the kept identity
     * are named by. Not the shown snapshot's: before the first sync of a build whose override
     * names another event, that is the bundled event's, and an identity registered under it
     * could claim none of this event's orders.
     */
    fun eventId(): String? = event

    val notifier = Notifier(app)

    val reminders = Reminders(store, AndroidAlarms(app), ::log)

    /** The notification tap or deep link waiting for the shell. */
    val links = PendingLinks()

    /**
     * The link a Play install was made from, read on the first launch; only in a build
     * with link hosts, which is the build that has the referrer library.
     */
    val installLink = InstallLink(
        source = if (BuildConfig.LINK_HOSTS.isNotEmpty()) InstallReferrerSource.of(app) else null,
        firstRead = InstallLink.firstRead(app),
        log = ::log,
    )

    private lateinit var servicesRef: DeviceServices

    val push = Push(
        transport = FcmTransport(),
        notifier = notifier,
        onTokenChanged = { servicesRef.devices.request() },
        log = ::log,
    )

    /** Registration, favorites upload, push, reminders and the notification permission. */
    val services: DeviceServices = DeviceServices(
        context = app,
        model = model,
        devices = DeviceSync(
            api = api?.let { DeviceClient(it, client, http) },
            eventId = ::eventId,
            store = store,
            // Named by the event's id alone: an install keeps its identity when the API moves host.
            identities = KeystoreIdentityStore(File(app.noBackupFilesDir, "device-${event.replace(Regex("[^A-Za-z0-9_-]"), "_")}.bin")),
            profile = { servicesRef.profile() },
            scope = scope,
            onFavoritesMerged = { model.reloadFavorites() },
            log = ::log,
            online = { online(app) },
        ),
        push = push,
        reminders = reminders,
        notifier = notifier,
        scope = scope,
        log = ::log,
    ).also {
        servicesRef = it
        model.afterStart = {
            it.start()
            tickets.start()
        }
    }

    /**
     * My tickets: the install's claimed tickets, the claims of buyers' links under the install's
     * identity (registered first when it has none yet), and the links and checkouts' claim codes
     * waiting for an answer, sealed beside the identity.
     */
    val tickets: MyTickets = MyTickets(
        api = api?.let { TicketClient(it, client, http) },
        store = store,
        pending = SealedPendingClaims(File(app.noBackupFilesDir, "claims-${event.replace(Regex("[^A-Za-z0-9_-]"), "_")}.bin")),
        identity = { services.devices.identityForTickets() },
        forget = { services.devices.forget(it) },
        paused = { services.state.value.device == com.openodeon.app.device.DeviceStatus.Paused },
        locale = { model.state.value.locale },
        eventId = ::eventId,
        scope = scope,
        log = ::log,
        codes = SealedCheckoutCodes(File(app.noBackupFilesDir, "checkouts-${event.replace(Regex("[^A-Za-z0-9_-]"), "_")}.bin")),
        identityId = { services.devices.registeredId() },
    ).also {
        it.onCheckoutClaimed = { MainActivity.bringToFront(app) }
        // The verified address went with the install: forgotten here too, with a code waiting.
        services.onDataDeleted = { it.forgetEmail() }
    }

    /**
     * What the app counts for the event's statistics. Sent on the foreground, and on the
     * background from [StatsJob], which outlives the app's pause.
     */
    val insights = Insights(
        store = store,
        scope = scope,
        ready = { model.start() },
        sendNow = { services.devices.sendStats() },
        sendInBackground = { StatsJob.schedule(app, ::log) },
        log = ::log,
    )

    /**
     * Retries a failed round when the default network comes back. Connections pooled on the
     * network that went away are dropped first: a request on one of them would wait for its
     * timeout before failing.
     */
    fun watchNetwork() {
        val cm = app.getSystemService(ConnectivityManager::class.java) ?: return
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                http.connectionPool.evictAll()
                model.onNetworkAvailable()
                services.onNetworkAvailable()
                tickets.onNetworkAvailable()
            }
        })
    }

    fun log(message: String) {
        Log.i(TAG, message)
    }

    companion object {
        /** Logcat tag of every app diagnostic (`adb logcat -s Odeon`). */
        const val TAG = "Odeon"

        /** The app's HTTP client; openodeon Go builds the same one (go/GoController). */
        fun httpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .callTimeout(60, TimeUnit.SECONDS)
            .build()

        /** The default network is unmetered (Wi-Fi, Ethernet): large map files may download. */
        fun unmetered(context: Context): Boolean =
            context.getSystemService(ConnectivityManager::class.java)?.let { !it.isActiveNetworkMetered && it.activeNetwork != null } ?: false

        /** The default network is up. */
        fun online(context: Context): Boolean =
            context.getSystemService(ConnectivityManager::class.java)?.activeNetwork != null

        /** The device (or per-app) languages in order of preference, as BCP 47 tags. */
        fun deviceLanguages(): List<String> {
            val list = LocaleList.getDefault()
            return (0 until list.size()).map { list[it].toLanguageTag() }
        }
    }
}
