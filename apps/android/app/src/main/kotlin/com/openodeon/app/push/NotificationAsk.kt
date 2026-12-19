package com.openodeon.app.push

import com.openodeon.generated.SnapshotAppNotificationsAtLaunch
import java.time.LocalDate

/**
 * When the app asks for the notification permission with its own sheet. The rules are the same
 * in the iOS app (`Push/NotificationAsk.swift`), and so are the cases of their tests.
 *
 * By itself the app asks at a moment a notification is worth something to the person: the first
 * favorite, the first ticket. The event's controls can add the launch (`notificationsAtLaunch`).
 * The sheet can always be put off.
 */
object NotificationAsk {
    /** What the system lets the app do about the permission. */
    enum class Permission {
        /** The system's prompt can still show. */
        CanAsk,

        /** Refused: only the system's settings change it. */
        Blocked,
        Granted,
    }

    enum class Moment { Launch, Favorite, Ticket }

    /**
     * The sheet to show: the one that leads to the system's prompt, or the one that leads to the
     * system's settings once the prompt cannot show any more.
     */
    enum class Sheet { Ask, Settings }

    /**
     * How often the sheet showed and on which day last (`yyyy-MM-dd`, the phone's), kept in the
     * store's settings as `<count>|<day>`.
     */
    data class Record(val shown: Int = 0, val lastDay: String? = null) {
        val raw: String get() = "$shown|${lastDay.orEmpty()}"

        fun showing(day: String) = Record(shown + 1, day)

        companion object {
            fun of(raw: String?): Record {
                val parts = raw.orEmpty().split("|", limit = 2)
                return Record(parts[0].toIntOrNull() ?: 0, parts.getOrNull(1)?.takeIf { it.isNotEmpty() })
            }
        }
    }

    /** How many times the moments (a favorite, a ticket) bring the sheet up in all. */
    const val MOMENT_LIMIT = 3

    /**
     * The sheet [moment] brings up, if any. [useful] is false when the app has nothing to notify
     * about (no push and reminders off). [atLaunch] is the snapshot's `app.notificationsAtLaunch`.
     */
    fun sheet(
        moment: Moment,
        permission: Permission,
        atLaunch: SnapshotAppNotificationsAtLaunch?,
        record: Record,
        today: String,
        useful: Boolean,
    ): Sheet? {
        if (permission == Permission.Granted || !useful) return null
        return when (moment) {
            Moment.Launch -> when (atLaunch) {
                // Once, and not to someone a favorite or a ticket already asked.
                SnapshotAppNotificationsAtLaunch.First -> Sheet.Ask.takeIf { permission == Permission.CanAsk && record.shown == 0 }
                SnapshotAppNotificationsAtLaunch.Every -> if (permission == Permission.CanAsk) Sheet.Ask else Sheet.Settings
                // Absent, or a value this build does not know: nothing at launch.
                else -> null
            }
            // Someone who refused the system's prompt is asked again only by the event's choice.
            Moment.Favorite, Moment.Ticket ->
                Sheet.Ask.takeIf { permission == Permission.CanAsk && record.shown < MOMENT_LIMIT && record.lastDay != today }
        }
    }

    /** [date] as the day a record keeps. */
    fun day(date: LocalDate): String = date.toString()

    /**
     * The permission's state from what Android tells. Before Android 13 there is no prompt:
     * notifications are on unless the person turned them off in the system's settings. From 13
     * on the system stops showing its prompt after two refusals, and says so only indirectly: it
     * asks for a rationale after the first refusal and no longer after the second.
     */
    fun permission(allowed: Boolean, hasPrompt: Boolean, rationaleSeen: Boolean, rationaleNow: Boolean): Permission = when {
        allowed -> Permission.Granted
        !hasPrompt -> Permission.Blocked
        rationaleSeen && !rationaleNow -> Permission.Blocked
        else -> Permission.CanAsk
    }
}
