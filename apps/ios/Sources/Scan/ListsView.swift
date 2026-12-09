import OpenodeonCore
import SwiftUI

/// The device's check-in lists, under the header; one is picked to scan.
struct ListsView: View {
    let model: ScanModel
    @Environment(\.strings) private var t
    @State private var deviceOpen = false

    var body: some View {
        List {
            Section {
                StatusHeader(model: model)
            }
            Section(t("app.scan.lists.title")) {
                if model.lists.isEmpty {
                    Text(model.syncing ? t("app.scan.lists.syncing") : t("app.scan.lists.empty"))
                        .foregroundStyle(.secondary)
                        .padding(.vertical, 8)
                }
                ForEach(model.lists, id: \.id) { list in
                    NavigationLink(value: list.id) {
                        ListRow(list: list, timeZone: model.timeZone)
                    }
                    .accessibilityIdentifier("scan.list.\(list.id)")
                }
            }
        }
        .accessibilityIdentifier("scan.lists")
        .navigationTitle(t("app.scan.title"))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.sync() }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    deviceOpen = true
                } label: {
                    Image(systemName: "gearshape")
                        .frame(minWidth: 44, minHeight: 44)
                }
                .accessibilityLabel(t("app.scan.device.title"))
                .accessibilityIdentifier("scan.device.open")
            }
        }
        .navigationDestination(for: String.self) { id in
            ScannerView(model: model, listId: id)
        }
        .sheet(isPresented: $deviceOpen) {
            NavigationStack { DeviceView(model: model) }
        }
    }
}

extension ScanModel {
    /// The edition's time zone, for list and session times.
    var timeZone: TimeZone { edition.flatMap { TimeZone(identifier: $0.timeZone) } ?? .current }
}

struct ListRow: View {
    let list: ScanList
    let timeZone: TimeZone
    @Environment(\.strings) private var t

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let _ = context.date
            let now = ScanText.nowMs
            VStack(alignment: .leading, spacing: 6) {
                Text(ScanText.listTitle(list, t))
                    .font(.headline)
                if let when = when {
                    Text(when)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                if let place = list.placeName {
                    Text(place)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                HStack(spacing: 8) {
                    switch ScanText.window(list, now: now) {
                    case .open: Tag(text: t("app.scan.list.open"), symbol: "door.left.hand.open", color: ScanPalette.okText)
                    case .notYet: Tag(text: t("app.scan.list.notYet"), symbol: "hourglass", color: ScanPalette.warningText)
                    case .closed: Tag(text: t("app.scan.list.closed"), symbol: "door.left.hand.closed", color: .secondary)
                    case .none: EmptyView()
                    }
                    if list.fastMode { Tag(text: t("app.scan.list.fast"), symbol: "bolt.fill", color: .purple) }
                    if list.sessionCancelled { Tag(text: t("app.scan.list.cancelled"), symbol: "xmark.circle", color: .red) }
                }
            }
            .padding(.vertical, 6)
        }
    }

    /// The session's time, else the list's window.
    private var when: String? {
        if let start = list.sessionStartsAtMs {
            let from = ScanText.time(start, t, timeZone: timeZone)
            guard let end = list.sessionEndsAtMs else { return from }
            return "\(from) – \(ScanText.time(end, t, timeZone: timeZone))" // i18n-ignore
        }
        if case let .day(day) = list.admits, list.name != nil { return day }
        if let from = list.validFromMs, let until = list.validUntilMs {
            return "\(ScanText.time(from, t, timeZone: timeZone)) – \(ScanText.time(until, t, timeZone: timeZone))" // i18n-ignore
        }
        return nil
    }
}

struct Tag: View {
    let text: String
    let symbol: String
    let color: Color

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: symbol).accessibilityHidden(true)
            Text(text)
        }
            .font(.caption.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .overlay(Capsule().strokeBorder(color, lineWidth: 1))
    }
}

/// Device name and gate, the connection ("Offline, synced 3 min ago"), what waits for upload, and
/// sync now.
struct StatusHeader: View {
    let model: ScanModel
    var compact = false
    @Environment(\.strings) private var t

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let _ = context.date
            let now = ScanText.nowMs
            VStack(alignment: .leading, spacing: 10) {
                if !compact, let device = model.device {
                    HStack {
                        Image(systemName: "iphone.gen3")
                            .accessibilityHidden(true)
                        Text(device.gate.map { "\(device.name) · \($0)" } ?? device.name) // i18n-ignore
                            .font(.headline)
                    }
                }
                HStack(alignment: .center, spacing: 10) {
                    if let status = model.status {
                        badge(status, now: now)
                    }
                    Spacer(minLength: 0)
                    Button {
                        Task { await model.sync() }
                    } label: {
                        HStack(spacing: 6) {
                            if model.syncing {
                                ProgressView()
                            } else {
                                Image(systemName: "arrow.triangle.2.circlepath")
                            }
                            Text(t("app.scan.sync"))
                        }
                        .frame(minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .disabled(model.syncing)
                    .accessibilityIdentifier("scan.sync")
                }
                if let queued = model.status?.queued, queued > 0 {
                    Label(t.plural("app.scan.status.queued", Int(queued)), systemImage: "tray.and.arrow.up")
                        .font(.subheadline)
                        .accessibilityIdentifier("scan.queued")
                }
                if let problem = model.syncProblem {
                    Label(problemText(problem), systemImage: "exclamationmark.triangle")
                        .font(.subheadline)
                        .foregroundStyle(ScanPalette.warningText)
                }
            }
        }
    }

    private func badge(_ status: ScanStatus, now: Int64) -> some View {
        let online = status.connectivity == .online
        return Label(ScanText.connectivity(status, now: now, t), systemImage: online ? "wifi" : "wifi.slash")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(online ? ScanPalette.okText : ScanPalette.warningText)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background((online ? ScanPalette.ok : ScanPalette.attention).opacity(0.18), in: Capsule())
            .accessibilityIdentifier("scan.status")
    }

    private func problemText(_ p: SyncProblem) -> String {
        switch p {
        case .unreachable: t("app.scan.sync.unreachable")
        case .suspended: t("app.scan.suspended")
        case .failed: t("app.scan.sync.failed")
        }
    }
}
