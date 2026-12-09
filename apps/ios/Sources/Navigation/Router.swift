import Foundation
import Observation
import SwiftUI

/// A destination pushed inside a tab's stack.
enum Route: Hashable, Sendable {
    case screen(String)
    case session(String)
    case participant(String)
    case activity(String)
    case place(String)
    case article(String)
    case partner(String)
    /// An item of a custom collection, by the collection's key and the item's id.
    case collectionItem(String, String)
    /// A form, by its id: presented in a sheet (`Router.form`), never pushed.
    case form(String)
    /// The map screen: a map by id (nil: the edition's), opened on a feature.
    case map(String?, String?)
    case search
    case settings
    case favorites
    /// My tickets: the tickets this install claimed.
    case tickets
    /// One claimed ticket, by id, with its QR code.
    case ticket(String)
}

/// Navigation state: the selected tab, a path per tab, the form in a sheet and the in-app browser.
@MainActor
@Observable
final class Router {
    /// The More tab's id; app tab ids never start with `_`.
    static let moreTab = "_more"

    var selectedTab: String = ""
    var paths: [String: [Route]] = [:]
    var browser: BrowserPage?
    /// The form a `form` link opened, over the tab it was opened from.
    var form: FormPresentation?

    struct BrowserPage: Identifiable, Equatable {
        var url: URL
        /// The event's checkout, opened with a claim code.
        var checkout = false
        var id: String { url.absoluteString }
    }

    /// One opening of a form's sheet: a new one each time, so each loads the form's page anew.
    struct FormPresentation: Identifiable, Equatable {
        let id = UUID()
        var formId: String
    }

    func path(for tab: String) -> [Route] { paths[tab] ?? [] }
    func setPath(_ p: [Route], for tab: String) { paths[tab] = p }

    /// Pushes `r` on the selected tab's stack; a form opens in its sheet instead.
    func push(_ r: Route) {
        if case .form(let id) = r {
            form = FormPresentation(formId: id)
            return
        }
        var p = path(for: selectedTab)
        if p.last == r { return }
        p.append(r)
        paths[selectedTab] = p
    }

    /// A screen that is a tab's root selects that tab at its root; any other screen is pushed.
    func open(screenId: String, tabs: [SnapshotTab]) {
        if let tab = tabs.first(where: { $0.screenId == screenId }) {
            paths[tab.id] = []
            selectedTab = tab.id
        } else {
            push(.screen(screenId))
        }
    }

    /// New tabs (a new snapshot): keep the selected tab if it still exists, else the first, and
    /// drop the paths of tabs that went away.
    func reset(tabIds: [String]) {
        if !tabIds.contains(selectedTab) { selectedTab = tabIds.first ?? "" }
        let keep = Set(tabIds)
        let next = paths.filter { keep.contains($0.key) }
        if next != paths { paths = next }
    }
}

/// What a block or a detail screen can ask of the shell.
struct AppActions: Sendable {
    var navigate: @MainActor @Sendable (Route) -> Void
    /// A web address, in the in-app browser.
    var browse: @MainActor @Sendable (URL) -> Void
    /// `mailto:`, `tel:` and Maps: handed to the system.
    var openExternal: @MainActor @Sendable (URL) -> Void

    static let noop = AppActions(navigate: { _ in }, browse: { _ in }, openExternal: { _ in })

    @MainActor func perform(_ link: ResolvedLink) {
        switch link.destination {
        case .route(let r): navigate(r)
        case .browser(let u): browse(u)
        case .external(let u): openExternal(u)
        }
    }
}

/// A link target that resolves: its label and where it leads. A link that does not
/// resolve renders nothing.
struct ResolvedLink: Equatable, Sendable {
    enum Destination: Equatable, Sendable {
        case route(Route)
        case browser(URL)
        case external(URL)
    }

    var title: String
    var destination: Destination
    /// Opens a web page in the in-app browser.
    var opensPage: Bool { if case .browser = destination { true } else { false } }
    var systemImage: String {
        switch destination {
        case .route: "chevron.forward"
        case .browser: "arrow.up.forward"
        case .external(let u): u.scheme == "mailto" ? "envelope" : "phone"
        }
    }

    /// - `screen`: the screen is in the app; it opens that screen, on its tab when it has one.
    /// - `entity`: the item is in its feed; it opens its detail screen.
    /// - `url`: http and https addresses, in the in-app browser.
    /// - `email`, `phone`: always.
    /// - `page`: never. A block of the app does not lead to a page of the website.
    /// - `form`: the form is in the `forms` feed (`content.forms`, empty while `block:form@1` is
    ///   off or the app knows no address for the forms' pages); it opens the form's page in a sheet.
    /// Without a label a link shows the screen's title, the item's name, the form's title (else
    /// the event's name), the address's host, the email or the number.
    static func resolve(_ link: LinkTarget?, content: ResolvedContent) -> ResolvedLink? {
        guard let link else { return nil }
        let label = link.label.flatMap { $0.isEmpty ? nil : $0 }
        switch link.kind {
        case .screen:
            guard let id = link.screenId, let title = content.screenTitles[id] else { return nil }
            return ResolvedLink(title: label ?? title, destination: .route(.screen(id)))
        case .entity:
            guard let id = link.id, let ref = content.entities[id], ref.entity == link.entity else { return nil }
            let route: Route
            switch ref.entity {
            case .participant: route = .participant(id)
            case .place: route = .place(id)
            case .article: route = .article(id)
            case .session: route = .session(id)
            case .activity: route = .activity(id)
            case .unknown: return nil
            }
            return ResolvedLink(title: label ?? ref.title, destination: .route(route))
        case .url:
            guard let s = link.url, let url = URL(string: s), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
            return ResolvedLink(title: label ?? (url.host() ?? s), destination: .browser(url))
        case .email:
            guard let e = link.email, !e.isEmpty, let url = URL(string: "mailto:\(e)") else { return nil }
            return ResolvedLink(title: label ?? e, destination: .external(url))
        case .phone:
            guard let p = link.phone, !p.isEmpty else { return nil }
            let digits = p.filter { $0.isNumber || $0 == "+" }
            guard let url = URL(string: "tel:\(digits)") else { return nil }
            return ResolvedLink(title: label ?? p, destination: .external(url))
        case .page, .unknown:
            return nil
        case .form:
            guard let id = link.formId, let form = content.forms[id] else { return nil }
            return ResolvedLink(title: label ?? content.title(of: form), destination: .route(.form(id)))
        }
    }
}

/// Parsed kill switches: `block:<type>@<major>`, the block types that are switched off. Their
/// blocks are already absent from the snapshot.
struct KillSwitches: Equatable, Sendable {
    var blocks: Set<String> = []

    init(_ entries: [String] = []) {
        for e in entries where e.hasPrefix("block:") { blocks.insert(String(e.dropFirst(6))) }
    }
}

extension EnvironmentValues {
    @Entry var content = ResolvedContent.empty
    @Entry var event = EventInfo.placeholder
    /// The zone times are shown in: the event's, or an edition's inside `EditionScoped`.
    @Entry var displayTimeZone = TimeZone.current
    /// The minute screens are evaluated at (fixed in golden tests).
    @Entry var now = Date()
    @Entry var moment = MomentState.before
    @Entry var actions = AppActions.noop
    /// nil hides favorite buttons (there is no store: tests and golden images).
    @Entry var favorites: Favorites? = nil
    /// false draws placeholders instead of loading pictures and videos (golden tests).
    @Entry var remoteMediaEnabled = true
    /// Horizontal inset blocks apply to their content: the screen margin, or a card's padding.
    @Entry var blockInset: CGFloat = 16
    /// The participant whose screen is being drawn: a session that would open it is not a button there.
    @Entry var shownParticipantId: String? = nil
}
