import Foundation

/// One form's page in the app's web view: its address, and what the web view may do with any
/// other address. The form itself is drawn by the website, on a page of its own (CONTRACT.md,
/// Forms).
///
/// The server says where the forms' pages are: the snapshot's `event.formsUrl`, in the snapshot's
/// locale. The page of a form is that address, the form's key and the two parameters of a page
/// shown in an app. Without a `formsUrl` there is no page, and the app shows no form.
struct FormPage: Equatable, Sendable {
    /// The address the web view opens, and the one a navigation is compared with.
    let address: URL

    /// Nil without a `formsUrl`, and for one that gives no web address the app could open.
    init?(formsUrl: String?, key: String, dark: Bool) {
        guard let formsUrl, let address = URL(string: Self.address(formsUrl: formsUrl, key: key, dark: dark)), Origin(address) != nil else { return nil }
        self.address = address
    }

    private init(address: URL) { self.address = address }

    /// `{formsUrl}/{key}?source=app&theme=light|dark`: the page as an app shows it, without the
    /// event's bar (`source=app`, which the form also posts) and on a light or a dark ground.
    static func address(formsUrl: String, key: String, dark: Bool) -> String {
        "\(formsUrl)/\(key)?source=app&theme=\(dark ? "dark" : "light")"
    }

    /// Whether the page says the visitor changed an answer that is not sent yet
    /// (`packages/renderer-web`): what the sheet asks before it closes.
    static let dirtyScript = #"document.querySelector("[data-odeon-form-dirty]") !== null"#

    /// How much the page's text is enlarged for the system's text size: `textScale` is what the
    /// body text style is scaled by (1 at the default size), kept within what the page's layout
    /// holds.
    static func zoom(textScale: Double) -> Double { min(max(textScale, 0.85), 2) }

    /// Sets the size of the page's text to `zoom` times the page's own. The layout keeps its
    /// width and the text wraps, as with Android's `textZoom`.
    static func textSizeScript(zoom: Double) -> String {
        "document.documentElement.style.setProperty('-webkit-text-size-adjust', '\(Int((zoom * 100).rounded()))%', 'important')"
    }

    /// Keeps the page at its own scale: no pinch, no double tap, and no zooming in on a field
    /// that takes the keyboard. A sheet is no browser, and a zoomed page slides about under it.
    /// The web view holds to the page's viewport, so the script writes the limits there once the
    /// page's head is read.
    static let fixedScaleScript = """
    (function () {
      var meta = document.querySelector('meta[name="viewport"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'viewport';
        document.head.appendChild(meta);
      }
      meta.content = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no';
    })()
    """

    enum Decision: Equatable {
        /// The web view goes there.
        case allow
        /// The web view goes there, and the page is at that address from now on.
        case move(FormPage)
        /// The web view stays, and the app opens the address as it opens any link.
        case leave(ResolvedLink.Destination)
        /// Nothing happens.
        case cancel
        /// The page cannot be had: the sheet says so and offers to load it again.
        case fail
    }

    /// What a navigation of the web view to `url` does. The web view only ever shows the form's
    /// page: its address, with any query and fragment (the outcome of a post comes back in them),
    /// and the address its form posts to, which redirects to the page. A link the person tapped
    /// that leads anywhere else (the privacy notice, the button under the success message) opens
    /// outside the web view; any other navigation is dropped. A frame inside the page stays on the
    /// page's origin.
    ///
    /// `firstLoad` is true until the page's document shows. Until then the server may send the
    /// page to another of the event's hosts: an `https` address with the page's own path and
    /// query is followed, and the page is there from then on. Anything else the web view would
    /// have to refuse then leaves nothing to show, which is a failure.
    func decide(_ url: URL, mainFrame: Bool, tapped: Bool, firstLoad: Bool) -> Decision {
        guard mainFrame else { return isSameOrigin(url) ? .allow : .cancel }
        if isPage(url) || isPost(url) { return .allow }
        if firstLoad {
            guard !tapped, let moved = moved(to: url) else { return .fail }
            return .move(moved)
        }
        guard tapped, let destination = Self.outside(url) else { return .cancel }
        return .leave(destination)
    }

    /// The page's address, whatever the query and fragment: the same origin and exactly its path.
    func isPage(_ url: URL) -> Bool {
        isSameOrigin(url) && url.path(percentEncoded: true) == address.path(percentEncoded: true)
    }

    /// Where the form posts: `/_/forms/{form id}` on the page's origin, under `/form/{event id}`
    /// when the page is under it (a host that names no event), and nothing below it.
    func isPost(_ url: URL) -> Bool {
        guard isSameOrigin(url) else { return false }
        let path = url.path(percentEncoded: true)
        let prefix = postBase + "/_/forms/"
        return path.hasPrefix(prefix) && Self.isUUID(path.dropFirst(prefix.count))
    }

    /// `/form/{event id}` for a page at `/form/{event id}/…`, else nothing.
    private var postBase: String {
        let segments = address.path(percentEncoded: true).split(separator: "/", omittingEmptySubsequences: false)
        guard segments.count > 3, segments[1] == "form", Self.isUUID(segments[2]) else { return "" }
        return "/form/\(segments[2])"
    }

    /// The page at `url`, when `url` is the page on another origin: `https`, and the same path
    /// and query.
    private func moved(to url: URL) -> FormPage? {
        guard let origin = Origin(url), origin.scheme == "https",
              url.path(percentEncoded: true) == address.path(percentEncoded: true),
              url.query(percentEncoded: true) == address.query(percentEncoded: true) else { return nil }
        return FormPage(address: url)
    }

    private func isSameOrigin(_ url: URL) -> Bool {
        guard let origin = Origin(url) else { return false }
        return origin == Origin(address)
    }

    /// Where an address outside the form opens, as a link in markdown does: a web address in the
    /// in-app browser, `mailto:` and `tel:` in the system's apps, nothing else.
    static func outside(_ url: URL) -> ResolvedLink.Destination? {
        switch url.scheme?.lowercased() {
        case "http", "https": Origin(url) == nil ? nil : .browser(url)
        case "mailto", "tel": .external(url)
        default: nil
        }
    }

    /// A UUID as the server writes one: lowercase, with hyphens.
    private static func isUUID(_ s: Substring) -> Bool {
        let bytes = Array(s.utf8)
        guard bytes.count == 36 else { return false }
        return bytes.enumerated().allSatisfy { i, b in
            [8, 13, 18, 23].contains(i) ? b == UInt8(ascii: "-") : (b >= UInt8(ascii: "0") && b <= UInt8(ascii: "9")) || (b >= UInt8(ascii: "a") && b <= UInt8(ascii: "f"))
        }
    }

    /// What two addresses of one website share: the scheme, the host and the port, the scheme's
    /// own when the address names none. An address that carries a user name or a password, or a
    /// backslash before its query (a browser reads one as a slash, so the host it goes to is not
    /// the one written), has none: the app opens no such address.
    private struct Origin: Equatable {
        let scheme: String
        let host: String
        let port: Int

        init?(_ url: URL) {
            // `encodedHost` is the name as the network takes it: a name outside ASCII in its `xn--`
            // form, however the address wrote it. `URL.host(percentEncoded:)` gives such a name
            // percent-encoded on iOS 27 and in its `xn--` form on iOS 18.
            guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
                  let parts = URLComponents(url: url, resolvingAgainstBaseURL: true),
                  let host = parts.encodedHost?.lowercased(), !host.isEmpty,
                  parts.percentEncodedUser == nil, parts.percentEncodedPassword == nil,
                  !Self.hasBackslash(url.absoluteString) else { return nil }
            self.scheme = scheme
            self.host = host
            port = url.port ?? (scheme == "https" ? 443 : 80)
        }

        /// A backslash before the query. `URL` writes one it was given as `%5C`, so an address
        /// with that is taken as holding one.
        private static func hasBackslash(_ address: String) -> Bool {
            let written = address.prefix { $0 != "?" && $0 != "#" }
            return written.contains("\\") || written.lowercased().contains("%5c")
        }
    }
}
