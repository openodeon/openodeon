package com.openodeon.app.push

import android.content.Context
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/**
 * A random value per install, kept in [file] under `noBackupFilesDir`, that the intents of the
 * app's own notifications carry as [EXTRA] (Notifier). MainActivity is exported, so any app can
 * send it an `odeon` extra: only an intent with this value may open a web address, an email or a
 * phone number from it, or count as an opened push ([LaunchIntent]).
 */
class NotificationKey(private val file: File) {
    @Volatile private var cached: String? = null

    fun value(): String = cached ?: synchronized(this) { cached ?: load().also { cached = it } }

    /** Whether [candidate] is this install's key, compared in constant time. */
    fun matches(candidate: String?): Boolean =
        candidate != null && MessageDigest.isEqual(value().encodeToByteArray(), candidate.encodeToByteArray())

    private fun load(): String {
        runCatching { file.readText().trim() }.getOrNull()?.takeIf { it.length >= MIN_LENGTH }?.let { return it }
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val key = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        file.parentFile?.mkdirs()
        val tmp = File(file.path + ".tmp")
        tmp.writeText(key)
        if (!tmp.renameTo(file)) {
            file.delete()
            tmp.renameTo(file)
        }
        return key
    }

    companion object {
        const val EXTRA = "com.openodeon.app.NOTIFICATION_KEY"
        private const val MIN_LENGTH = 32

        @Volatile private var instance: NotificationKey? = null

        /** The install's key, in `noBackupFilesDir`: never in a backup or a device transfer. */
        fun of(context: Context): NotificationKey = instance ?: synchronized(this) {
            instance ?: NotificationKey(File(context.applicationContext.noBackupFilesDir, "notification-key")).also { instance = it }
        }
    }
}

/** What a launch intent asks for: the link to offer, and the notification id of a push opened. */
data class LaunchIntent(val link: AppLink?, val pushOpened: String?) {
    companion object {
        /**
         * Reads an intent's `odeon` extra and address. [fromNotification]: it carries the
         * install's [NotificationKey]. Otherwise its `odeon` link opens in-app targets only and no
         * push open is counted. A notification FCM shows while the app is in the background
         * carries no key either.
         */
        fun read(odeon: String?, fromNotification: Boolean, address: String?, config: LinkConfig): LaunchIntent {
            val pushLink = PushMessage.linkOf(odeon)?.takeIf { fromNotification || isInApp(it) }
            return LaunchIntent(
                link = pushLink ?: AppLinks.fromAddress(address, config),
                pushOpened = if (fromNotification) PushMessage.openedId(odeon) else null,
            )
        }

        /** A link that stays in the app: no web address, email, phone number or outside map. */
        fun isInApp(link: AppLink): Boolean = when (link) {
            is AppLink.To -> when (link.destination) {
                is Destination.Web, is Destination.Email, is Destination.Phone, is Destination.Map -> false
                else -> true
            }
            else -> true
        }
    }
}
