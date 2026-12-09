package com.openodeon.app.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import com.openodeon.app.BuildConfig
import com.openodeon.app.OpenodeonApplication
import com.openodeon.app.push.Notifier
import com.openodeon.app.sync.OfflineStore
import com.openodeon.generated.OpenodeonJson
import kotlinx.serialization.serializer

/** Sets and cancels one alarm per reminder. A seam so the scheduling rules are tested without Android. */
interface AlarmScheduler {
    fun set(reminder: Reminder)

    fun cancel(sessionId: String)
}

/**
 * Local reminders of favorite sessions. The reminders that are set are kept in the store's
 * settings, so a change cancels exactly the alarms that no longer apply and a reboot sets them all
 * again ([restore]).
 */
class Reminders(private val store: OfflineStore, private val alarms: AlarmScheduler, private val log: (String) -> Unit = {}) {
    private val lock = Mutex()

    /** Makes the set alarms match [wanted]. */
    suspend fun update(wanted: List<Reminder>) = lock.withLock {
        val current = load()
        val (cancel, set) = ReminderPlan.diff(current, wanted)
        if (cancel.isEmpty() && set.isEmpty()) return@withLock
        cancel.forEach(alarms::cancel)
        set.forEach(alarms::set)
        save(wanted)
        log("reminders: ${wanted.size} set (${set.size} new or changed, ${cancel.size} cancelled)")
    }

    /** Sets every stored reminder still ahead again: alarms do not survive a reboot. */
    suspend fun restore(nowMs: Long) = lock.withLock {
        val ahead = load().filter { it.fireAt > nowMs }
        ahead.forEach(alarms::set)
        save(ahead)
    }

    suspend fun current(): List<Reminder> = lock.withLock { load() }

    private suspend fun load(): List<Reminder> =
        store.run { setting(KEY) }?.let { runCatching { OpenodeonJson.decodeFromString(LIST, it) }.getOrNull() }.orEmpty()

    private suspend fun save(list: List<Reminder>) = store.run { setSetting(KEY, OpenodeonJson.encodeToString(LIST, list)) }

    companion object {
        const val KEY = "reminders.scheduled"

        /** The lead time in minutes, or `off`. Absent: [ReminderPlan.DEFAULT_LEAD]. */
        const val KEY_LEAD = "reminders.leadMinutes"
        private val LIST = ListSerializer(serializer<Reminder>())
    }
}

/**
 * Alarms through [AlarmManager.setWindow]: a ten-minute window centred on the reminder time, which
 * needs no exact-alarm permission (`SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM`). Ten minutes is the
 * shortest window Android 12+ grants without that permission. The device is woken (`RTC_WAKEUP`);
 * in Doze the system may hold the alarm to its next maintenance window, so the notification says
 * when the session starts rather than how long until it does.
 */
class AndroidAlarms(private val context: Context) : AlarmScheduler {
    private val manager = context.getSystemService(AlarmManager::class.java)

    override fun set(reminder: Reminder) {
        val start = maxOf(System.currentTimeMillis(), reminder.fireAt - WINDOW_MS / 2)
        manager?.setWindow(AlarmManager.RTC_WAKEUP, start, WINDOW_MS, pending(reminder.sessionId, reminder))
    }

    override fun cancel(sessionId: String) {
        manager?.cancel(pending(sessionId, null))
        Notifier(context).cancel(tag(sessionId))
    }

    private fun pending(sessionId: String, reminder: Reminder?): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java)
            .setAction(ReminderReceiver.ACTION_FIRE)
            // The session in the data: one PendingIntent per session, found again to cancel it.
            .setData(android.net.Uri.parse("odeon-reminder:session/$sessionId"))
            .apply { reminder?.let { putExtra(ReminderReceiver.EXTRA_REMINDER, OpenodeonJson.encodeToString(serializer<Reminder>(), it)) } }
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    companion object {
        const val WINDOW_MS = 10 * 60_000L

        fun tag(sessionId: String) = "reminder:$sessionId"
    }
}

/** Shows a due reminder; after a reboot or an app update, sets the stored ones again. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // openodeon Go sets no reminders and has no receiver in its manifest.
        if (BuildConfig.GO) return
        val app = context.applicationContext as? OpenodeonApplication ?: return
        when (intent.action) {
            ACTION_FIRE -> {
                val reminder = intent.getStringExtra(EXTRA_REMINDER)?.let {
                    runCatching { OpenodeonJson.decodeFromString(serializer<Reminder>(), it) }.getOrNull()
                } ?: return
                val link = JsonObject(
                    mapOf(
                        "v" to JsonPrimitive(1),
                        "link" to JsonObject(mapOf("kind" to JsonPrimitive("entity"), "entity" to JsonPrimitive("session"), "id" to JsonPrimitive(reminder.sessionId))),
                    ),
                )
                Notifier(context).post(Notifier.CHANNEL_REMINDERS, AndroidAlarms.tag(reminder.sessionId), reminder.title, reminder.body, link.toString())
            }
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                val done = goAsync()
                val c = app.container
                c.scope.launch {
                    try {
                        c.reminders.restore(System.currentTimeMillis())
                    } finally {
                        done.finish()
                    }
                }
            }
        }
    }

    companion object {
        const val ACTION_FIRE = "com.openodeon.app.REMINDER"
        const val EXTRA_REMINDER = "reminder"
    }
}
