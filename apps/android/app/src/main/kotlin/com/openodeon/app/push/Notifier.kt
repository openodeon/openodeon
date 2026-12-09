package com.openodeon.app.push

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.openodeon.app.MainActivity
import com.openodeon.app.R

/**
 * The app's notification channels and the notifications it posts itself: a push received while
 * the app is in the foreground (FCM shows the others), and session reminders. A tap opens
 * [MainActivity] with the `odeon` extra, the same extra FCM puts on the notifications it shows,
 * and the install's [NotificationKey], which FCM's lack.
 */
class Notifier(private val context: Context) {
    private val manager = NotificationManagerCompat.from(context)

    /** Whether notifications can be shown: the permission (Android 13+) and the app's system switch. */
    fun allowed(): Boolean = permissionGranted() && manager.areNotificationsEnabled()

    fun permissionGranted(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Creates or renames the channels, in the interface language. */
    fun ensureChannels() {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ANNOUNCEMENTS, context.getString(R.string.app_push_channel_name), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.app_push_channel_description)
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_REMINDERS, context.getString(R.string.app_reminders_channel_name), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.app_reminders_channel_description)
            },
        )
    }

    /** A push, under its notification id: a second delivery of the same one replaces the first. */
    fun showPush(message: PushMessage): Boolean {
        val title = message.title ?: return false
        return post(CHANNEL_ANNOUNCEMENTS, "push:${message.notificationId ?: title}", title, message.body, message.odeon)
    }

    @SuppressLint("MissingPermission")
    fun post(channel: String, tag: String, title: String, body: String?, odeon: String?): Boolean {
        if (!allowed()) return false
        ensureChannels()
        val intent = Intent(context, MainActivity::class.java)
            .setAction(ACTION_OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .apply { odeon?.let { putExtra(PushMessage.KEY, it) } }
            .putExtra(NotificationKey.EXTRA, NotificationKey.of(context).value())
        val pending = PendingIntent.getActivity(context, tag.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        return runCatching { manager.notify(tag, ID, notification) }.isSuccess
    }

    fun cancel(tag: String) = manager.cancel(tag, ID)

    companion object {
        const val CHANNEL_ANNOUNCEMENTS = "odeon.announcements"
        const val CHANNEL_REMINDERS = "odeon.reminders"
        const val ACTION_OPEN = "com.openodeon.app.OPEN_NOTIFICATION"
        private const val ID = 1
    }
}
