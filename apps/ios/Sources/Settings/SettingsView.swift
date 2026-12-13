import SwiftUI

/// Settings: favorites, the content language among the event's locales (switching shows that
/// locale's stored content and syncs it) and the clock times are written on, notifications and reminders, privacy (the usage counters' switch, deleting this install's data on the server), and about:
/// the app's version, its content's and where its source is published. Groups of rows on a
/// grouped page, as on the More tab, each header above its group.
struct SettingsView: View {
    /// openodeon's repository: the source openodeon Go names, which has no build manifest.
    static let sourceCodeURL = URL(string: "https://github.com/openodeon/openodeon")!

    /// The release the app is built from and its exact source, as the build's manifest names them
    /// (LICENSE-APP-STORE); openodeon Go, without one, names its own version and the repository.
    private var sourceCode: (release: String, url: URL) {
        if let s = model.manifest.source, let url = URL(string: s.url) { return (s.release, url) }
        return (model.client.version, Self.sourceCodeURL)
    }

    @Bindable var model: AppModel
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions

    var body: some View {
        ScrollView {
            VStack(spacing: theme.spacing(24)) {
                RowGroup(dividerInset: RowIcon.dividerInset) {
                    Button { actions.navigate(.favorites) } label: {
                        GroupRow(t("app.favorites.title"), systemImage: "heart") { RowChevron() }
                    }
                    .buttonStyle(RowButtonStyle())
                    .accessibilityIdentifier("settings.favorites")
                }
                RowGroup(dividerInset: RowIcon.dividerInset) {
                    GroupRow(t("app.settings.language"), systemImage: "globe") {
                        RowMenu(selection: Binding(
                            get: { model.localeOverride ?? "" },
                            set: { value in Task { await model.setLocaleOverride(value.isEmpty ? nil : value) } }
                        ), label: t("app.settings.language"), value: model.localeOverride.map(Self.languageName) ?? t("app.settings.languageDevice")) {
                            Text(t("app.settings.languageDevice")).tag("")
                            ForEach(model.enabledLocales, id: \.self) { tag in
                                Text(Self.languageName(tag)).tag(tag)
                            }
                        }
                        .accessibilityIdentifier("settings.language")
                    }
                    GroupRow(t("app.settings.timeFormat"), systemImage: "clock") {
                        RowMenu(selection: Binding(
                            get: { model.timeFormat },
                            set: { value in Task { await model.setTimeFormat(value) } }
                        ), label: t("app.settings.timeFormat"), value: timeFormatName(model.timeFormat)) {
                            Text(timeFormatName(nil)).tag(TimeFormat?.none)
                            ForEach(TimeFormat.allCases, id: \.self) { format in
                                Text(timeFormatName(format)).tag(TimeFormat?.some(format))
                            }
                        }
                        .accessibilityIdentifier("settings.timeFormat")
                    }
                }
                if let push = model.push {
                    NotificationsSection(model: model, push: push)
                }
                if model.devices != nil || model.measurement?.switchShown == true {
                    PrivacySection(model: model, devices: model.devices)
                }
                RowGroup(header: t("app.settings.about")) {
                    GroupRow(t("app.settings.version")) { RowValue("\(model.client.version) (\(model.client.build))") }
                        .accessibilityElement(children: .combine)
                    if let version = model.app?.version {
                        GroupRow(t("app.settings.appVersion")) { RowValue(String(version)) }
                            .accessibilityElement(children: .combine)
                    }
                    Button { actions.browse(sourceCode.url) } label: {
                        GroupRow(t("app.settings.sourceCode"),
                                 subtitle: t("app.settings.sourceCode.detail", ("version", sourceCode.release))) {
                            RowChevron()
                        }
                    }
                    .buttonStyle(RowButtonStyle())
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isLink)
                    .accessibilityIdentifier("settings.sourceCode")
                }
            }
            .padding(.top, 8)
            .padding(.bottom, 32)
            .readableWidth()
        }
        .scrollIndicators(.hidden)
        .groupedPage()
        .navigationTitle(t("app.settings"))
    }

    private func timeFormatName(_ format: TimeFormat?) -> String {
        switch format {
        case nil: t("app.settings.timeFormat.auto")
        case .h12: t("app.settings.timeFormat.h12")
        case .h24: t("app.settings.timeFormat.h24")
        }
    }

    /// A language in its own language: `Français`, `Deutsch`.
    static func languageName(_ tag: String) -> String {
        let own = Locale(identifier: tag)
        return own.localizedString(forIdentifier: tag).map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? tag
    }
}

/// A picker on a row's trailing side: the chosen option's text, opening a menu of all of them.
/// The label is drawn here, not by a menu-style picker, so it measures as text does: one line
/// when the row has room, wrapping otherwise, with no insets of its own.
struct RowMenu<Value: Hashable, Options: View>: View {
    @Binding var selection: Value
    /// What VoiceOver calls it; the row shows it already.
    let label: String
    /// The chosen option as the row shows it.
    let value: String
    @ViewBuilder var options: () -> Options
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Menu {
            Picker(label, selection: $selection) { options() }
                .pickerStyle(.inline)
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(value).font(theme.font(.body)).multilineTextAlignment(.leading)
                Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).accessibilityHidden(true)
            }
            .foregroundStyle(theme.colors.muted)
            .contentShape(.rect)
        }
        .accessibilityLabel(label)
        .accessibilityValue(value)
    }
}
