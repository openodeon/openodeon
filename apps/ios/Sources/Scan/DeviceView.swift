import OpenodeonCore
import SwiftUI

/// This scanner: its name, profile, edition, expiry, last sync and queue, where the app's source is
/// published, and "Unpair and erase".
struct DeviceView: View {
    /// openodeon's repository: where the source of the release this app names is published
    /// (LICENSE-APP-STORE).
    static let sourceCodeURL = URL(string: "https://github.com/openodeon/openodeon")!

    let model: ScanModel
    @Environment(\.strings) private var t
    @Environment(\.dismiss) private var dismiss
    @State private var confirming = false

    var body: some View {
        List {
            if let device = model.device {
                Section {
                    row(t("app.scan.device.name"), device.name)
                    if let gate = device.gate { row(t("app.scan.device.gate"), gate) }
                    row(t("app.scan.device.profile"), device.profile == .names ? t("app.scan.device.profile.names") : t("app.scan.device.profile.gate"))
                    if let edition = model.edition {
                        row(t("app.scan.device.edition"), editionText(edition))
                    }
                    if let expires = model.status?.expiresAtMs {
                        row(t("app.scan.device.expires"), ScanText.time(expires, t, timeZone: model.timeZone))
                    }
                    row(t("app.scan.device.lastSync"), model.status?.lastSyncAtMs.map { ScanText.time($0, t, timeZone: model.timeZone, withSeconds: true) } ?? t("app.scan.device.never"))
                    row(t("app.scan.device.queued"), "\(model.status?.queued ?? 0)")
                    row(t("app.scan.device.version"), version)
                }
            }
            Section {
                Link(destination: Self.sourceCodeURL) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t("app.settings.sourceCode"))
                            .foregroundStyle(Color.primary)
                        Text(t("app.settings.sourceCode.detail", ("version", version)))
                            .font(.footnote)
                            .foregroundStyle(Color.secondary)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("scan.sourceCode")
            }
            Section {
                if confirming {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(t("app.scan.unpair.warning"))
                        if let queued = model.status?.queued, queued > 0 {
                            Text(t.plural("app.scan.unpair.lost", Int(queued)))
                                .fontWeight(.semibold)
                                .foregroundStyle(.red)
                        }
                        Button(role: .destructive) {
                            Task {
                                await model.unpairAndErase()
                                dismiss()
                            }
                        } label: {
                            Text(t("app.scan.unpair.confirm"))
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.red)
                        .accessibilityIdentifier("scan.unpair.confirm")
                        Button(t("app.scan.cancel")) { confirming = false }
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .padding(.vertical, 6)
                } else {
                    Button(role: .destructive) {
                        confirming = true
                    } label: {
                        Label(t("app.scan.unpair"), systemImage: "trash")
                            .foregroundStyle(.red)
                            .frame(minHeight: 44)
                    }
                    .accessibilityIdentifier("scan.unpair")
                }
            }
        }
        .navigationTitle(t("app.scan.device.title"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(t("app.scan.done")) { dismiss() }
            }
        }
    }

    private var version: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
    }

    private func row(_ label: String, _ value: String) -> some View {
        LabeledContent(label, value: value)
            .frame(minHeight: 32)
    }

    /// The edition's days as the lists name a day (`Thursday 8 July – Sunday 11 July`).
    private func editionText(_ e: ScanEdition) -> String {
        guard let from = e.startsOn else { return e.timeZone }
        let first = ScanText.dayLabel(from, locale: t.locale)
        guard let to = e.endsOn, to != from else { return first }
        return "\(first) – \(ScanText.dayLabel(to, locale: t.locale))" // i18n-ignore
    }
}
