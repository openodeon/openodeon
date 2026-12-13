import SwiftUI
import WebKit

/// The form a `form` link or a form block's button opens, in a sheet over where the person was: a
/// bar with a close button and no title, over the form's
/// own page of the website in a web view (`FormPage`). The website draws the form, checks it,
/// sends it and shows the organiser's message once it is sent; the sheet stays open on that
/// message until the person closes it.
///
/// A spinner shows until the page has loaded. A page that cannot be had (no connection, an error
/// of the server, a form that is gone) is said with a button that loads it again: a form needs
/// the network, and nothing of it is kept on the device.
///
/// A link of the page that leads elsewhere (the privacy notice, the button under the success
/// message) opens over the form as any link of the app does, and the form stays as it is.
///
/// The page's text follows the system's text size (`FormPage.zoom`), and the page stays at its
/// own scale: it does not zoom (`FormPage.fixedScaleScript`).
///
/// Each opening loads the page anew. A swipe down, the close button and VoiceOver's escape close
/// the sheet, with what was typed: when the page says an answer was changed and not sent
/// (`FormPage.dirtyScript`), the sheet asks first.
struct FormSheet: View {
    /// Nil: the form left the feed, `block:form@1` is off, or its page has no address.
    let form: FormUpsert?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.dismiss) private var dismiss
    @State private var web: FormWeb?
    @State private var browser: Router.BrowserPage?
    @State private var confirming = false

    private var dark: Bool { theme.colorScheme == .dark }
    /// What the bar and the sheet are drawn on: the page's own ground once it has loaded, so the
    /// bar and the page are one surface; the app's until then.
    private var ground: Color { web?.ground.map { Color(uiColor: $0) } ?? theme.colors.background }

    var body: some View {
        NavigationStack {
            Group {
                if let form, let page = FormPage(formsUrl: content.formsUrl, key: form.key, dark: dark) {
                    pageView(page)
                } else {
                    EmptyStateView(systemImage: "questionmark.square.dashed", title: t("app.not.found"))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(ground.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(ground, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("app.form.close")) { close() }
                        .accessibilityIdentifier("form.close")
                        .barItemFont()
                }
            }
        }
        .tint(theme.colors.primaryText)
        .presentationDragIndicator(.visible)
        .presentationBackground(ground)
        // A swipe down asks to close as the close button does, and so does VoiceOver's escape.
        .interactiveDismissDisabled(web != nil)
        .background(DismissAttempt(action: close))
        .accessibilityAction(.escape) { close() }
        .confirmationDialog(t("app.form.discardTitle"), isPresented: $confirming, titleVisibility: .visible) {
            Button(t("app.form.discard"), role: .destructive) { dismiss() }
            Button(t("app.form.keep"), role: .cancel) {}
        } message: {
            Text(t("app.form.discardBody"))
        }
        .sheet(item: $browser) { page in
            SafariView(url: page.url, theme: theme).ignoresSafeArea()
        }
        .accessibilityIdentifier("form.sheet")
    }

    private func pageView(_ page: FormPage) -> some View {
        ZStack {
            if let web {
                // The web view keeps its fields above the keyboard itself.
                FormWebView(web: web)
                    .ignoresSafeArea(.keyboard)
                    .ignoresSafeArea(.container, edges: .bottom)
                    .opacity(web.phase == .shown ? 1 : 0)
                    .accessibilityHidden(web.phase != .shown)
                switch web.phase {
                case .shown:
                    EmptyView()
                case .loading:
                    ProgressView()
                        .controlSize(.large)
                        .accessibilityLabel(t("app.loading"))
                        .accessibilityIdentifier("form.loading")
                case .failed(let missing):
                    EmptyStateView(systemImage: missing ? "questionmark.square.dashed" : "wifi.exclamationmark",
                                   title: t(missing ? "app.not.found" : "app.error.generic")) {
                        Button(t("app.retry")) { web.load() }
                            .accessibilityIdentifier("form.retry")
                    }
                    .padding(.horizontal, theme.margin)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            guard web == nil else { return }
            let web = FormWeb(page: page, dark: dark, background: UIColor(theme.colors.background))
            // A web address opens over the form; `mailto:` and `tel:` in the system's apps.
            web.leave = { [actions] destination in
                switch destination {
                case .browser(let url): browser = Router.BrowserPage(url: url)
                case .external(let url): actions.openExternal(url)
                case .route(let route): actions.navigate(route)
                }
            }
            self.web = web
            web.load()
        }
    }

    /// Closes the sheet, after asking when the page holds answers that were not sent.
    private func close() {
        guard let web else { dismiss(); return }
        guard !confirming else { return }
        Task {
            if await web.isDirty() { confirming = true } else { dismiss() }
        }
    }

    /// The form a `form` link opens: the screens' copy, else the `forms` feed's (a promo's link);
    /// nil once it left the feed, while `block:form@1` is off, or without an address for the
    /// forms' pages.
    static func load(_ id: String, content: ResolvedContent, killed: Bool, reader: ContentReader) async -> FormUpsert? {
        if let form = content.forms[id] { return form }
        guard !killed, content.formsUrl != nil else { return nil }
        return await reader.read { store, locale in Resolver.forms(store, locale, ids: [id])[id] } ?? nil
    }
}

/// The web view of a form's page and how its loading goes. It only ever shows the form's page
/// (`FormPage.decide`); JavaScript stays on, which the form's proof of work needs, and nothing the
/// page stores outlives the sheet.
@MainActor
@Observable
final class FormWeb: NSObject, WKNavigationDelegate {
    enum Phase: Equatable {
        /// Nothing of the page shows yet.
        case loading
        case shown
        /// The page could not be had; `missing` when the website says it has no such page.
        case failed(missing: Bool)
    }

    private(set) var phase = Phase.loading
    /// The page as the sheet opened it, which `load` starts from.
    @ObservationIgnored private let first: FormPage
    /// The page where the website has it: `first`, or where the server sent its first load.
    @ObservationIgnored private var page: FormPage
    /// The page's document shows since the last `load`.
    @ObservationIgnored private var committed = false
    /// How much the page's text is enlarged (`FormPage.zoom`).
    @ObservationIgnored private var zoom = 1.0
    @ObservationIgnored let webView: WKWebView
    /// Opens an address the page leads to outside the form.
    @ObservationIgnored var leave: (ResolvedLink.Destination) -> Void = { _ in }

    /// The ground of the page that shows, as the web view reads it from the page; nil until one
    /// has loaded.
    private(set) var ground: UIColor?

    /// `background` is what the web view shows until the page draws, so nothing flashes white.
    init(page: FormPage, dark: Bool, background: UIColor) {
        first = page
        self.page = page
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.preferredContentMode = .mobile
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.isOpaque = false
        webView.backgroundColor = background
        webView.scrollView.backgroundColor = background
        webView.overrideUserInterfaceStyle = dark ? .dark : .light
        webView.scrollView.keyboardDismissMode = .interactive
        webView.allowsLinkPreview = false
        webView.navigationDelegate = self
        install(textSize: nil)
    }

    /// The scripts every document of the web view runs: the page stays at its own scale
    /// (`FormPage.fixedScaleScript`), with its text at the size `zoom` set.
    private func install(textSize: String?) {
        let scripts = webView.configuration.userContentController
        scripts.removeAllUserScripts()
        if let textSize {
            scripts.addUserScript(WKUserScript(source: textSize, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        scripts.addUserScript(WKUserScript(source: FormPage.fixedScaleScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
    }

    /// Loads the page from its first address: when the sheet opens, and from the retry button.
    func load() {
        phase = .loading
        page = first
        committed = false
        webView.load(URLRequest(url: first.address, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20))
    }

    /// Sizes the page's text, now and in every document the web view loads from here on.
    func zoom(_ zoom: Double) {
        guard zoom != self.zoom else { return }
        self.zoom = zoom
        let script = FormPage.textSizeScript(zoom: zoom)
        install(textSize: script)
        webView.evaluateJavaScript(script)
    }

    /// The page holds answers the visitor changed and did not send. A page that cannot say is
    /// taken as holding none.
    func isDirty() async -> Bool {
        await withCheckedContinuation { done in
            webView.evaluateJavaScript(FormPage.dirtyScript) { value, _ in done.resume(returning: value as? Bool ?? false) }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        // A link that asks for a new window has no frame to go to: it is a tap that leaves.
        let decision = page.decide(url, mainFrame: action.targetFrame?.isMainFrame ?? true,
                                   tapped: action.navigationType == .linkActivated || action.targetFrame == nil,
                                   firstLoad: !committed)
        switch decision {
        case .allow: return .allow
        case .move(let moved):
            page = moved
            return .allow
        case .cancel: return .cancel
        case .fail:
            phase = .failed(missing: false)
            return .cancel
        case .leave(let destination):
            leave(destination)
            return .cancel
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        guard response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 else { return .allow }
        phase = .failed(missing: http.statusCode == 404 || http.statusCode == 410)
        return .cancel
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation?) {
        committed = true
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation?) {
        ground = webView.underPageBackgroundColor
        phase = .shown
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation?, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation?, withError error: Error) {
        failed(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        phase = .failed(missing: false)
    }

    /// A load that the app stopped itself (a navigation it refused, a page it replaced) is no
    /// failure.
    private func failed(_ error: Error) {
        let e = error as NSError
        if e.domain == NSURLErrorDomain, e.code == NSURLErrorCancelled { return }
        if e.domain == WKError.errorDomain || e.domain == "WebKitErrorDomain", e.code == 102 { return }
        if case .failed = phase { return }
        phase = .failed(missing: false)
    }
}

private struct FormWebView: UIViewRepresentable {
    let web: FormWeb

    func makeUIView(context: Context) -> WKWebView { web.webView }

    /// The page follows the system's text size, as the app's own text does.
    func updateUIView(_ view: WKWebView, context: Context) {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(context.environment.dynamicTypeSize))
        web.zoom(FormPage.zoom(textScale: UIFontMetrics(forTextStyle: .body).scaledValue(for: 100, compatibleWith: traits) / 100))
    }
}

/// Tells when the person swipes down a sheet that does not close by a swipe
/// (`interactiveDismissDisabled`). UIKit says so to the delegate of the sheet's presentation,
/// which is SwiftUI's: this stands in front of it and hands it everything.
private struct DismissAttempt: UIViewControllerRepresentable {
    let action: () -> Void

    func makeUIViewController(context: Context) -> Controller { Controller() }
    func updateUIViewController(_ controller: Controller, context: Context) {
        controller.listener.action = action
        controller.listen()
    }

    final class Controller: UIViewController {
        let listener = Listener()

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            listen()
        }

        func listen() {
            // The sheet's own controller is the one that was presented: the outermost parent.
            var sheet: UIViewController = self
            while let parent = sheet.parent { sheet = parent }
            guard sheet !== self, sheet.presentingViewController != nil, let presentation = sheet.presentationController,
                  presentation.delegate !== listener else { return }
            listener.inner = presentation.delegate
            presentation.delegate = listener
        }
    }

    final class Listener: NSObject, UIAdaptivePresentationControllerDelegate {
        var action: () -> Void = {}
        weak var inner: UIAdaptivePresentationControllerDelegate?

        func presentationControllerDidAttemptToDismiss(_ presentation: UIPresentationController) {
            inner?.presentationControllerDidAttemptToDismiss?(presentation)
            action()
        }

        override func responds(to selector: Selector?) -> Bool {
            super.responds(to: selector) || inner?.responds(to: selector) == true
        }

        override func forwardingTarget(for selector: Selector?) -> Any? {
            inner?.responds(to: selector) == true ? inner : super.forwardingTarget(for: selector)
        }
    }
}
