package com.openodeon.app

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.LocaleList
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import com.openodeon.app.go.GoRoot
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.push.LaunchIntent
import com.openodeon.app.push.NotificationKey
import com.openodeon.app.push.PushMessage
import com.openodeon.app.ui.AppRoot
import com.openodeon.app.ui.BuiltLaunchScreen
import com.openodeon.app.ui.elementIds

class MainActivity : ComponentActivity() {
    private val container get() = (application as OpenodeonApplication).container

    /**
     * Before Android 13 there are no per-app locales: the language picked in settings is applied
     * to this Activity's resources. The event's app reads it from [savedLocale] (the store opens
     * off the main thread, later), openodeon Go from its open session's store.
     */
    override fun attachBaseContext(base: Context) {
        val tag = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            val app = base.applicationContext as OpenodeonApplication
            if (BuildConfig.GO) app.go.localeSetting() else savedLocale(base)
        } else {
            null
        }
        if (tag == null) {
            super.attachBaseContext(base)
            return
        }
        val config = Configuration(base.resources.configuration).apply { setLocales(LocaleList.forLanguageTags(tag)) }
        super.attachBaseContext(base.createConfigurationContext(config))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (BuildConfig.GO) {
            val go = (application as OpenodeonApplication).go
            lifecycleScope.launch { go.preferredLanguagesChanged() }
            if (savedInstanceState == null) handleGo(intent)
            setContent { Box(Modifier.fillMaxSize().elementIds()) { GoRoot(go) } }
            return
        }
        // A build with a launch screen draws it itself from its first frame: the system's splash
        // screen, which shows the same picture, goes at once instead of fading its image out first.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && BuiltLaunchScreen.of(this) != null) {
            splashScreen.setOnExitAnimationListener { it.remove() }
        }
        val model = container.model
        lifecycleScope.launch {
            // The languages may have changed while no Activity was there to be told.
            if (model.start()) model.preferredLanguagesChanged()
        }
        if (savedInstanceState == null) {
            handle(intent)
            // Handed to the Activity under the Custom Tab (bringToFront).
            if (isFinishing) return
            // Off the main thread, so the first screen never waits; a link the person taps, at
            // launch or while the read runs, wins (PendingLinks.offerFromInstall).
            container.scope.launch { container.installLink.run { container.links.offerFromInstall(it) } }
        }
        setContent {
            Box(Modifier.fillMaxSize().elementIds()) {
                AppRoot(model, container.media, container.services, container.links, insights = container.insights, api = { container.api?.url }, tickets = container.tickets, fonts = container.fontFiles)
            }
        }
    }

    /**
     * The device's or the app's languages changed. The Activity is not relaunched for it (the
     * manifest's `configChanges`): the content locale is picked again and the interface strings
     * follow the new configuration.
     */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        lifecycleScope.launch {
            if (BuildConfig.GO) {
                (application as OpenodeonApplication).go.preferredLanguagesChanged()
            } else if (container.model.start()) {
                container.model.preferredLanguagesChanged()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (BuildConfig.GO) handleGo(intent) else handle(intent)
    }

    /**
     * openodeon Go is opened with a link: `openodeon-go://open?link=…` (the page at `/go/{token}`,
     * a QR code read by the system camera, `adb shell am start -d …`), or with a buyer's link the
     * order page of a test order made in a preview hands back (`openodeon-go://order/…`). The
     * launcher's intent has none.
     */
    private fun handleGo(intent: Intent?) {
        // Development: `--ez odeon.go.button true` shows the preview button in a debug build, as
        // a flow cannot shake the emulator and reaches the menu through the button.
        if (BuildConfig.DEBUG && intent?.getBooleanExtra(EXTRA_GO_BUTTON, false) == true) {
            (application as OpenodeonApplication).go.hideButton(false)
        }
        val data = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data ?: return
        // A buyer's link from the test checkout's Custom Tab: handed to the Activity at the root
        // of the task, which closes the tab, as an event's app does.
        if (bringToFront(intent, com.openodeon.app.go.GoLink.claim(data.toString()))) return
        (application as OpenodeonApplication).go.openText(data.toString())
    }

    /**
     * A notification tap carries `odeon` (ours, and FCM's own for a notification it showed while
     * the app was in the background); a deep link is an address in the tenant's URL scheme or an
     * app link on one of its link hosts. This Activity is exported, so `odeon` is
     * trusted only with the install's [NotificationKey], which only the app's own notifications
     * carry ([LaunchIntent.read]): then a push's tap counts as opened under its notification id
     * (a reminder carries none) and may open a web address, an email or a phone number.
     * An app link to the home opens nothing but counts as a tapped link, so the install referrer's
     * link is not opened after it.
     */
    private fun handle(intent: Intent?) {
        intent ?: return
        val odeon = intent.getStringExtra(PushMessage.KEY)
        val ours = odeon != null && NotificationKey.of(this).matches(intent.getStringExtra(NotificationKey.EXTRA))
        val launch = LaunchIntent.read(odeon, ours, intent.data?.toString(), LinkConfig.build)
        if (bringToFront(intent, launch.link)) return
        launch.pushOpened?.let(container.insights::pushOpen)
        container.links.offer(launch.link)
        if (launch.link == null && AppLinks.isHome(intent.data?.toString(), LinkConfig.build)) container.links.received()
    }

    /**
     * A buyer's link from the checkout's Custom Tab ("Save to the app") starts this Activity over
     * the tab, in the app's task: it is handed to the Activity at the root of the task instead
     * (`CLEAR_TOP`), which closes the tab and shows My tickets. Once only ([EXTRA_FORWARDED]).
     */
    private fun bringToFront(intent: Intent, link: com.openodeon.app.navigation.AppLink?): Boolean {
        if (link !is com.openodeon.app.navigation.AppLink.Claim && link !is com.openodeon.app.navigation.AppLink.BadClaim) return false
        if (isTaskRoot || intent.getBooleanExtra(EXTRA_FORWARDED, false)) return false
        val forward = Intent(this, MainActivity::class.java)
            .setAction(Intent.ACTION_VIEW)
            .setData(intent.data)
            .putExtra(EXTRA_FORWARDED, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        startActivity(forward)
        finish()
        return true
    }

    /**
     * Back in front: the checkout's Custom Tab, if one was open, is closed, and the claim codes
     * waiting are asked about at once.
     */
    override fun onResume() {
        super.onResume()
        if (BuildConfig.GO) (application as OpenodeonApplication).go.session?.tickets?.checkoutClosed() else container.tickets.checkoutClosed()
    }

    companion object {
        /**
         * Brings the app's task to the front at the Activity at its root, which closes the
         * checkout's Custom Tab above it in the task (`CLEAR_TOP`): a checkout's order was claimed
         * by its code. Android starts it only while the app may start an Activity (its window is
         * visible behind a partial Custom Tab); otherwise nothing happens and the person comes
         * back by closing the tab.
         */
        fun bringToFront(context: Context) {
            val intent = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            runCatching { context.startActivity(intent) }
        }

        private const val EXTRA_FORWARDED = "com.openodeon.app.forwarded"
        private const val EXTRA_GO_BUTTON = "odeon.go.button"
        private const val PREFS = "com.openodeon.app.locale"
        private const val KEY_TAG = "tag"

        /** The language picked in settings, for [attachBaseContext] before Android 13. */
        fun savedLocale(context: Context): String? =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_TAG, null)

        /** Kept for [savedLocale]; null follows the device. Written before the Activity is recreated (before Android 13). */
        fun saveLocale(context: Context, tag: String?) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply { if (tag == null) remove(KEY_TAG) else putString(KEY_TAG, tag) }.commit()
        }
    }
}
