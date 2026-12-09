import OpenodeonCore
import SwiftUI
import UIKit

/// The continuous scanner of one list: the camera always live, each code decided as it is read,
/// the result over the camera. Torch, the offline switch, undo, counts and (on a `names` device)
/// search around it.
struct ScannerView: View {
    let model: ScanModel
    let listId: String
    @Environment(\.strings) private var t
    @Environment(\.scanDebugInput) private var debugInput
    @State private var torch = false
    @State private var searchOpen = false
    @State private var recentOpen = false
    @State private var debugCode = ""

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            CameraGate {
                QRCameraView(torch: torch) { code in
                    Task { await model.scan(code) }
                }
            }
            .ignoresSafeArea()
            .accessibilityElement(children: .contain)
            .accessibilityLabel(t("app.scan.scanner.hint"))
            .accessibilityIdentifier("scan.scanner")

            VStack(spacing: 12) {
                top
                Spacer(minLength: 0)
                if debugInput { debugField }
                if let notice = model.notice {
                    Text(noticeText(notice))
                        .font(.headline)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .foregroundStyle(.black)
                        .background(Color.white, in: Capsule())
                        .accessibilityIdentifier("scan.notice")
                }
                controls
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
            // Over the camera: light on dark whatever the phone's appearance.
            .environment(\.colorScheme, .dark)

            if let shown = model.result {
                ResultOverlay(shown: shown, timeZone: model.timeZone) { model.dismissResult() }
                    .transition(.opacity)
                    .id(shown.id)
            }
        }
        .animation(.easeOut(duration: 0.12), value: model.result?.id)
        .navigationTitle(model.list.map { ScanText.listTitle($0, t) } ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(.dark, for: .navigationBar)
        .onAppear {
            model.listId = listId
            UIApplication.shared.isIdleTimerDisabled = true
            Task { await model.refreshCounts() }
        }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            torch = false
            model.dismissResult()
        }
        .sheet(isPresented: $searchOpen) {
            NavigationStack { SearchView(model: model) { searchOpen = false } }
        }
        .sheet(isPresented: $recentOpen) {
            NavigationStack { RecentScansView(model: model) }
                .presentationDetents([.medium, .large])
        }
    }

    private var top: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                countsView
                Spacer(minLength: 0)
            }
            StatusHeader(model: model, compact: true)
        }
        .padding(12)
        .background(Color.black.opacity(0.72), in: .rect(cornerRadius: 16))
    }

    private var countsView: some View {
        let text: String = {
            guard let c = model.counts else { return t("app.scan.counts.none") }
            if let expected = c.expected {
                return t("app.scan.counts.of", ("admitted", "\(c.admitted)"), ("expected", "\(expected)"))
            }
            return t("app.scan.counts.admitted", ("admitted", "\(c.admitted)"))
        }()
        return Label(text, systemImage: "person.2.fill")
            .font(.title3.weight(.bold))
            .accessibilityIdentifier("scan.counts")
    }

    private var controls: some View {
        HStack(spacing: 10) {
            ControlButton(symbol: torch ? "flashlight.on.fill" : "flashlight.off.fill", label: t("app.scan.torch"), on: torch) {
                torch.toggle()
            }
            .accessibilityIdentifier("scan.torch")
            ControlButton(symbol: model.manualOffline ? "icloud.slash.fill" : "icloud", label: t("app.scan.offline"), on: model.manualOffline) {
                let off = !model.manualOffline
                Task { await model.setOffline(off) }
            }
            .accessibilityIdentifier("scan.offline")
            ControlButton(symbol: "arrow.uturn.backward", label: t("app.scan.undo"), on: false) {
                Task { await model.undoLast() }
            }
            .disabled(model.undoable.isEmpty)
            .accessibilityIdentifier("scan.undo")
            ControlButton(symbol: "clock.arrow.circlepath", label: t("app.scan.undo.recent"), on: false) {
                recentOpen = true
            }
            .accessibilityIdentifier("scan.recent")
            if model.device?.profile == .names {
                ControlButton(symbol: "magnifyingglass", label: t("app.scan.search.open"), on: false) {
                    searchOpen = true
                }
                .accessibilityIdentifier("scan.search.open")
            }
        }
    }

    private var debugField: some View {
        HStack {
            TextField(text: $debugCode) { Text(verbatim: "Debug: code text") } // i18n-ignore
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .font(.caption.monospaced())
                .submitLabel(.go)
                .onSubmit {
                    let code = debugCode
                    debugCode = ""
                    Task { await model.scan(code) }
                }
                .accessibilityIdentifier("scan.debug.code")
        }
        .padding(10)
        .background(Color.black.opacity(0.72), in: .rect(cornerRadius: 10))
    }

    private func noticeText(_ n: ScanNotice) -> String {
        switch n {
        case let .undo(result):
            switch result {
            case .undone: t("app.scan.undo.undone")
            case .queued: t("app.scan.undo.queued")
            case .alreadyUndone: t("app.scan.undo.alreadyUndone")
            case .notFound: t("app.scan.undo.notFound")
            case .tooLate: t("app.scan.undo.tooLate")
            }
        case .nothingToUndo: t("app.scan.undo.nothing")
        case .needsConnection: t("app.scan.checkin.needsConnection")
        case .failed: t("app.scan.failed")
        }
    }
}

/// A round control under the camera: icon and words, 44 points at least.
struct ControlButton: View {
    let symbol: String
    let label: String
    let on: Bool
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: symbol)
                    .font(.title2)
                Text(label)
                    .font(.caption2.weight(.semibold))
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, minHeight: 60)
            .padding(.vertical, 6)
            .foregroundStyle(on ? Color.black : Color.white)
            .background(on ? Color.yellow : Color.black.opacity(0.72), in: .rect(cornerRadius: 14))
            .opacity(enabled ? 1 : 0.45)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A result over the camera: colour, icon and words, never colour alone. A result with a check to
/// make (`checkInText`) stays until dismissed; the others clear by themselves.
struct ResultOverlay: View {
    let shown: ShownResult
    let timeZone: TimeZone
    let dismiss: () -> Void
    @Environment(\.strings) private var t
    @ScaledMetric(relativeTo: .largeTitle) private var titleSize: CGFloat = 46
    @ScaledMetric(relativeTo: .largeTitle) private var iconSize: CGFloat = 88

    var body: some View {
        let r = shown.result
        let tone = shown.tone
        let fg = ScanPalette.foreground(tone)
        ZStack {
            ScanPalette.background(tone).ignoresSafeArea()
            ScrollView {
                VStack(spacing: 14) {
                    Image(systemName: ScanPalette.symbol(tone))
                        .font(.system(size: iconSize, weight: .bold))
                        .accessibilityHidden(true)
                    Text(ScanText.outcome(r.outcome, t))
                        .font(.system(size: titleSize, weight: .black))
                        .multilineTextAlignment(.center)
                        .minimumScaleFactor(0.6)
                        .accessibilityIdentifier("scan.result.outcome")
                    if let advice = ScanText.advice(r.outcome, t) {
                        Text(advice)
                            .font(.title3.weight(.semibold))
                            .multilineTextAlignment(.center)
                    }
                    if let text = shown.checkInText {
                        VStack(spacing: 6) {
                            Label(t("app.scan.result.checkTitle"), systemImage: "hand.raised.fill")
                                .font(.headline)
                            Text(text)
                                .font(.title.weight(.bold))
                                .multilineTextAlignment(.center)
                        }
                        .foregroundStyle(.black)
                        .padding(18)
                        .frame(maxWidth: .infinity)
                        .background(Color.white, in: .rect(cornerRadius: 18))
                    }
                    VStack(spacing: 6) {
                        if let holder = r.holderName {
                            Text(holder).font(.title2.weight(.bold))
                        }
                        if let type = r.typeName {
                            Text(type).font(.title3.weight(.semibold))
                        }
                        if let session = r.sessionTitle {
                            Text(session).font(.body)
                        }
                        if let order = r.orderCode {
                            Text(order).font(.body.monospaced())
                        }
                        if let first = r.firstScan {
                            Label(ScanText.firstScan(first, t, timeZone: timeZone), systemImage: "clock.arrow.circlepath")
                                .font(.title3.weight(.semibold))
                                .multilineTextAlignment(.center)
                        }
                        if case .device = r.decidedBy {
                            Label(r.queued ? t("app.scan.result.queued") : t("app.scan.result.onDevice"), systemImage: "iphone")
                                .font(.subheadline.weight(.semibold))
                                .padding(.top, 4)
                        }
                    }
                    .multilineTextAlignment(.center)
                    Button(action: dismiss) {
                        Text(shown.sticky ? t("app.scan.result.checked") : t("app.scan.result.next"))
                            .font(.title3.weight(.bold))
                            .frame(maxWidth: .infinity, minHeight: 56)
                            .foregroundStyle(tone == .attention ? Color.white : Color.black)
                            .background(tone == .attention ? Color.black : Color.white, in: .rect(cornerRadius: 16))
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 10)
                    .accessibilityIdentifier("scan.result.dismiss")
                }
                .foregroundStyle(fg)
                .padding(24)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .contentShape(.rect)
        .onTapGesture { if !shown.sticky { dismiss() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("scan.result")
    }
}

/// The device's own scans that may still be undone (15 minutes), newest first.
struct RecentScansView: View {
    let model: ScanModel
    @Environment(\.strings) private var t
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            if model.undoable.isEmpty {
                Text(t("app.scan.undo.nothing")).foregroundStyle(.secondary)
            }
            ForEach(model.undoable, id: \.nonce) { scan in
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(ScanText.time(scan.atMs, t, timeZone: model.timeZone, withSeconds: true))
                            .font(.headline)
                        if let list = model.lists.first(where: { $0.id == scan.listId }) {
                            Text(ScanText.listTitle(list, t)).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    Button(t("app.scan.undo.one")) {
                        Task { await model.undo(nonce: scan.nonce) }
                    }
                    .buttonStyle(.bordered)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("scan.undo.\(scan.nonce)")
                }
            }
        }
        .navigationTitle(t("app.scan.undo.recent"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(t("app.scan.done")) { dismiss() }
            }
        }
    }
}
