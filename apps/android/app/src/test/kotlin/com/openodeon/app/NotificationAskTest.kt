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
}
