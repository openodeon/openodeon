package com.openodeon.app.go

import android.content.Context

/**
 * Reads a QR code. The one implementation, PlayCodeScanner, is Google's code scanner and exists
 * only in openodeon Go (go.gradle adds it with its dependency), so main code finds it by name, the
 * way push/FcmTransport finds the optional FCM module: the event's app keeps no Play services code.
 */
interface CodeScanner {
    /** Whether this device can scan at all (Play services present and current). */
    fun available(context: Context): Boolean

    /** One scan: the code's text, null when it was cancelled. Throws when scanning failed. */
    suspend fun scan(context: Context): String?

    companion object {
        /** The build's scanner; null without one. */
        val current: CodeScanner? by lazy {
            runCatching {
                Class.forName("com.openodeon.app.go.PlayCodeScanner").getDeclaredConstructor().newInstance() as CodeScanner
            }.getOrNull()
        }
    }
}
