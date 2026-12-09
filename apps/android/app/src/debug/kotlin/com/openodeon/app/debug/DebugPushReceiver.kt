package com.openodeon.app.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.openodeon.app.BuildConfig
import com.openodeon.app.OpenodeonApplication

/**
 * Debug builds only: hands a push to the handler FCM's bridge calls, so the receive path runs
 * without Firebase. The extras are FCM's data keys (`odeon`, the JSON string) plus the notification
 * block's `title` and `body`:
 *
 *   adb shell am broadcast -n com.openodeon.app/.debug.DebugPushReceiver \
 *     --es title "Doors open" --es body "Gates A and B" \
 *     --es odeon '{"v":1,"notificationId":"n1","eventId":"e","link":{"kind":"screen","screenId":"info"}}'
 *
 * With `--es token <any>` it instead hands the app a push token as if FCM had issued one.
 */
class DebugPushReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // openodeon Go has no push. The debug manifest outranks go.gradle's, so the receiver stays.
        if (BuildConfig.GO) return
        val app = context.applicationContext as? OpenodeonApplication ?: return
        val extras = intent.extras ?: return
        intent.getStringExtra("token")?.let {
            app.container.push.substituteToken(it)
            return
        }
        val data = extras.keySet().mapNotNull { k -> extras.getString(k)?.let { k to it } }.toMap()
        app.container.services.onPushMessage(data)
    }
}
