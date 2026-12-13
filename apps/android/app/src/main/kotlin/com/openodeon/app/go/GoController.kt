package com.openodeon.app.go

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import com.openodeon.app.AppContainer
import com.openodeon.app.AppModel
import com.openodeon.app.ClientInfo

/** What openodeon Go shows. */
sealed interface GoState {
    /** No link: scan or paste one. */
    data object Start : GoState

    data class Opening(val link: GoLink) : GoState

    data class Open(val session: GoSession) : GoState

    /** [link] is kept for [GoError.Offline]'s retry. */
    data class Failed(val error: GoError, val link: GoLink?) : GoState
}

/**
 * openodeon Go's process: which link is open, its [GoSession], the last link remembered
 * across launches, and the foreground and the network passed on to the open session. Built by
 * OpenodeonApplication in place of AppContainer, which Go never builds: it would read a bundle Go
 * does not have.
 */
class GoController(context: Context) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("go", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val client = ClientInfo.current

    val http: OkHttpClient = AppContainer.httpClient()

    /** The font files of the draft's theme, the one store for every link: the last opened keeps its own. */
    val fontFiles = com.openodeon.app.theme.ThemeFontFiles.of(app.filesDir, http)

    private val _state = MutableStateFlow<GoState>(GoState.Start)
    val state: StateFlow<GoState> = _state.asStateFlow()

    private val _button = MutableStateFlow(
        GoButtonState(
            hidden = prefs.getBoolean(KEY_BUTTON_HIDDEN, true),
            placement = GoButtonPlacement(
                right = prefs.getBoolean(KEY_BUTTON_RIGHT, true),
                height = prefs.getFloat(KEY_BUTTON_HEIGHT, GoButtonPlacement().height).coerceIn(0f, 1f),
            ),
        ),
    )

    /** The preview button, as the person left it on this phone. */
    val button: StateFlow<GoButtonState> = _button.asStateFlow()

    private var opening: Job? = null
    private var foreground = false

    /** The open session, if any. */
    val session: GoSession? get() = (_state.value as? GoState.Open)?.session

    /** Shows or hides the preview button; hidden, a shake opens the menu. */
    fun hideButton(hidden: Boolean) {
        _button.value = _button.value.copy(hidden = hidden)
        prefs.edit().putBoolean(KEY_BUTTON_HIDDEN, hidden).apply()
    }

    /** Where a drag left the preview button. */
    fun placeButton(placement: GoButtonPlacement) {
        _button.value = _button.value.copy(placement = placement)
        prefs.edit().putBoolean(KEY_BUTTON_RIGHT, placement.right).putFloat(KEY_BUTTON_HEIGHT, placement.height).apply()
    }

    /** Reopens the link of the last launch, if there is one. */
    fun restore() {
        GoLink.parse(prefs.getString(KEY_LINK, null))?.let(::open)
    }

    /**
     * A buyer's link the order page handed Go after a test order made in a preview
     * (`openodeon-go://order/<token>`): claimed into the preview open, else the one reopened.
     */
    private var pendingClaim: com.openodeon.app.navigation.AppLink? = null

    /** Text from the clipboard, the scanner or an intent: a link, or the invalid-link screen. */
    @Synchronized
    fun openText(text: String?) {
        GoLink.claim(text)?.let { claim ->
            val open = session
            if (open != null) open.links.offer(claim) else pendingClaim = claim
            return
        }
        val link = GoLink.parse(text)
        if (link == null) {
            log("go: not a preview link")
            opening?.cancel()
            show(GoState.Failed(GoError.Invalid, null))
        } else {
            open(link)
        }
    }

    /** Opens [link] in place of whatever is open; the same link again only asks for the draft. */
    @Synchronized
    fun open(link: GoLink) {
        session?.takeIf { it.link == link }?.let {
            it.model.requestSync()
            return
        }
        opening?.cancel()
        show(GoState.Opening(link))
        opening = scope.launch {
            try {
                var opened: GoSession? = null
                val session = GoSession.open(
                    filesDir = app.filesDir,
                    noBackupDir = app.noBackupFilesDir,
                    link = link,
                    http = http,
                    client = client,
                    preferredLanguages = AppContainer::deviceLanguages,
                    unmetered = { AppContainer.unmetered(app) },
                    onEnded = { error -> opened?.let { end(it, error) } },
                    onCheckoutClaimed = { com.openodeon.app.MainActivity.bringToFront(app) },
                    log = ::log,
                )
                opened = session
                synchronized(this@GoController) {
                    if (_state.value != GoState.Opening(link)) {
                        retire(session)
                        return@launch
                    }
                    prefs.edit().putString(KEY_LINK, link.address).apply()
                    show(GoState.Open(session))
                    pendingClaim?.let { session.links.offer(it) }
                    pendingClaim = null
                }
                if (foreground) session.model.onForeground()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val error = GoError.of(e)
                log("go: ${link.host} did not open: $e")
                synchronized(this@GoController) {
                    if (_state.value != GoState.Opening(link)) return@launch
                    if (error.forgetsLink) prefs.edit().remove(KEY_LINK).apply()
                    show(GoState.Failed(error, link))
                }
            }
        }
    }

    /** Offline's retry. */
    fun retry() {
        (_state.value as? GoState.Failed)?.link?.let(::open)
    }

    /** "Close preview", cancel, back from an error: the start screen, and the link forgotten. */
    @Synchronized
    fun close() {
        opening?.cancel()
        prefs.edit().remove(KEY_LINK).apply()
        show(GoState.Start)
    }

    /** The open session's draft answered that the preview is over (expired, invalid, unsupported). */
    @Synchronized
    private fun end(session: GoSession, error: GoError) {
        if (this.session !== session) return
        log("go: ${session.link.host} ended: $error")
        if (error.forgetsLink) prefs.edit().remove(KEY_LINK).apply()
        show(GoState.Failed(error, session.link))
    }

    /** Moves to [next], tearing down a session it leaves. */
    private fun show(next: GoState) {
        val previous = _state.value
        _state.value = next
        if (previous is GoState.Open && (next as? GoState.Open)?.session !== previous.session) retire(previous.session)
        if (next is GoState.Open || previous is GoState.Open) followLanguage(next)
    }

    /**
     * The interface language is the app's, the language picked in settings one event's (it is kept
     * in that event's store). So it is applied when a preview opens and dropped when it closes:
     * a preview never shows French content under English labels, and Go's own screens are in the
     * device's language. Per-app locales, Android 13 and later; MainActivity applies it before.
     */
    private fun followLanguage(state: GoState) {
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.TIRAMISU) return
        val manager = app.getSystemService(android.app.LocaleManager::class.java) ?: return
        val tag = (state as? GoState.Open)?.let { runCatching { it.session.store.store.setting(AppModel.KEY_LOCALE) }.getOrNull() }
        val wanted = if (tag == null) android.os.LocaleList.getEmptyLocaleList() else android.os.LocaleList.forLanguageTags(tag)
        if (manager.applicationLocales != wanted) manager.applicationLocales = wanted
    }

    /**
     * Stops a session at once and closes its store a little later: a screen of it still being
     * drawn, or a store query in flight, must not meet a closed store.
     */
    private fun retire(session: GoSession) {
        session.close()
        scope.launch {
            delay(STORE_CLOSE_DELAY_MS)
            runCatching { session.store.store.close() }
        }
    }

    fun onForeground() {
        foreground = true
        session?.let { s ->
            scope.launch {
                s.model.start()
                s.model.onForeground()
                s.tickets.onForeground()
            }
        }
    }

    fun onBackground() {
        foreground = false
        session?.model?.onBackground()
    }

    /** The device languages changed (MainActivity.onConfigurationChanged): the session picks again. */
    suspend fun preferredLanguagesChanged() {
        session?.model?.preferredLanguagesChanged()
    }

    /** The language picked in settings, which MainActivity applies before Android 13. */
    fun localeSetting(): String? = runCatching { session?.store?.store?.setting(AppModel.KEY_LOCALE) }.getOrNull()

    /** As AppContainer.watchNetwork: a failed round and the stream are retried when the network is back. */
    fun watchNetwork() {
        val cm = app.getSystemService(ConnectivityManager::class.java) ?: return
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                http.connectionPool.evictAll()
                session?.model?.onNetworkAvailable()
                session?.tickets?.onNetworkAvailable()
            }
        })
    }

    private fun log(message: String) {
        Log.i(AppContainer.TAG, message)
    }

    private companion object {
        const val KEY_LINK = "link"
        const val KEY_BUTTON_HIDDEN = "button.hidden"
        const val KEY_BUTTON_RIGHT = "button.right"
        const val KEY_BUTTON_HEIGHT = "button.height"
        const val STORE_CLOSE_DELAY_MS = 5_000L
    }
}
