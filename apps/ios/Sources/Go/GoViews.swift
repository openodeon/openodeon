#if ODEON_GO
import SwiftUI
import UIKit

/// openodeon Go's window: the start screen, the shell on a draft with the preview button
/// over it, or why a link did not open. Only the Go build has these views; the event's app never
/// shows them.
struct GoRoot: View {
    @State private var session = GoSession(clock: OpenodeonApp.launchClock())
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        GoRootView(session: session)
            .task {
                session.setActive(scenePhase == .active)
                await session.launch()
            }
            .onChange(of: scenePhase) { _, phase in session.setActive(phase == .active) }
            .onReceive(NotificationCenter.default.publisher(for: NSLocale.currentLocaleDidChangeNotification)) { _ in
                Task { await session.preferredLanguagesChanged(Locale.preferredLanguages) }
            }
            .onOpenURL { session.open(url: $0) }
    }
}

struct GoRootView: View {
    let session: GoSession

    /// Go's own screens have no snapshot, so no organizer's overrides: the catalog in the device's
    /// language, among those the app has.
    private var strings: Strings {
        Strings(localeIdentifier: Bundle.main.preferredLocalizations.first ?? "en", region: Locale.current.region?.identifier)
    }

    var body: some View {
        let strings = self.strings
        Group {
            switch session.state {
            case .start:
                GoStartView(session: session, failure: nil).goBrand()
            case .opening:
                GoOpeningView(cancel: { session.close() }).goBrand()
            case .open(let model, let link):
                GoShell(model: model, host: link.host, close: { session.close() })
                    .id(ObjectIdentifier(model))
            case .failed(let failure, _):
                GoStartView(session: session, failure: failure).goBrand()
            }
        }
        .environment(\.strings, strings)
        .environment(\.locale, strings.locale)
        .environment(\.layoutDirection, .leftToRight)
    }
}

/// A link is being opened: that it is, and the way back to the start screen.
struct GoOpeningView: View {
    let cancel: () -> Void
    @Environment(\.strings) private var t
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        VStack(spacing: 16) {
            ProgressView().tint(theme.colors.text)
            Text(t("app.go.opening")).font(theme.font(.body)).multilineTextAlignment(.center)
            Button(t("app.go.cancel"), action: cancel)
                .font(theme.font(.headline))
                .frame(minHeight: 44)
                .accessibilityIdentifier("go.cancel")
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// No link yet, or a link that did not open: the brand's symbol and the product's name with what
/// Go is for (or what went wrong), and the two ways to give it a link. One centred column, the
/// same in the Android app.
struct GoStartView: View {
    let session: GoSession
    let failure: GoSession.Failure?
    @Environment(\.strings) private var t
    @Environment(\.odeonTheme) private var theme
    @State private var scanning = false
    @State private var retrying = false
    @State private var notice: String?

    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    heading
                    VStack(spacing: 12) {
                        if failure == .offline {
                            Button {
                                retrying = true
                                Task { await session.retry(); retrying = false }
                            } label: {
                                if retrying { ProgressView().tint(theme.colors.onPrimary) } else { Text(t("app.retry")) }
                            }
                            .buttonStyle(GoButtonStyle(prominent: true))
                            .disabled(retrying)
                            .accessibilityIdentifier("go.retry")
                        }
                        action(t("app.go.scan"), icon: "qrcode.viewfinder", prominent: failure != .offline, id: "go.scan") {
                            notice = nil
                            scanning = true
                        }
                        action(t("app.go.paste"), icon: "doc.on.clipboard", prominent: false, id: "go.paste") { paste() }
                    }
                    .padding(.top, 32)
                    if let notice {
                        Text(notice).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
                            .multilineTextAlignment(.center)
                            .padding(.top, 16)
                            .accessibilityIdentifier("go.notice")
                    }
                }
                .padding(24)
                .frame(maxWidth: 420)
                .frame(maxWidth: .infinity, minHeight: proxy.size.height)
            }
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize)
        }
        .sheet(isPresented: $scanning) {
            GoScannerSheet { text in
                scanning = false
                Task { await session.open(text: text) }
            }
            .environment(\.strings, t)
            .environment(\.odeonTheme, theme)
            .tint(theme.colors.primaryText)
        }
        .accessibilityIdentifier(failure.map { "go.error.\($0)" } ?? "go.start")
    }

    @ViewBuilder private var heading: some View {
        if let failure {
            Image(systemName: symbol)
                .font(.system(size: 30, weight: .medium))
                .frame(width: 72, height: 72)
                .background(theme.colors.surface, in: .circle)
                .accessibilityHidden(true)
            Text(t(Self.title(failure))).font(theme.font(.title2, .bold))
                .multilineTextAlignment(.center)
                .padding(.top, 20)
                .accessibilityAddTraits(.isHeader)
            Text(t(Self.body(failure))).font(theme.font(.body)).foregroundStyle(theme.colors.muted)
                .multilineTextAlignment(.center)
                .padding(.top, 8)
        } else {
            Image("GoSymbol").resizable().scaledToFit().frame(width: 96).accessibilityHidden(true)
            GoWordmark().padding(.top, 20)
            Text(t("app.go.intro")).font(theme.font(.body)).foregroundStyle(theme.colors.muted)
                .multilineTextAlignment(.center)
                .padding(.top, 8)
        }
    }

    private func action(_ title: String, icon: String, prominent: Bool, id: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) { Label(title, systemImage: icon) }
            .buttonStyle(GoButtonStyle(prominent: prominent))
            .accessibilityIdentifier(id)
    }

    /// Reads the clipboard once (the system may ask the person first): a URL, else text.
    private func paste() {
        let board = UIPasteboard.general
        let text = board.hasURLs ? board.url?.absoluteString : board.hasStrings ? board.string : nil
        guard let text, GoLink.parse(text) != nil else {
            notice = t("app.go.clipboard.empty")
            AccessibilityNotification.Announcement(t("app.go.clipboard.empty")).post()
            return
        }
        notice = nil
        Task { await session.open(text: text) }
    }

    private var symbol: String {
        switch failure {
        case .expired: "clock.badge.xmark"
        case .offline: "wifi.slash"
        case .unsupported: "arrow.down.app"
        case .invalid, nil: "link.badge.plus"
        }
    }

    static func title(_ failure: GoSession.Failure) -> String {
        switch failure {
        case .expired: "app.go.error.expired.title"
        case .invalid: "app.go.error.invalid.title"
        case .offline: "app.go.error.offline.title"
        case .unsupported: "app.go.error.unsupported.title"
        }
    }

    static func body(_ failure: GoSession.Failure) -> String {
        switch failure {
        case .expired: "app.go.error.expired.body"
        case .invalid: "app.go.error.invalid.body"
        case .offline: "app.go.error.offline.body"
        case .unsupported: "app.go.error.unsupported.body"
        }
    }
}

/// The shell on the draft, the whole screen its own. What says it is a draft floats over it: a
/// button the person can show and drags to either side, the menu it opens (a shake opens it too),
/// and a brief note when a newer draft shows.
struct GoShell: View {
    let model: AppModel
    let host: String
    let close: () -> Void
    @Environment(\.strings) private var t
    @State private var button = GoButton()
    @State private var showsMenu = false
    @State private var showsUpdated = false
    @State private var hideTask: Task<Void, Never>?
    /// The draft's launch screen is over the shell: when the preview opens, and from the menu.
    @State private var showsLaunch: Bool

    init(model: AppModel, host: String, close: @escaping () -> Void) {
        self.model = model
        self.host = host
        self.close = close
        _showsLaunch = State(initialValue: GoLaunch(app: model.snapshot?.app, media: [:]).customised)
    }

    var body: some View {
        RootView(model: model)
            .overlay(alignment: .top) {
                if showsUpdated {
                    Label(t("app.go.updated"), systemImage: "checkmark.circle.fill")
                        .font(.footnote.weight(.semibold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(.regularMaterial, in: .capsule)
                        .shadow(color: .black.opacity(0.12), radius: 8, y: 2)
                        .padding(.top, 6)
                        .transition(.move(edge: .top).combined(with: .opacity))
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                }
            }
            .overlay {
                if !button.hidden {
                    GoFloatingButton(placement: $button.placement) { showsMenu = true }
                        .transition(.scale(scale: 0.6).combined(with: .opacity))
                }
            }
            .animation(.snappy, value: button.hidden)
            .overlay {
                if showsLaunch {
                    GoLaunchOverlay(launch: GoLaunch(app: model.snapshot?.app, media: model.content.media)) {
                        withAnimation(.easeOut(duration: 0.35)) { showsLaunch = false }
                    }
                    .transition(.opacity)
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: .goDeviceShaken)) { _ in showsMenu = true }
            .sheet(isPresented: $showsMenu) {
                GoMenu(
                    host: host,
                    buttonShown: Binding(get: { !button.hidden }, set: { button.hidden = !$0 }),
                    reload: { await model.sync() },
                    showLaunch: { showsLaunch = true },
                    close: close
                )
                .environment(\.strings, t)
            }
            .onChange(of: model.draftUpdates) { draftUpdated() }
    }

    private func draftUpdated() {
        AccessibilityNotification.Announcement(t("app.go.updated")).post()
        withAnimation(.snappy) { showsUpdated = true }
        hideTask?.cancel()
        hideTask = Task {
            try? await Task.sleep(for: .seconds(1.6))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut) { showsUpdated = false }
        }
    }
}

/// The draft's launch screen over the shell, as the event's app shows it while it starts. It goes
/// by itself a moment after it is whole, or at a tap.
struct GoLaunchOverlay: View {
    let launch: GoLaunch
    let done: () -> Void
    @Environment(\.strings) private var t
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?

    private var url: URL? { MediaURL.image(launch.image, points: GoLaunch.imagePoints, scale: scale) }

    var body: some View {
        let url = self.url
        LaunchScreenView(image: image ?? url.flatMap(ImageCache.shared.cached), background: Color(hex: launch.background) ?? Color(.systemBackground))
            .contentShape(.rect)
            .onTapGesture(perform: done)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(t("app.go.launch"))
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("go.launch")
            .task(id: url) {
                if let url {
                    let loaded = await ImageCache.shared.image(for: url)
                    withAnimation(.easeOut(duration: 0.2)) { image = loaded }
                } else if launch.imageId != nil {
                    // A new preview's store gets the image's item with its first sync round.
                    try? await Task.sleep(for: GoLaunch.imageWait)
                }
                guard !Task.isCancelled else { return }
                try? await Task.sleep(for: GoLaunch.shown)
                guard !Task.isCancelled else { return }
                done()
            }
    }
}

/// The preview button: a tap opens the menu, a drag moves it, and it comes to rest against the
/// nearer side. It lives in the safe area and in screen coordinates.
struct GoFloatingButton: View {
    @Binding var placement: GoButtonPlacement
    let open: () -> Void
    @Environment(\.strings) private var t
    /// The centre while a finger holds the button. The drag is read in the screen's coordinates:
    /// the button's own move with it.
    @State private var dragged: CGPoint?

    static let diameter: CGFloat = 48
    static let margin: CGFloat = 10

    var body: some View {
        GeometryReader { proxy in
            let size = proxy.size
            let rest = placement.center(in: size, diameter: Self.diameter, margin: Self.margin)
            Button(action: open) {
                Image(systemName: "pencil.and.outline")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(.orange)
                    .frame(width: Self.diameter, height: Self.diameter)
                    .background(Color(white: 0.11), in: .circle)
                    .overlay { Circle().strokeBorder(.white.opacity(0.28), lineWidth: 1) }
                    .shadow(color: .black.opacity(0.28), radius: 10, y: 4)
                    .contentShape(.circle)
            }
            .buttonStyle(.plain)
            .scaleEffect(dragged == nil ? 1 : 1.1)
            .highPriorityGesture(
                DragGesture(minimumDistance: 6, coordinateSpace: .global)
                    .onChanged { value in
                        dragged = Self.clamp(CGPoint(x: rest.x + value.translation.width, y: rest.y + value.translation.height), in: size)
                    }
                    .onEnded { value in
                        let end = CGPoint(x: rest.x + value.predictedEndTranslation.width, y: rest.y + value.predictedEndTranslation.height)
                        withAnimation(.spring(duration: 0.4, bounce: 0.25)) {
                            placement = .nearest(to: end, in: size, diameter: Self.diameter, margin: Self.margin)
                            dragged = nil
                        }
                    }
            )
            .position(dragged ?? rest)
            .accessibilityLabel(t("app.go.menu.open"))
            .accessibilityIdentifier("go.button")
        }
    }

    private static func clamp(_ point: CGPoint, in size: CGSize) -> CGPoint {
        let inset = margin + diameter / 2
        return CGPoint(x: min(max(point.x, inset), max(inset, size.width - inset)), y: min(max(point.y, inset), max(inset, size.height - inset)))
    }
}

/// The preview menu: that this is a draft and where it is read from, asking for the draft again,
/// showing or hiding the button, and the way out.
struct GoMenu: View {
    let host: String
    @Binding var buttonShown: Bool
    let reload: () async -> Void
    let showLaunch: () -> Void
    let close: () -> Void
    @Environment(\.strings) private var t
    @Environment(\.dismiss) private var dismiss
    @State private var reloading = false

    var body: some View {
        List {
            Section {
                Button {
                    reloading = true
                    Task {
                        await reload()
                        reloading = false
                        dismiss()
                    }
                } label: {
                    HStack {
                        Label(t("app.go.menu.reload"), systemImage: "arrow.clockwise")
                        Spacer()
                        if reloading { ProgressView() }
                    }
                }
                .disabled(reloading)
                .accessibilityIdentifier("go.reload")
                Button {
                    dismiss()
                    showLaunch()
                } label: {
                    Label(t("app.go.menu.launch"), systemImage: "sparkles.rectangle.stack")
                }
                .accessibilityIdentifier("go.launch.show")
                Toggle(isOn: $buttonShown) {
                    Label(t("app.go.menu.button"), systemImage: "hand.draw")
                }
                .accessibilityIdentifier("go.button.shown")
            } header: {
                HStack(spacing: 10) {
                    Image(systemName: "pencil.and.outline")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(.orange)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(t("app.go.banner")).font(.headline).foregroundStyle(Color.primary)
                        Text(t("app.go.host", ("host", host))).font(.footnote).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                }
                .textCase(nil)
                .padding(.bottom, 6)
            } footer: {
                Text(t("app.go.menu.shake"))
            }
            Section {
                Button(role: .destructive) {
                    dismiss()
                    close()
                } label: {
                    Label(t("app.go.close"), systemImage: "xmark.circle")
                }
                .accessibilityIdentifier("go.close")
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        // Opaque: a half-height sheet is glass on iOS 26, and the menu's text must read over any
        // event's screen.
        .presentationBackground(Color(.systemGroupedBackground))
        .accessibilityIdentifier("go.menu")
    }
}

extension Notification.Name {
    /// The device was shaken: openodeon Go opens the preview menu.
    static let goDeviceShaken = Notification.Name("odeon.go.shaken")
}

extension UIWindow {
    /// The system's own shake, which reaches the window whatever view has the focus.
    open override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        super.motionEnded(motion, with: event)
        if motion == .motionShake { NotificationCenter.default.post(name: .goDeviceShaken, object: nil) }
    }
}
#endif
