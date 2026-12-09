package com.openodeon.app.push

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * FCM as this app sees it: a token and incoming messages. The Firebase code lives in the optional
 * `:push-fcm` module (settings.gradle.kts includes it only for a tenant with
 * `google-services.json`), reached by reflection through stdlib function types, so a build
 * without it has no Firebase or Play services code and [available] is false.
 */
interface PushTransport {
    val available: Boolean

    /** Registers the callbacks; FCM may call them from any thread. */
    fun install(onToken: (String) -> Unit, onMessage: (Map<String, String>) -> Unit)

    suspend fun token(): String?
}

/** The `:push-fcm` bridge, `com.openodeon.push.fcm.FcmBridge`, when the build has it. */
class FcmTransport : PushTransport {
    private val bridge: Any? = runCatching {
        Class.forName("com.openodeon.push.fcm.FcmBridge").getField("INSTANCE").get(null)
    }.getOrNull()

    override val available: Boolean get() = bridge != null

    override fun install(onToken: (String) -> Unit, onMessage: (Map<String, String>) -> Unit) {
        val b = bridge ?: return
        runCatching {
            b.javaClass.getMethod("install", Function1::class.java, Function1::class.java).invoke(b, onToken, onMessage)
        }
    }

    override suspend fun token(): String? = suspendCancellableCoroutine { cont ->
        val b = bridge ?: return@suspendCancellableCoroutine cont.resume(null)
        val callback: (String?) -> Unit = { t -> if (cont.isActive) cont.resume(t) }
        runCatching { b.javaClass.getMethod("requestToken", Function1::class.java).invoke(b, callback) }
            .onFailure { if (cont.isActive) cont.resume(null) }
    }
}

/**
 * Push in the app: the token the server should hold, and what to do with a message. A message
 * reaches [onMessage] while the app is in the foreground (FCM shows notification messages itself
 * otherwise) and from the debug build's test broadcast; it is shown as a notification here.
 */
class Push(
    private val transport: PushTransport,
    private val notifier: Notifier?,
    private val onTokenChanged: () -> Unit,
    private val log: (String) -> Unit = {},
) {
    private val _token = MutableStateFlow<String?>(null)
    val token: StateFlow<String?> = _token.asStateFlow()

    @Volatile private var substitute = false

    val available: Boolean get() = transport.available || substitute

    /**
     * Debug builds only (DebugPushReceiver): a token as if FCM had issued it, so registration and
     * the server's fake transport can be exercised without a Firebase project.
     */
    fun substituteToken(token: String) {
        substitute = true
        tokenRefreshed(token)
    }

    fun install() {
        if (!transport.available) return
        transport.install(onToken = ::tokenRefreshed, onMessage = { onMessage(it) })
    }

    /** Asks FCM for the current token (once per process; FCM calls back on refresh). */
    suspend fun fetchToken() {
        if (!transport.available || _token.value != null) return
        transport.token()?.let(::tokenRefreshed)
    }

    private fun tokenRefreshed(token: String) {
        if (token == _token.value) return
        _token.value = token
        log("push: token ${token.take(8)}…")
        onTokenChanged()
    }

    /** A message from FCM (or the test broadcast): shown, with its link carried to the tap. */
    fun onMessage(data: Map<String, String>): PushMessage {
        val message = PushMessage.parse(data)
        val shown = notifier?.showPush(message) == true
        log("push: ${message.notificationId} v${message.v} link ${message.link} shown $shown")
        return message
    }
}
