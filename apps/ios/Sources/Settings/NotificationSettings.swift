import SwiftUI
import UIKit

/// Notifications in settings: the permission's state with what to do about it, and the reminder
/// lead time.
struct NotificationsSection: View {
    @Bindable var model: AppModel
    let push: PushCenter
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.openURL) private var openURL

    var body: some View {
        RowGroup(footer: footer, dividerInset: RowIcon.dividerInset) {
            GroupRow(t("app.push.title"), systemImage: "bell") {
                switch push.authorization {
                case .notDetermined:
                    Button(t("app.push.turnOn")) { Task { await model.requestNotifications() } }
                        .font(theme.font(.body, .semibold))
                        .foregroundStyle(theme.colors.primaryText)
                        .accessibilityIdentifier("settings.push.turnOn")
                case .denied:
                    RowValue(t("app.push.status.off"))
                default:
                    RowValue(t("app.push.status.on"))
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("settings.push")
            if push.authorization == .denied {
                Button {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                } label: {
                    GroupRow(t("app.push.openSettings"), titleColor: theme.colors.primaryText) { RowChevron() }
                }
                .buttonStyle(RowButtonStyle())
                .accessibilityIdentifier("settings.push.openSettings")
            }
            GroupRow(t("app.reminders.leadTime"), systemImage: "alarm") {
                RowMenu(selection: Binding(get: { model.reminders.leadMinutes }, set: { model.reminders.setLead($0) }),
                        label: t("app.reminders.leadTime"), value: leadLabel(model.reminders.leadMinutes)) {
                    ForEach(Reminders.leadOptions, id: \.self) { minutes in
                        Text(leadLabel(minutes)).tag(minutes)
                    }
                }
                .accessibilityIdentifier("settings.reminders")
            }
        }
    }

    private func leadLabel(_ minutes: Int) -> String {
        minutes == 0 ? t("app.reminders.off") : t.plural("app.reminders.minutesBefore", minutes)
    }

    private var footer: String {
        push.authorization == .denied ? t("app.push.denied.hint") : t("app.reminders.hint")
    }
}

/// Privacy in settings: the switch of the usage counters when the event lets the person choose,
/// and deleting what the event's server holds about this install. The footer says
/// what the server keeps, and what the counters are whenever the event counts.
struct PrivacySection: View {
    let model: AppModel
    let devices: DeviceRegistration?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @State private var confirming = false
    @State private var working = false
    @State private var failed = false

    var body: some View {
        RowGroup(header: t("app.privacy.title"), footer: footer) {
            if let measurement = model.measurement, measurement.switchShown {
                Toggle(isOn: Binding(get: { measurement.switchOn }, set: { on in Task { await model.setMeasurement(on) } })) {
                    Text(t("app.measurement.switch")).font(theme.font(.body)).foregroundStyle(theme.colors.text)
                }
                .tint(theme.colors.primary)
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
                .frame(minHeight: 48)
                .accessibilityIdentifier("settings.measurement")
            }
            if let devices {
                deviceRows(devices)
            }
        }
    }

    @ViewBuilder private func deviceRows(_ devices: DeviceRegistration) -> some View {
        if devices.status == .deleted {
            Button {
                Task { try? await model.resumeRemoteSync() }
            } label: {
                GroupRow(t("app.privacy.resume"), titleColor: theme.colors.primaryText)
            }
            .buttonStyle(RowButtonStyle())
            .accessibilityIdentifier("settings.privacy.resume")
        } else {
            Button { confirming = true } label: {
                GroupRow(t("app.privacy.delete.title"), titleColor: .red) {
                    if working { ProgressView() }
                }
            }
            .buttonStyle(RowButtonStyle())
            .disabled(working)
            .accessibilityIdentifier("settings.privacy.delete")
            .confirmationDialog(t("app.privacy.delete.title"), isPresented: $confirming, titleVisibility: .visible) {
                Button(t("app.privacy.delete.confirm"), role: .destructive) { delete() }
            } message: {
                Text(t("app.privacy.delete.message"))
            }
        }
    }

    private var footer: String {
        var out: [String] = []
        if let devices {
            out.append(failed ? t("app.privacy.delete.failed") : devices.status == .deleted ? t("app.privacy.delete.done") : t("app.privacy.hint"))
        }
        if let setting = model.measurement?.setting, setting != "off" { out.append(t("app.privacy.measurement")) }
        return out.joined(separator: " ")
    }

    private func delete() {
        working = true
        failed = false
        Task {
            do {
                try await model.deleteRemoteData()
            } catch {
                failed = true
            }
            working = false
        }
    }
}

/// The question of an event set to `ask`, at first launch: whether the app may count
/// this phone's use in the event's statistics. It stays until answered; settings can change it.
struct MeasurementAskSheet: View {
    let answer: (Bool) -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "chart.bar")
                .font(.system(size: 44, weight: .semibold))
                .foregroundStyle(theme.colors.primaryIcon)
                .accessibilityHidden(true)
            VStack(spacing: 8) {
                Text(t("app.measurement.ask.title")).font(theme.font(.title2, .bold)).foregroundStyle(theme.colors.text).multilineTextAlignment(.center)
                Text(t("app.measurement.ask.body")).font(theme.font(.body)).foregroundStyle(theme.colors.muted).multilineTextAlignment(.center)
            }
            VStack(spacing: 10) {
                Button { answer(true) } label: {
                    Text(t("app.measurement.ask.yes")).frame(maxWidth: .infinity)
                }
                .primaryProminentButton()
                .controlSize(.large)
                .accessibilityIdentifier("measurement.ask.yes")
                Button(t("app.measurement.ask.no")) { answer(false) }
                    .controlSize(.large)
                    .accessibilityIdentifier("measurement.ask.no")
            }
        }
        .padding(24)
        .tint(theme.colors.primaryText)
        .presentationDetents([.medium])
        .presentationBackground(theme.colors.background)
        .interactiveDismissDisabled()
    }
}

/// Why the app would like to notify, before the system asks (`NotificationAsk`). Once the
/// system's prompt cannot show any more, the same sheet leads to the system's settings.
struct PushPromptSheet: View {
    let sheet: NotificationAsk.Sheet
    let allow: () -> Void
    let later: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "bell.badge")
                .font(.system(size: 44, weight: .semibold))
                .foregroundStyle(theme.colors.primaryIcon)
                .accessibilityHidden(true)
            VStack(spacing: 8) {
                Text(t("app.push.prompt.title")).font(theme.font(.title2, .bold)).foregroundStyle(theme.colors.text).multilineTextAlignment(.center)
                Text(t(sheet == .ask ? "app.push.prompt.body" : "app.push.prompt.blocked")).font(theme.font(.body)).foregroundStyle(theme.colors.muted).multilineTextAlignment(.center)
            }
            VStack(spacing: 10) {
                Button(action: allow) {
                    Text(t(sheet == .ask ? "app.push.prompt.allow" : "app.push.openSettings")).frame(maxWidth: .infinity)
                }
                .primaryProminentButton()
                .controlSize(.large)
                .accessibilityIdentifier("push.prompt.allow")
                Button(t("app.push.prompt.later"), action: later)
                    .controlSize(.large)
                    .accessibilityIdentifier("push.prompt.later")
            }
        }
        .padding(24)
        .tint(theme.colors.primaryText)
        .presentationDetents([.medium])
        .presentationBackground(theme.colors.background)
    }
}

/// What a screen needs to say that notifications are off and to turn them on; nil while they are
/// on or the app has none (a preview).
struct NotificationsOff {
    /// The system's prompt cannot show any more: the button leads to the system's settings.
    let blocked: Bool
    let turnOn: () -> Void
}

extension EnvironmentValues {
    @Entry var notificationsOff: NotificationsOff? = nil
}

/// While notifications are off, at the top of the favorites and of My tickets: what the person
/// misses there, and the button that turns them on.
struct NotificationsOffRow: View {
    /// What notifications bring on this screen.
    let message: String
    @Environment(\.notificationsOff) private var off
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        if let off {
            HStack(alignment: .center, spacing: 12) {
                Image(systemName: "bell.slash")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(theme.colors.primaryIcon)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(t("app.push.off.title")).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.text)
                    Text(message).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button(t(off.blocked ? "app.push.openSettings" : "app.push.turnOn"), action: off.turnOn)
                    .font(theme.font(.subheadline, .semibold))
                    .foregroundStyle(theme.colors.primaryText)
                    .accessibilityIdentifier("push.off.turnOn")
            }
            .padding(14)
            .odeonCard()
            .padding(.horizontal, theme.margin)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("push.off")
        }
    }
}
