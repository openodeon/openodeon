package com.openodeon.push.fcm

import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * The only Firebase-aware code. The app compiles without this module, so it reaches the bridge by
 * reflection (`com.openodeon.app.push.FcmTransport`) and talks to it with stdlib function types.
 */
object FcmBridge {
    @Volatile private var onToken: ((String) -> Unit)? = null

    @Volatile private var onMessage: ((Map<String, String>) -> Unit)? = null

    /** Called once from the app's start, before a token is asked for. */
    @JvmStatic
    fun install(onToken: (String) -> Unit, onMessage: (Map<String, String>) -> Unit) {
        this.onToken = onToken
        this.onMessage = onMessage
    }

    @JvmStatic
    fun requestToken(callback: (String?) -> Unit) {
        runCatching {
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { callback(it) }
                .addOnFailureListener { callback(null) }
        }.onFailure { callback(null) }
    }

    internal fun token(token: String) = onToken?.invoke(token)

    /** FCM's data map, with the notification block's `title` and `body` added. */
    internal fun message(message: RemoteMessage) {
        val data = HashMap(message.data)
        message.notification?.let { n ->
            n.title?.let { data["title"] = it }
            n.body?.let { data["body"] = it }
        }
        onMessage?.invoke(data)
    }
}

/** Receives tokens and the messages FCM hands to the app (all of them in the foreground, data messages always). */
class OdeonMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        FcmBridge.token(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        FcmBridge.message(message)
    }
}
