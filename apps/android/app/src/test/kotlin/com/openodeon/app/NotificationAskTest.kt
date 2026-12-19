package com.openodeon.app

import com.openodeon.app.push.NotificationAsk
import com.openodeon.app.push.NotificationAsk.Moment
import com.openodeon.app.push.NotificationAsk.Permission
import com.openodeon.app.push.NotificationAsk.Record
import com.openodeon.app.push.NotificationAsk.Sheet
import com.openodeon.generated.SnapshotAppNotificationsAtLaunch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The cases of [NotificationAsk.sheet], the same as the iOS app's `NotificationAskTests`. */
class NotificationAskTest {
    private fun sheet(
        moment: Moment,
        permission: Permission = Permission.CanAsk,
        atLaunch: SnapshotAppNotificationsAtLaunch? = null,
        shown: Int = 0,
        lastDay: String? = null,
        useful: Boolean = true,
    ): Sheet? = NotificationAsk.sheet(moment, permission, atLaunch, Record(shown, lastDay), today = "2026-07-03", useful = useful)

    @Test
    fun aMomentAsksWhileTheSystemCan() {
        assertEquals(Sheet.Ask, sheet(Moment.Favorite))
        assertEquals(Sheet.Ask, sheet(Moment.Ticket))
        assertNull(sheet(Moment.Favorite, Permission.Granted))
        // A refusal of the system's prompt is not argued with.
        assertNull(sheet(Moment.Favorite, Permission.Blocked))
        // Nothing to notify about.
        assertNull(sheet(Moment.Favorite, useful = false))
    }

    @Test
    fun aMomentAsksOnceADayAndThreeTimesInAll() {
        assertNull(sheet(Moment.Favorite, shown = 1, lastDay = "2026-07-03"))
        assertEquals(Sheet.Ask, sheet(Moment.Ticket, shown = 1, lastDay = "2026-07-02"))
        assertEquals(Sheet.Ask, sheet(Moment.Favorite, shown = 2, lastDay = "2026-07-01"))
        assertNull(sheet(Moment.Favorite, shown = 3, lastDay = "2026-07-01"))
    }

    @Test
    fun theLaunchAsksOnlyByTheEventsChoice() {
        assertNull(sheet(Moment.Launch))
        assertEquals(Sheet.Ask, sheet(Moment.Launch, atLaunch = SnapshotAppNotificationsAtLaunch.First))
        // Asked before, at a launch or a moment.
        assertNull(sheet(Moment.Launch, atLaunch = SnapshotAppNotificationsAtLaunch.First, shown = 1, lastDay = "2026-07-01"))
        assertNull(sheet(Moment.Launch, Permission.Blocked, atLaunch = SnapshotAppNotificationsAtLaunch.First))
        assertNull(sheet(Moment.Launch, atLaunch = SnapshotAppNotificationsAtLaunch.Unknown("weekly")))
    }

    @Test
    fun everyLaunchAsksUntilNotificationsAreOn() {
        val every = SnapshotAppNotificationsAtLaunch.Every
        assertEquals(Sheet.Ask, sheet(Moment.Launch, atLaunch = every, shown = 9, lastDay = "2026-07-03"))
        assertEquals(Sheet.Settings, sheet(Moment.Launch, Permission.Blocked, atLaunch = every))
        assertNull(sheet(Moment.Launch, Permission.Granted, atLaunch = every))
        assertNull(sheet(Moment.Launch, atLaunch = every, useful = false))
    }

    @Test
    fun theRecordIsKeptAsText() {
        val record = Record().showing("2026-07-03")
        assertEquals("1|2026-07-03", record.raw)
        assertEquals(record, Record.of(record.raw))
        assertEquals(Record(), Record.of(null))
        assertEquals(Record(), Record.of("garbage"))
    }

    @Test
    fun thePermissionFromWhatAndroidTells() {
        fun of(allowed: Boolean = false, hasPrompt: Boolean = true, seen: Boolean = false, now: Boolean = false) =
            NotificationAsk.permission(allowed, hasPrompt, seen, now)
        assertEquals(Permission.Granted, of(allowed = true))
        assertEquals(Permission.CanAsk, of())
        // Refused once: the system asks for a rationale and its prompt still shows.
        assertEquals(Permission.CanAsk, of(seen = true, now = true))
        // Refused twice: no rationale any more, and no prompt.
        assertEquals(Permission.Blocked, of(seen = true, now = false))
        // Before Android 13: off only in the system's settings.
        assertEquals(Permission.Blocked, of(hasPrompt = false))
    }
}
