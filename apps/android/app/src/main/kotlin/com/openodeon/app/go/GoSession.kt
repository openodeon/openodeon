package com.openodeon.app.go

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import com.openodeon.app.AppModel
import com.openodeon.app.ClientInfo
import com.openodeon.app.Live
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.device.DeviceClient
import com.openodeon.app.device.DeviceProfile
import com.openodeon.app.device.DeviceSync
import com.openodeon.app.device.KeystoreIdentityStore
import com.openodeon.app.navigation.PendingLinks
import com.openodeon.app.sync.ApiAddress
import com.openodeon.app.sync.BundleManifest
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.LiveChannel
import com.openodeon.app.sync.MapFiles
import com.openodeon.app.sync.LocaleMatch
import com.openodeon.app.sync.OfflineStore
import com.openodeon.app.sync.SyncClient
import com.openodeon.app.sync.Syncer
import com.openodeon.app.sync.decodeSnapshot
import com.openodeon.app.tickets.MyTickets
import com.openodeon.app.tickets.SealedCheckoutCodes
import com.openodeon.app.tickets.SealedPendingClaims
import com.openodeon.app.tickets.TicketClient
import com.openodeon.core.Store
import java.io.File
import java.time.ZoneId

/**
 * One opened link: the graph AppContainer builds for an event's app, around the draft instead of
 * the bundle and the pointer. The store, the model, the feed loop, the live channel and the screens
 * are the same classes; what differs is where the snapshot comes from ([DraftSource]), the stream's
 * address and its zero delay, and what is left out: no device registration, push, reminders or
 * notification permission, and no statistics (the store is a preview); My tickets holds only the
 * test orders bought in the preview ([tickets]). [close] tears it down when another link opens or
 * the preview is closed.
 */
class GoSession private constructor(
    val link: GoLink,
    val store: OfflineStore,
    val model: AppModel,
    val media: MediaUrls,
    /**
     * The test orders bought in this preview, claimed into its store under a device identity of
     * Go's own for this server and event, registered at the first claim. It registers nothing else:
     * no favorites, no push.
     */
    val tickets: MyTickets,
    /** A buyer's link the order page handed Go ([GoLink.claim]), opened by the shell. */
    val links: PendingLinks,
    private val scope: CoroutineScope,
) {
    /** Stops sync and the stream. The store is left to the caller ([GoController] closes it). */
    fun close() {
        model.onBackground()
        scope.cancel()
    }

    companion object {
        /**
         * Opens [link]: the draft first, in memory, then the store of its server and event, the
         * draft of the content locale put into it, and the model started on it. Throws what
         * [GoError.of] classifies.
         */
        suspend fun open(
            filesDir: File,
            /** Where the device identity and the links waiting to be claimed are kept. */
            noBackupDir: File = filesDir,
            link: GoLink,
            http: OkHttpClient,
            client: ClientInfo,
            preferredLanguages: () -> List<String>,
            unmetered: () -> Boolean = { false },
            onEnded: (GoError) -> Unit,
            log: (String) -> Unit,
            /** A checkout's order was claimed by its code: brings Go back over the Custom Tab. */
            onCheckoutClaimed: () -> Unit = {},
        ): GoSession {
            val sync = SyncClient(link.base, client, http)
            val drafts = DraftClient(sync, link.token, http)
            // The event's default locale first: the token is opaque, so the snapshot is what names
            // the event, its locales and its default. Asked without a stored name, the answer is
            // never a 304.
            val first = drafts.draft(locale = null) as Draft.Fresh
            val snapshot = decodeSnapshot(first.data)
            val event = snapshot.event
            // Off the main thread. `StoreException.Unavailable` (a lock, a full disk) is GoError.Offline: the
            // error screen's retry opens it again; nothing was deleted.
            val store = withContext(Dispatchers.IO) { OfflineStore(Store.open(File(filesDir, link.storeFileName(event.id)).path)) }
            try {
                // A preview is not a visit: this store counts nothing and has nothing to send.
                store.run { markPreview() }
                // The content locale as AppModel picks it (the language picked in settings, then
                // the device's), so the model starts on a snapshot it has.
                val enabled = event.enabledLocales.ifEmpty { listOf(snapshot.locale) }
                val override = store.run { setting(AppModel.KEY_LOCALE) }?.takeIf { o -> enabled.any { it.equals(o, ignoreCase = true) } }
                val locale = LocaleMatch.pick(listOfNotNull(override) + preferredLanguages(), enabled, event.defaultLocale)
                val draft = if (locale == snapshot.locale) first else drafts.draft(locale) as Draft.Fresh
                store.run { putSnapshot(locale, draft.name, draft.data) }
                log("go: draft ${draft.name.take(12)} of ${event.id} from ${link.host} for $locale")

                val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
                // The draft's maps draw like the app's: styles and files kept beside this store.
                lateinit var modelRef: AppModel
                val mapFiles = MapFiles(
                    dir = File(filesDir, "maps/" + link.storeFileName(event.id).removeSuffix(".sqlite")),
                    store = store,
                    http = http,
                    api = ApiAddress(link.base),
                    client = client,
                    scope = scope,
                    wanted = { Feeds.drawsMaps(modelRef.state.value.snapshot) },
                    unmetered = unmetered,
                    log = log,
                )
                val model = AppModel(
                    bundle = null,
                    store = store,
                    syncer = Syncer(sync, store, DraftSource(drafts, onEnded), log),
                    client = client,
                    scope = scope,
                    preferredLanguages = preferredLanguages,
                    log = log,
                    manifest = BundleManifest(apiUrl = link.base.toString(), event = event.id, defaultLocale = event.defaultLocale, locales = enabled),
                    liveWithoutEdition = true,
                    mapFiles = mapFiles,
                ).also { modelRef = it }
                // A preview's policy: events act at once, and a refused stream asks for the draft
                // again, whose own answer says whether the link expired (DraftSource).
                val channel = LiveChannel(
                    client = sync,
                    http = http,
                    scope = scope,
                    onSync = model::onLiveSync,
                    onStop = model::onLiveStop,
                    behind = { model.isBehind },
                    log = log,
                    url = { drafts.liveUrl() },
                    preview = true,
                )
                model.live = object : Live {
                    // The stream is the link's, whatever the edition: one key, so a new edition
                    // does not reopen it.
                    override fun start(edition: String) = channel.start(STREAM)
                    override fun stop() = channel.stop()
                    override fun retryNow() = channel.retryNow()
                }
                val api = ApiAddress(link.base)
                val name = link.storeFileName(event.id).removeSuffix(".sqlite")
                val devices = DeviceSync(
                    api = DeviceClient(api, client, http),
                    eventId = { event.id },
                    store = store,
                    identities = KeystoreIdentityStore(File(noBackupDir, "device-$name.bin")),
                    profile = {
                        DeviceProfile(
                            appVersion = client.version,
                            build = client.build,
                            locale = model.state.value.locale,
                            timeZone = ZoneId.systemDefault().id,
                            pushToken = null,
                            notificationsEnabled = false,
                        )
                    },
                    scope = scope,
                    log = log,
                    favorites = false,
                )
                val tickets = MyTickets(
                    api = TicketClient(api, client, http),
                    store = store,
                    pending = SealedPendingClaims(File(noBackupDir, "claims-$name.bin")),
                    identity = { devices.identityForTickets() },
                    forget = { devices.forget(it) },
                    paused = { false },
                    locale = { model.state.value.locale },
                    eventId = { event.id },
                    scope = scope,
                    log = log,
                    codes = SealedCheckoutCodes(File(noBackupDir, "checkouts-$name.bin")),
                )
                tickets.onCheckoutClaimed = onCheckoutClaimed
                model.afterStart = { tickets.start() }
                check(model.start()) { "the preview's store could not be read" }
                return GoSession(link, store, model, MediaUrls(link.base), tickets, PendingLinks(), scope)
            } catch (e: Throwable) {
                store.store.close()
                throw e
            }
        }

        private const val STREAM = "draft"
    }
}
