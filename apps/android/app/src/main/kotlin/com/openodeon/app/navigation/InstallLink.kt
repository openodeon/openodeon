package com.openodeon.app.navigation

import android.annotation.SuppressLint
import android.content.Context
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Google Play's install referrer, the string the Play address's `referrer` carried into the
 * install. The one implementation, PlayInstallReferrer, uses the Play Install Referrer library and
 * exists only in a tenant build with link hosts (tenant.gradle adds it with its dependency from
 * src/referrer), so main code finds it by name, the way go/CodeScanner finds Google's scanner:
 * the default build and openodeon Go have no such code.
 */
interface InstallReferrerSource {
    /**
     * The referrer; null when Play has none or the Play Store cannot tell (not installed, too old).
     * Throws when the read failed. Ends its connection to the Play Store whatever happens.
     */
    suspend fun read(): String?

    companion object {
        /** The build's source for [context]; null without one. */
        fun of(context: Context): InstallReferrerSource? = runCatching {
            Class.forName("com.openodeon.app.navigation.PlayInstallReferrer")
                .getDeclaredConstructor(Context::class.java).newInstance(context.applicationContext) as InstallReferrerSource
        }.getOrNull()
    }
}

/**
 * The link an install from Google Play was made from, opened on the app's first launch ever,
 * once: the referrer's `odeon_link` ([AppLinks.fromReferrer]), handed to [offer] as a
 * notification's link is. [firstRead] marks the read as done and says whether it was not done
 * before; it runs before the referrer is asked for, so a read that fails, hangs or is killed is
 * never tried again. A referrer that answers more than [lateMs] after the read started is dropped,
 * so a slow Play Store never navigates over what the person is already looking at. Without a
 * [source] nothing is read or marked.
 */
class InstallLink(
    private val source: InstallReferrerSource?,
    private val firstRead: () -> Boolean,
    private val log: (String) -> Unit = {},
    private val timeoutMs: Long = 10_000,
    private val lateMs: Long = 5_000,
    /** Milliseconds of a monotonic clock. */
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    /** Reads the referrer if this is the first launch; call it off the main thread. */
    suspend fun run(offer: (AppLink) -> Unit) {
        val source = source ?: return
        if (!firstRead()) return
        val started = clock()
        val referrer = try {
            withTimeoutOrNull(timeoutMs) { source.read() }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            log("install referrer: ${e.message}")
            return
        }
        if (clock() - started > lateMs) {
            log("install referrer: answered too late, dropped")
            return
        }
        val link = AppLinks.fromReferrer(referrer)
        log("install referrer: ${if (link != null) "a link" else "no link"}")
        link?.let(offer)
    }

    companion object {
        private const val PREFS = "install"
        private const val KEY_READ = "referrerRead"

        /** The mark in SharedPreferences, written synchronously (off the main thread) before the read. */
        @SuppressLint("ApplySharedPref")
        fun firstRead(context: Context): () -> Boolean = {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (prefs.getBoolean(KEY_READ, false)) false else prefs.edit().putBoolean(KEY_READ, true).commit()
        }
    }
}
