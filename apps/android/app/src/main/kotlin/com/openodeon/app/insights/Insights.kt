package com.openodeon.app.insights

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import com.openodeon.app.sync.OfflineStore
import com.openodeon.generated.PromoSlot
import com.openodeon.generated.StatKind
import com.openodeon.generated.StatMetric

/**
 * What the app counts for the event's statistics: one call per moment, made from the
 * main thread and returning at once. The store's calls run in the order they were made, on one
 * coroutine of [scope], each with the time of its call, so a quick background and foreground are
 * recorded in that order. Whether anything is counted is the store's: with counting off (the
 * snapshot's `app.measurement`, the attendee's choice, an openodeon Go preview) each call does
 * nothing. Sessions and their length come from [foreground] and [background]; the store computes them.
 */
class Insights(
    private val store: OfflineStore,
    private val scope: CoroutineScope,
    /** Opens the content, whose snapshot says whether to count, before the first call is recorded. */
    private val ready: suspend () -> Unit = {},
    /** After the foreground is recorded: sends what is pending. */
    private val sendNow: suspend () -> Unit = {},
    /** After the background is recorded: sends what is pending in work that outlives the app's pause. */
    private val sendInBackground: () -> Unit = {},
    private val now: () -> Long = System::currentTimeMillis,
    private val log: (String) -> Unit = {},
) {
    private sealed interface Call {
        val at: Long
    }

    private data class Foreground(override val at: Long) : Call

    private data class Background(override val at: Long) : Call

    private data class Count(val metric: StatMetric, val kind: StatKind?, val refId: String?, override val at: Long) : Call

    private val calls = Channel<Call>(Channel.UNLIMITED)

    init {
        scope.launch {
            try {
                ready()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log("insights: content not opened ($e)")
            }
            for (call in calls) record(call)
        }
    }

    /** The app came to the foreground (the process, not an Activity). */
    fun foreground() = enqueue(Foreground(now()))

    /** The app went to the background. */
    fun background() = enqueue(Background(now()))

    /** A screen of the app document was shown. */
    fun screen(screenId: String) = count(StatMetric.ScreenView, StatKind.Screen, screenId)

    /** An entity's page was shown: [kind] is session, participant, place, article or partner. */
    fun view(kind: StatKind, id: String) = count(StatMetric.View, kind, id)

    /** A partner's logo earned an impression ([ImpressionTimer]). */
    fun impression(partnerId: String) = count(StatMetric.Impression, StatKind.Partner, partnerId)

    /** A tap on a partner's logo or on one of its links. */
    fun click(partnerId: String) = count(StatMetric.Click, StatKind.Partner, partnerId)

    /**
     * A promo earned an impression in [slot] ([ImpressionTimer]): counted for the promo and for
     * the promo in that slot (`{promo id}:{slot}`, the id in lowercase).
     */
    fun promoImpression(promoId: String, slot: PromoSlot) {
        count(StatMetric.Impression, StatKind.Promo, promoId)
        count(StatMetric.Impression, StatKind.PromoSlot, promoSlotRef(promoId, slot))
    }

    /** A tap on a promo in [slot], counted as [promoImpression] is. */
    fun promoClick(promoId: String, slot: PromoSlot) {
        count(StatMetric.Click, StatKind.Promo, promoId)
        count(StatMetric.Click, StatKind.PromoSlot, promoSlotRef(promoId, slot))
    }

    /** A tap on a link to where tickets are sold. */
    fun ticketClick() = count(StatMetric.TicketClick, null, null)

    /** The map screen was opened. */
    fun mapOpen() = count(StatMetric.MapOpen, null, null)

    /** The sheet that asks for notifications showed, was agreed to, or was put off. */
    fun pushAskShown() = count(StatMetric.PushAskShown, null, null)
    fun pushAskAllow() = count(StatMetric.PushAskAllow, null, null)
    fun pushAskLater() = count(StatMetric.PushAskLater, null, null)

    /** A push notification was opened, under its notification id. */
    fun pushOpen(notificationId: String) = count(StatMetric.PushOpen, StatKind.Push, notificationId)

    companion object {
        /** The ref id of a `promo_slot` count: `{promo id}:{slot}`, the id in lowercase. */
        fun promoSlotRef(promoId: String, slot: PromoSlot): String = "${promoId.lowercase()}:${slot.wire}"
    }

    private fun count(metric: StatMetric, kind: StatKind?, refId: String?) = enqueue(Count(metric, kind, refId, now()))

    private fun enqueue(call: Call) {
        calls.trySend(call)
    }

    private suspend fun record(call: Call) {
        try {
            when (call) {
                is Foreground -> store.run { appForeground(call.at) }
                is Background -> store.run { appBackground(call.at) }
                is Count -> store.run { countStat(call.metric.wire, call.kind?.wire, call.refId, call.at) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // A ref id the store refuses (not [A-Za-z0-9_-]{1,64}) is logged and left out.
            log("insights: $call not recorded ($e)")
        }
        when (call) {
            is Foreground -> scope.launch { sendNow() }
            is Background -> sendInBackground()
            is Count -> Unit
        }
    }
}
