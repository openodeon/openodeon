import OpenodeonCore
import SwiftUI

/// Search by name or order code (`names` devices): what the device holds first, the server's when
/// it answers. A match shows its state and earlier scans on the list, and checks in online.
struct SearchView: View {
    let model: ScanModel
    let close: () -> Void
    @Environment(\.strings) private var t
    @State private var query = ""
    @FocusState private var focused: Bool

    var body: some View {
        List {
            Section {
                HStack(spacing: 8) {
                    TextField(t("app.scan.search.placeholder"), text: $query)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focused)
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("scan.search.field")
                    if !query.isEmpty {
                        Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                            .buttonStyle(.plain)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(.rect)
                            .accessibilityLabel(t("app.search.clear"))
                            .accessibilityIdentifier("scan.search.clear")
                    }
                }
            } footer: {
                if query.trimmingCharacters(in: .whitespaces).count >= 2 {
                    Text(model.searchFromServer ? t("app.scan.search.fromServer") : t("app.scan.search.fromDevice"))
                }
            }
            if query.trimmingCharacters(in: .whitespaces).count >= 2, model.searchResults.isEmpty, !model.searching {
                Text(t("app.scan.search.none")).foregroundStyle(.secondary)
            }
            ForEach(model.searchResults, id: \.ticketId) { match in
                MatchRow(match: match, timeZone: model.timeZone) {
                    Task {
                        if await model.checkIn(ticketId: match.ticketId) { close() }
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("scan.search.row.\(match.ticketId)")
            }
        }
        .navigationTitle(t("app.scan.search.title"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(t("app.scan.done")) { close() }
            }
        }
        .task(id: query) {
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            await model.search(query)
        }
        .onAppear { focused = true }
        .onDisappear { model.clearSearch() }
    }
}

struct MatchRow: View {
    let match: ScanTicketMatch
    let timeZone: TimeZone
    let checkIn: () -> Void
    @Environment(\.strings) private var t

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(match.holderName ?? match.orderCode ?? match.ticketId)
                    .font(.headline)
                Spacer()
                if let order = match.orderCode {
                    Text(order).font(.subheadline.monospaced()).foregroundStyle(.secondary)
                }
            }
            if let type = match.typeName {
                Text(type).font(.subheadline)
            }
            if let session = match.sessionTitle {
                Text(session).font(.subheadline).foregroundStyle(.secondary)
            }
            switch match.state {
            case .valid: EmptyView()
            case .cancelled: Tag(text: t("app.scan.outcome.cancelled"), symbol: "xmark.circle", color: .red)
            case .blocked: Tag(text: t("app.scan.outcome.blocked"), symbol: "hand.raised", color: .red)
            }
            if match.scans.isEmpty {
                Text(t("app.scan.search.notScanned")).font(.subheadline).foregroundStyle(.secondary)
            } else {
                ForEach(Array(match.scans.enumerated()), id: \.offset) { _, scan in
                    Label(ScanText.firstScan(scan, t, timeZone: timeZone), systemImage: "clock.arrow.circlepath")
                        .font(.subheadline)
                        .foregroundStyle(ScanPalette.warningText)
                }
            }
            if match.state == .valid {
                Button(action: checkIn) {
                    Text(t("app.scan.checkin"))
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("scan.checkin")
            }
        }
        .padding(.vertical, 6)
    }
}
