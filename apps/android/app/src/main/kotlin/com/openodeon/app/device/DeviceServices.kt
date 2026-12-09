package com.openodeon.app.device

import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.LocaleList
import android.text.format.DateFormat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import com.openodeon.app.AppModel
import com.openodeon.app.R
import com.openodeon.app.blocks.FavoriteKeys
import com.openodeon.app.blocks.Formats
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.push.Notifier
import com.openodeon.app.push.Push
import com.openodeon.app.reminders.ReminderPlan
import com.openodeon.app.reminders.Reminders
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/** What settings and the permission prompt show about notifications, reminders and the server. */
data class DeviceState(
    /** The build has FCM (`:push-fcm`). */
    val pushAvailable: Boolean = false,
    /** Notifications can be shown: the permission and the app's system switch. */
    val notificationsAllowed: Boolean = false,
    /** The permission prompt was shown once; after that only settings ask. */
    val permissionAsked: Boolean = false,
    /** Minutes before a favorite session starts; null: reminders off. */
    val leadMinutes: Int? = ReminderPlan.DEFAULT_LEAD,
    val device: DeviceStatus = DeviceStatus.Unavailable,
    /** The prompt to show now, after a first favorite. */
    val promptNow: Boolean = false,
)

/**
 * Registration, push, reminders and the notification permission, wired to the app model: the
 * profile the server keeps comes from here, kill switches and the content locale are followed,
 * reminders are planned again whenever favorites, content, the language or the lead time change.
 */
@OptIn(FlowPreview::class)
class DeviceServices(
    private val context: Context,
    private val model: AppModel,
    val devices: DeviceSync,
    val push: Push,
    val reminders: Reminders,
    private val notifier: Notifier,
    private val scope: CoroutineScope,
    private val log: (String) -> Unit = {},
) {
    private val _state = MutableStateFlow(DeviceState(pushAvailable = push.available))
    val state: StateFlow<DeviceState> = _state.asStateFlow()

    /** What the server keeps about this install. Without push in this build: no token, notifications off. */
    suspend fun profile(): DeviceProfile {
        val s = model.state.value
        val push = this.push.available
        return DeviceProfile(
            appVersion = model.client.version,
            build = model.client.build,
            locale = s.locale,
            timeZone = ZoneId.systemDefault().id,
            pushToken = if (push) this.push.token.value else null,
            notificationsEnabled = push && notifier.allowed(),
        )
    }

    private val started = java.util.concurrent.atomic.AtomicBoolean(false)

    /** After the model started: settings, channels, FCM, registration, and the followers. Once. */
    suspend fun start() {
        if (!started.compareAndSet(false, true)) return
        val (lead, asked) = model.store.run { setting(Reminders.KEY_LEAD) to setting(KEY_ASKED) }
        _state.update {
            it.copy(
                leadMinutes = leadOf(lead),
                permissionAsked = asked != null,
                notificationsAllowed = notifier.allowed(),
            )
        }
        devices.loadStatus()
        notifier.ensureChannels()
        push.install()
        scope.launch { devices.status.collect { d -> _state.update { it.copy(device = d) } } }
        scope.launch { push.fetchToken() }
        devices.start()
        // The locale (the server's text language) changes the profile.
        scope.launch {
            model.state.map { it.locale }
                .distinctUntilChanged()
                .drop(1)
                .collect {
                    notifier.ensureChannels()
                    push.fetchToken()
                    devices.request()
                }
        }
        scope.launch {
            combine(model.state, _state.map { it.leadMinutes }.distinctUntilChanged()) { s, lead ->
                ReminderKey(s.ready, s.favorites, s.content, s.locale, s.eventZone, s.use24h, lead)
            }
                .distinctUntilChanged()
                .debounce(300)
                .collectLatest { replanReminders(it) }
        }
        model.onFavoriteToggled = { _, favorite ->
            devices.favoriteChanged()
            if (favorite && shouldAsk()) _state.update { it.copy(promptNow = true) }
        }
    }

    private data class ReminderKey(
        val ready: Boolean,
        val favorites: Set<String>,
        // The content read for the locale: a new object whenever the model re-reads the store.
        val content: com.openodeon.app.content.ContentSource,
        val locale: String,
        val zone: java.time.ZoneId,
        /** The clock picked in settings: a reminder says its time on it. */
        val use24h: Boolean?,
        val lead: Int?,
    )

    private suspend fun replanReminders(key: ReminderKey) {
        if (!key.ready) return
        val s = model.state.value
        val lead = key.lead
        val ids = FavoriteKeys.idsOf("session", key.favorites)
        val sessions = if (lead == null || ids.isEmpty()) emptyList() else model.store.run { key.content.items("sessions", ids) }.decodeEach(ItemTypes.sessions)
        val localized = localized(s.locale)
        val formats = Formats(Locale.forLanguageTag(s.locale), s.eventZone, key.use24h ?: DateFormat.is24HourFormat(context), s.snapshot?.event?.dayStartsAt)
        val wanted = ReminderPlan.plan(sessions, ids.toSet(), Instant.now(), lead) { session, start ->
            val time = formats.time(start)
            val place = session.placeId?.let { s.lookups.places[it]?.name }
            if (place != null) localized.getString(R.string.app_reminders_body_place, time, place) else localized.getString(R.string.app_reminders_body, time)
        }
        reminders.update(wanted)
    }

    private fun localized(tag: String): Context {
        val config = Configuration(context.resources.configuration).apply { setLocales(LocaleList.forLanguageTags(tag)) }
        return context.createConfigurationContext(config)
    }

    fun onForeground() {
        refreshPermission()
        devices.request()
    }

    fun onNetworkAvailable() = devices.onNetworkAvailable()

    /** The permission may have changed in system settings: show it and tell the server. */
    fun refreshPermission() {
        val allowed = notifier.allowed()
        if (allowed == _state.value.notificationsAllowed) return
        _state.update { it.copy(notificationsAllowed = allowed) }
        devices.request()
    }

    /** Whether a first favorite should explain and ask for the notification permission. */
    private fun shouldAsk(): Boolean {
        val s = _state.value
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || s.permissionAsked || notifier.permissionGranted()) return false
        return push.available || s.leadMinutes != null
    }

    /** The prompt was answered (or dismissed); [granted] is the permission's result, if asked. */
    suspend fun promptDone(granted: Boolean?) {
        model.store.run { setSetting(KEY_ASKED, "1") }
        _state.update { it.copy(promptNow = false, permissionAsked = true) }
        if (granted != null) refreshPermission()
    }

    suspend fun setLeadMinutes(minutes: Int?) {
        model.store.run { setSetting(Reminders.KEY_LEAD, minutes?.toString() ?: OFF) }
        _state.update { it.copy(leadMinutes = minutes) }
    }

    /** After a deletion: what else of the install is forgotten here (My tickets' verified address). */
    var onDataDeleted: suspend () -> Unit = {}

    /** "Delete my data on this event's server". False when the server could not be reached. */
    suspend fun deleteData(): Boolean = runCatching { devices.deleteData() }
        .onFailure { log("delete failed: $it") }
        .onSuccess { onDataDeleted() }
        .isSuccess

    /** A message as FCM's bridge hands it over; the debug build's test broadcast calls this too. */
    fun onPushMessage(data: Map<String, String>) {
        push.onMessage(data)
    }

    companion object {
        const val KEY_ASKED = "push.permissionAsked"
        private const val OFF = "off"

        fun leadOf(setting: String?): Int? = when (setting) {
            null -> ReminderPlan.DEFAULT_LEAD
            OFF -> null
            else -> setting.toIntOrNull()?.takeIf { it in 1..24 * 60 } ?: ReminderPlan.DEFAULT_LEAD
        }
    }
}
