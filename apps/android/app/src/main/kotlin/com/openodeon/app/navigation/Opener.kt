package com.openodeon.app.navigation

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.CalendarContract
import android.content.ComponentName
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsCallback
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsServiceConnection
import androidx.browser.customtabs.CustomTabsSession
import java.time.Instant

/**
 * Destinations outside the app: web addresses in a Custom Tab tinted with the theme, email and
 * phone in the attendee's apps, places on a map app, sessions into the calendar.
 *
 * A Custom Tab takes the app's ground as its toolbar and navigation bar ([toolbarColor]) and the
 * palette's light or dark ([dark]) for the browser's own controls, whatever the phone's setting:
 * the app has one palette. [prepare] gives the address to open for one asked for: the checkout
 * gets its claim code there ([com.openodeon.app.tickets.MyTickets.openingCheckout]). The checkout
 * opens as a partial Custom Tab, a sheet nearly as tall as the screen over the app, when the
 * browser offers a session ([CheckoutTab]): the app stays visible under it, so it keeps asking
 * about its claim code and may come back over the tab once the order is claimed. Without one it
 * is a full Custom Tab.
 */
class Opener(
    private val context: Context,
    private val toolbarColor: Int,
    private val dark: Boolean = false,
    private val prepare: (String) -> String = { it },
) {
    fun open(destination: Destination) {
        when (destination) {
            is Destination.Web -> web(destination.url)
            is Destination.Email -> start(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:${destination.address}")))
            is Destination.Phone -> start(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${destination.number.filter { it.isDigit() || it == '+' }}")))
            is Destination.Map -> {
                val label = Uri.encode(destination.label)
                start(Intent(Intent.ACTION_VIEW, Uri.parse("geo:${destination.latitude},${destination.longitude}?q=${destination.latitude},${destination.longitude}($label)")))
                    || web("https://www.openstreetmap.org/?mlat=${destination.latitude}&mlon=${destination.longitude}#map=17/${destination.latitude}/${destination.longitude}")
            }
            else -> Unit
        }
    }

    fun web(url: String): Boolean {
        val address = prepare(url)
        val checkout = address != url
        val session = if (checkout) CheckoutTab.session else null
        return try {
            val colors = CustomTabColorSchemeParams.Builder()
                .setToolbarColor(toolbarColor)
                .setNavigationBarColor(toolbarColor)
                .build()
            val builder = (if (session != null) CustomTabsIntent.Builder(session) else CustomTabsIntent.Builder())
                .setDefaultColorSchemeParams(colors)
                .setColorScheme(if (dark) CustomTabsIntent.COLOR_SCHEME_DARK else CustomTabsIntent.COLOR_SCHEME_LIGHT)
                .setShowTitle(true)
            if (session != null && CheckoutTab.PARTIAL) {
                val height = (context.resources.displayMetrics.heightPixels * CheckoutTab.HEIGHT).toInt()
                builder.setInitialActivityHeightPx(height, CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE)
                    .setToolbarCornerRadiusDp(16)
            }
            builder.build().launchUrl(context, Uri.parse(address))
            true
        } catch (_: ActivityNotFoundException) {
            start(Intent(Intent.ACTION_VIEW, Uri.parse(address)))
        }
    }

    /** The calendar app's new event, filled in. */
    fun addToCalendar(title: String, start: Instant, end: Instant?, location: String?) {
        start(
            Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
                .putExtra(CalendarContract.Events.TITLE, title)
                .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start.toEpochMilli())
                .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, (end ?: start.plusSeconds(3600)).toEpochMilli())
                .apply { location?.let { putExtra(CalendarContract.Events.EVENT_LOCATION, it) } },
        )
    }

    /** The system's share sheet on [link], an address, with [subject] for what takes one (a mail). */
    fun share(link: String, subject: String?) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
        subject?.let { send.putExtra(Intent.EXTRA_SUBJECT, it) }
        start(Intent.createChooser(send, null))
    }

    /** The store page of this app, for the update screens. */
    fun storePage() {
        val id = context.packageName
        start(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$id"))) || web("https://play.google.com/store/apps/details?id=$id")
    }

    private fun start(intent: Intent): Boolean = try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

/**
 * The browser's Custom Tabs service, bound once the event sells ([bind]), for the checkout's
 * partial Custom Tab, which needs a session of the app's own. Nothing when the browser has none.
 */
object CheckoutTab {
    /** The checkout opens as a partial Custom Tab when the browser gives a session. */
    const val PARTIAL = true

    /** Its height, of the screen's: the app's bar shows above it. */
    const val HEIGHT = 0.9f

    @Volatile var session: CustomTabsSession? = null
        private set

    @Volatile private var bound = false

    fun bind(context: Context, log: (String) -> Unit = {}) {
        if (bound) return
        val app = context.applicationContext
        val browser = CustomTabsClient.getPackageName(app, null) ?: return
        bound = runCatching {
            CustomTabsClient.bindCustomTabsService(
                app,
                browser,
                object : CustomTabsServiceConnection() {
                    override fun onCustomTabsServiceConnected(name: ComponentName, client: CustomTabsClient) {
                        client.warmup(0)
                        session = client.newSession(object : CustomTabsCallback() {
                            override fun onNavigationEvent(navigationEvent: Int, extras: android.os.Bundle?) {
                                log("tickets: checkout tab event $navigationEvent")
                            }
                        })
                    }

                    override fun onServiceDisconnected(name: ComponentName) {
                        session = null
                        bound = false
                    }
                },
            )
        }.getOrDefault(false)
    }
}
