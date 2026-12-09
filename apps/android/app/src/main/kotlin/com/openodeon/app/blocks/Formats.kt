package com.openodeon.app.blocks

import android.icu.text.DateIntervalFormat
import android.icu.text.ListFormatter
import android.icu.text.MeasureFormat
import android.icu.util.DateInterval
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.icu.util.TimeZone
import android.text.format.DateFormat
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Currency
import java.util.Locale

/**
 * Dates and times as the content locale writes them, in [zone]: the event's (venue time). Session
 * days follow the festival day rule: a festival day starts at the event's `dayStartsAt`, so a set at
 * 00:30 belongs to the evening before. The Rust core applies that rule.
 */
class Formats(
    val locale: Locale,
    val zone: ZoneId,
    val use24h: Boolean,
    dayStartsAt: String?,
    /** False in another edition than the snapshot's: nothing of it is "on now" or "over today". */
    private val current: Boolean = true,
    /**
     * A venue's current time: its programme runs from year to year, so a day label names any
     * other year than that of this instant's festival day. Null for a dated event, whose day
     * labels never name their year.
     */
    venueNow: Instant? = null,
) {
    private val dayStartsAt: String = dayStartsAt ?: "00:00"
    private val labelYear: Int? = venueNow?.let { festivalDay(it).year }

    /** The locale's pattern for a skeleton; a fixed one where the platform has none (the plain JVM). */
    private fun pattern(skeleton: String): DateTimeFormatter {
        val best: String? = runCatching { DateFormat.getBestDateTimePattern(locale, skeleton) }.getOrNull()
        return DateTimeFormatter.ofPattern(best ?: FALLBACK.getValue(skeleton), locale)
    }

    private val timeFormat = pattern(if (use24h) "Hm" else "hm")
    private val dayFormat = pattern("EEEEdMMMM")
    private val yearDayFormat = pattern("yEEEEdMMMM")
    private val shortDayFormat = pattern("EEEdMMM")
    private val yearShortDayFormat = pattern("yEEEdMMM")
    private val weekdayFormat = pattern("EEE")
    // CLDR writes "15 Sun" for American English alone; "Sun 15" as the rest of English (and iOS) do.
    private val weekdayDayFormat = if (locale.language == "en") DateTimeFormatter.ofPattern("EEE d", locale) else pattern("EEEd")
    private val monthDayFormat = pattern("MMMd")
    private val hourFormat = pattern(if (use24h) "H" else "h")
    private val dateFormat = pattern("yMMMd")
    private val dateTimeFormat = pattern(if (use24h) "yMMMdHm" else "yMMMdhm")

    fun parse(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() }

    fun time(instant: Instant): String = timeFormat.format(instant.atZone(zone))

    fun time(iso: String?): String = parse(iso)?.let(::time).orEmpty()

    /** "21:00 – 23:00", or the start alone without an end. */
    fun range(start: String?, end: String?): String {
        val s = parse(start) ?: return ""
        val e = parse(end) ?: return time(s)
        return "${time(s)} – ${time(e)}"
    }

    /** The festival day of an instant, from the Rust core. An event it cannot read gives the UTC date. */
    fun festivalDay(instant: Instant): LocalDate =
        runCatching { LocalDate.parse(com.openodeon.core.festivalDay(instant.toEpochMilli(), zone.id, dayStartsAt)) }
            .getOrElse { instant.atZone(ZoneOffset.UTC).toLocalDate() }

    /** A session's festival day: from its start, else its `day`. */
    fun sessionDay(startsAt: String?, day: String?): LocalDate? =
        parse(startsAt)?.let(::festivalDay) ?: day?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

    /** "Saturday 28 November", and "Saturday 28 November 2027" for a venue's day of another year. */
    fun dayLabel(day: LocalDate): String =
        (if (labelYear != null && day.year != labelYear) yearDayFormat else dayFormat).format(day).replaceFirstChar { it.titlecase(locale) }

    /** "Sat 28 Nov". */
    fun shortDay(day: LocalDate): String = shortDayFormat.format(day)

    /*
     * A ticket's dates, the same on iOS and on the web ticket pages: the date the event's clock
     * shows, in the locale's order, with its year only when it is not this year on the event's
     * clock ([now]). In full where it has room (a ticket's screen), short in a dense row (a sale
     * card, a session's sheet, My tickets' rows, a booking), each with its time after it.
     */

    private fun otherYear(day: LocalDate, now: Instant) = day.year != now.atZone(zone).year

    /** A ticket's day in full: "Saturday 28 November", "Saturday 28 November 2027" in another year. */
    fun ticketDay(day: LocalDate, now: Instant): String =
        (if (otherYear(day, now)) yearDayFormat else dayFormat).format(day).replaceFirstChar { it.titlecase(locale) }

    /** A ticket's day in a dense row: "Sat 28 Nov", "Sat 28 Nov 2027" in another year. */
    fun ticketShortDay(day: LocalDate, now: Instant): String =
        (if (otherYear(day, now)) yearShortDayFormat else shortDayFormat).format(day).replaceFirstChar { it.titlecase(locale) }

    /** A ticket's moment: "Saturday 28 November, 21:00 – 23:00" in full, "Sat 28 Nov · 21:00 – 23:00" short. */
    fun ticketWhen(start: Instant, end: Instant?, now: Instant, short: Boolean): String {
        val day = start.atZone(zone).toLocalDate()
        val time = if (end != null && end.isAfter(start)) "${time(start)} – ${time(end)}" else time(start)
        return if (short) "${ticketShortDay(day, now)} · $time" else "${ticketDay(day, now)}, $time"
    }

    private val monthFormat = DateTimeFormatter.ofPattern("LLLL", locale)
    private val yearMonthFormat = pattern("yMMMM")

    /** "July", and "July 2028" for a venue's month of another year (as [dayLabel] names a day's). */
    fun monthLabel(month: YearMonth): String =
        (if (labelYear != null && month.year != labelYear) yearMonthFormat.format(month.atDay(1)) else monthFormat.format(month))
            .replaceFirstChar { it.titlecase(locale) }

    /** The day of the month, in the locale's digits. */
    fun dayNumber(day: LocalDate): String = NumberFormat.getIntegerInstance(locale).format(day.dayOfMonth)

    /** The narrow weekday of a column of a month's grid: "M". */
    fun narrowWeekday(day: java.time.DayOfWeek): String = day.getDisplayName(java.time.format.TextStyle.NARROW_STANDALONE, locale)

    fun weekday(day: LocalDate): String = weekdayFormat.format(day).replaceFirstChar { it.titlecase(locale) }

    /** "Sun 15": a performance's day in a lineup row. */
    fun weekdayDay(day: LocalDate): String = weekdayDayFormat.format(day)

    /** An event's days: "Jul 11 – 13", or its one day in full. */
    fun dayRange(start: LocalDate, end: LocalDate): String {
        if (start == end) return dayLabel(start)
        fun millis(day: LocalDate) = day.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
        val interval: String? = runCatching {
            val format = DateIntervalFormat.getInstance("MMMd", locale)
            format.timeZone = TimeZone.getTimeZone("UTC")
            format.format(DateInterval(millis(start), millis(end)))
        }.getOrNull()
        // The plain JVM has no ICU intervals.
        return interval ?: "${monthDay(start)} – ${monthDay(end)}"
    }

    /** "Jul 11": under the weekday in the day picker. */
    fun monthDay(day: LocalDate): String = monthDayFormat.format(day)

    /**
     * "4 PM", "16h": an hour of a timetable's ruler. On the 24-hour clock a locale that writes
     * the bare number ("16", "09") gets an "h" after it, so it reads as an hour; one that names
     * the hour itself ("16 h", "16 Uhr") keeps its own.
     */
    fun hour(instant: Instant): String {
        val text = hourFormat.format(instant.atZone(zone))
        return if (text.all(Char::isDigit)) text.trimStart('0').ifEmpty { "0" } + "h" else text
    }

    /** An article's date: "28 Nov 2026". */
    fun date(iso: String?): String = parse(iso)?.let { dateFormat.format(it.atZone(zone)) }.orEmpty()

    /** A calendar date without a time zone (a custom field's `date`): "28 Nov 2026". */
    fun date(day: LocalDate): String = dateFormat.format(day)

    /** An instant with its date (a custom field's `dateTime`): "28 Nov 2026, 21:00". */
    fun dateTime(instant: Instant): String = dateTimeFormat.format(instant.atZone(zone))

    /** A number as the locale writes it: "4.5", "4,5", "1,200". */
    fun number(value: Double): String = NumberFormat.getNumberInstance(locale).format(value)

    fun number(value: Long): String = NumberFormat.getIntegerInstance(locale).format(value)

    /** Names as the locale lists them: "A, B and C", "A, B et C"; joined by commas on the plain JVM. */
    fun list(items: List<String>): String =
        runCatching { ListFormatter.getInstance(locale).format(items) as String? }.getOrNull() ?: items.joinToString(", ")

    fun minutes(start: String?, end: String?): Long? {
        val s = parse(start) ?: return null
        val e = parse(end) ?: return null
        return Duration.between(s, e).toMinutes().takeIf { it > 0 }
    }

    /**
     * A length as the locale abbreviates it: "45 min", "1 hr 15 min", "6 hr" in English, "1 h 15 min"
     * in Spanish. Each unit is the platform's short form; the units are joined by a space.
     */
    fun duration(minutes: Long): String = length(minutes, spoken = false)

    /** A length in full words, for TalkBack: "1 hour, 15 minutes". */
    fun spokenDuration(minutes: Long): String = length(minutes, spoken = true)

    private val shortUnits: MeasureFormat? by lazy { runCatching { MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT) }.getOrNull() }
    private val wideUnits: MeasureFormat? by lazy { runCatching { MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.WIDE) }.getOrNull() }

    private fun length(minutes: Long, spoken: Boolean): String {
        val h = minutes / 60
        val m = minutes % 60
        // Hours when there are any, minutes when there are any or nothing else.
        val parts = listOfNotNull(h.takeIf { it > 0 }?.let { it to true }, m.takeIf { it > 0 || h == 0L }?.let { it to false })
        // The plain JVM has no ICU units.
        val plain = { parts.joinToString(" ") { (n, hours) -> if (hours) "$n h" else "$n min" } }
        val f = (if (spoken) wideUnits else shortUnits) ?: return plain()
        return runCatching {
            val measures = parts.map { (n, hours) -> Measure(n, if (hours) MeasureUnit.HOUR else MeasureUnit.MINUTE) }
            if (spoken) f.formatMeasures(*measures.toTypedArray()) else measures.joinToString(" ") { f.format(it) }
        }.getOrElse { plain() }
    }

    /** True while [now] is between the start and the end. */
    fun isOn(start: String?, end: String?, now: Instant): Boolean {
        if (!current) return false
        val s = parse(start) ?: return false
        val e = parse(end) ?: return false
        return !now.isBefore(s) && now.isBefore(e)
    }

    /** True once [now] is at or past the end. A session without an end is never over. */
    fun isOver(end: String?, now: Instant): Boolean = parse(end)?.let { !now.isBefore(it) } ?: false

    /** Over, on the current festival day: such a session is dimmed, so what is left of the day stands out. */
    fun isOverToday(start: String?, end: String?, day: String?, now: Instant): Boolean =
        current && isOver(end, now) && sessionDay(start, day) == festivalDay(now)

    /** A price in the block's currency, "Free" for 0 is the caller's. */
    fun price(amount: Double, currency: String?): String {
        val format = runCatching { Currency.getInstance(currency?.uppercase()) }.getOrNull()?.let { c ->
            NumberFormat.getCurrencyInstance(locale).apply {
                this.currency = c
                if (amount % 1.0 == 0.0) maximumFractionDigits = 0
            }
        } ?: NumberFormat.getNumberInstance(locale).apply {
            // Without a currency an amount still reads as money: 129.50, not 129.5.
            if (amount % 1.0 != 0.0) minimumFractionDigits = 2
            maximumFractionDigits = 2
        }
        return format.format(amount)
    }

    companion object {
        private val FALLBACK = mapOf("Hm" to "HH:mm", "hm" to "h:mm a", "EEEEdMMMM" to "EEEE d MMMM", "yEEEEdMMMM" to "EEEE d MMMM y", "EEEdMMM" to "EEE d MMM", "yEEEdMMM" to "EEE d MMM y", "EEE" to "EEE", "EEEd" to "EEE d", "yMMMd" to "d MMM y", "yMMMdHm" to "d MMM y, HH:mm", "yMMMdhm" to "d MMM y, h:mm a", "MMMd" to "d MMM", "H" to "HH", "h" to "h a", "yMMMM" to "LLLL y")

        private data class Key(val locale: Locale, val zone: ZoneId, val use24h: Boolean, val dayStartsAt: String?, val current: Boolean, val venueHour: Long?)

        /** The formats made last, by what they are made from: a list's rows share one, and so its patterns. */
        private val made = object : LinkedHashMap<Key, Formats>(8, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Key, Formats>?) = size > 8
        }

        /**
         * The formats of an environment. Environments that write dates alike share one instance,
         * so making it (a dozen pattern lookups) happens once, not per row. A venue's are made
         * again each hour, as the year its day labels leave out may change.
         */
        fun of(env: BlockEnv): Formats {
            val venueNow = if (env.event?.perpetual == true) env.now() else null
            val key = Key(env.locale, env.zone, env.use24h, env.event?.dayStartsAt, env.shown == null, venueNow?.let { it.epochSecond / 3600 })
            return synchronized(made) {
                made.getOrPut(key) { Formats(env.locale, env.zone, env.use24h, env.event?.dayStartsAt, current = env.shown == null, venueNow = venueNow) }
            }
        }
    }
}
