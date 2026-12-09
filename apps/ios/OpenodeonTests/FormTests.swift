import OpenodeonCore
import XCTest
@testable import Openodeon

/// A form as the `forms` feed serves it in English: what the app reads of it is its key, its
/// title and its button's label.
enum FormFixtures {
    static let formId = "f0a00000-0000-4000-8000-000000000001"
    static let eventId = "e7e00000-0000-4000-8000-000000000001"

    static let form = FormUpsert(
        id: formId, key: "contact", name: "Contact", title: "Write to us", intro: "We answer within **two days**.",
        fields: [
            FormFieldItem(key: "name", type: .text, label: "Your name", required: true),
            FormFieldItem(key: "email", type: .email, label: "Email", required: true),
        ],
        submitLabel: "Send", successMessage: "Thank you, we will answer **soon**.",
        status: .published, schemaVersion: 1, updatedAt: "2026-11-14T11:24:52Z")

    /// The form as a feed page.
    static var page: Data {
        let item = try! JSONSerialization.jsonObject(with: JSONEncoder().encode(form))
        return Fixtures.feed("forms", cursor: "7700000000000000000101", upserts: [item as! [String: Any]], full: true)
    }
}

/// Where a form's page is, and what the app's web view may do.
final class FormPageTests: XCTestCase {
    private let event = FormFixtures.eventId
    private let id = FormFixtures.formId

    private func page(_ formsUrl: String, key: String = "contact", dark: Bool = false) throws -> FormPage {
        try XCTUnwrap(FormPage(formsUrl: formsUrl, key: key, dark: dark), formsUrl)
    }

    private func browser(_ s: String) -> FormPage.Decision { .leave(.browser(URL(string: s)!)) }

    /// `mainFrame`, `tapped`, `firstLoad`, and what happens.
    private typealias Case = (url: String, mainFrame: Bool, tapped: Bool, firstLoad: Bool, FormPage.Decision)

    private func check(_ page: FormPage, _ cases: [Case], line: UInt = #line) {
        for c in cases {
            XCTAssertEqual(page.decide(URL(string: c.url)!, mainFrame: c.mainFrame, tapped: c.tapped, firstLoad: c.firstLoad), c.4,
                           "\(c.url) mainFrame \(c.mainFrame) tapped \(c.tapped) firstLoad \(c.firstLoad)", line: line)
        }
    }

    func testThePageIsTheServersAddressTheKeyAndTheTwoParameters() throws {
        let cases: [(formsUrl: String, key: String, dark: Bool, address: String)] = [
            ("https://fest.example/form", "contact", false, "https://fest.example/form/contact?source=app&theme=light"),
            ("https://fest.example/fr/form", "contact", true, "https://fest.example/fr/form/contact?source=app&theme=dark"),
            ("http://localhost:3101/form/\(event)", "volunteers", false, "http://localhost:3101/form/\(event)/volunteers?source=app&theme=light"),
            ("http://localhost:3101/form/\(event)/fr", "volunteers", true, "http://localhost:3101/form/\(event)/fr/volunteers?source=app&theme=dark"),
        ]
        for c in cases {
            XCTAssertEqual(FormPage.address(formsUrl: c.formsUrl, key: c.key, dark: c.dark), c.address)
            XCTAssertEqual(try page(c.formsUrl, key: c.key, dark: c.dark).address.absoluteString, c.address)
        }
    }

    func testWithoutAWebAddressThereIsNoPage() {
        for formsUrl in [nil, "", "/form", "mailto:hello@fest.example", "odeon://form", "https://user@fest.example/form", "https://user:pw@fest.example/form"] {
            XCTAssertNil(FormPage(formsUrl: formsUrl, key: "contact", dark: false), formsUrl ?? "nil")
        }
    }

    func testTheWebViewOnlyShowsTheFormsPage() throws {
        check(try page("https://fest.example/fr/form", dark: true), [
            // The page, with the outcome of a post in its query.
            ("https://fest.example/fr/form/contact?source=app&theme=dark", true, false, true, .allow),
            ("https://fest.example/fr/form/contact?source=app&theme=dark&sent=contact#form-contact", true, false, false, .allow),
            ("https://fest.example/fr/form/contact?source=app&theme=dark&error=contact&reason=verify#form-contact-error", true, false, false, .allow),
            ("https://fest.example/fr/form/contact?source=app&theme=dark&error=contact&reason=closed", true, false, false, .allow),
            ("https://FEST.example/fr/form/contact", true, true, false, .allow),
            // Where it posts.
            ("https://fest.example/_/forms/\(id)", true, false, false, .allow),
            ("https://fest.example/_/forms/\(id)?x=1", true, false, false, .allow),
            ("https://fest.example/_/forms/", true, false, false, .cancel),
            ("https://fest.example/_/forms/..", true, false, false, .cancel),
            ("https://fest.example/_/forms/a%2Fb", true, false, false, .cancel),
            ("https://fest.example/_/forms/\(id)%2F..", true, false, false, .cancel),
            ("https://fest.example/_/forms/\(id.uppercased())", true, false, false, .cancel),
            ("https://fest.example/_/forms/\(id)/", true, false, false, .cancel),
            ("https://fest.example/_/forms/\(id)/challenge", true, false, false, .cancel),
            ("https://fest.example/fr/_/forms/\(id)", true, false, false, .cancel),
            ("https://fest.example/form/\(event)/_/forms/\(id)", true, false, false, .cancel),
            ("https://fest.example/_/api/v1/forms/\(id)", true, false, false, .cancel),
            ("https://elsewhere.example/_/forms/\(id)", true, false, false, .cancel),
            // Not quite the page: a trailing slash, another case, another form, another locale.
            ("https://fest.example/fr/form/contact/", true, true, false, browser("https://fest.example/fr/form/contact/")),
            ("https://fest.example/FR/form/contact", true, true, false, browser("https://fest.example/FR/form/contact")),
            ("https://fest.example/fr/form/contact/", true, false, false, .cancel),
            ("https://fest.example/fr/", true, true, false, browser("https://fest.example/fr/")),
            ("https://fest.example/fr/form/other", true, true, false, browser("https://fest.example/fr/form/other")),
            ("https://fest.example/form/contact", true, true, false, browser("https://fest.example/form/contact")),
            // Another site, scheme or port: outside when tapped.
            ("https://festival.example/privacy", true, true, false, browser("https://festival.example/privacy")),
            ("http://fest.example/fr/form/contact", true, true, false, browser("http://fest.example/fr/form/contact")),
            ("https://fest.example:8443/fr/form/contact", true, true, false, browser("https://fest.example:8443/fr/form/contact")),
            ("mailto:hello@fest.example", true, true, false, .leave(.external(URL(string: "mailto:hello@fest.example")!))),
            ("tel:+33123456789", true, true, false, .leave(.external(URL(string: "tel:+33123456789")!))),
            ("javascript:alert(1)", true, true, false, .cancel),
            ("odeon://session/1", true, true, false, .cancel),
            ("file:///etc/hosts", true, true, false, .cancel),
            // Not a tap (a redirect, a script): dropped.
            ("https://elsewhere.example/thanks", true, false, false, .cancel),
            ("https://elsewhere.example/fr/form/contact?source=app&theme=dark", true, false, false, .cancel),
            ("https://fest.example/fr/", true, false, false, .cancel),
            ("mailto:hello@fest.example", true, false, false, .cancel),
            // A frame stays on the page's origin.
            ("https://fest.example/anything", false, false, false, .allow),
            ("https://elsewhere.example/embed", false, true, false, .cancel),
            ("about:blank", false, false, false, .cancel),
        ])
    }

    func testAPageUnderTheEventsIdPostsUnderIt() throws {
        let other = "e7e00000-0000-4000-8000-000000000002"
        for formsUrl in ["http://localhost:3101/form/\(event)", "http://localhost:3101/form/\(event)/fr"] {
            check(try page(formsUrl), [
                ("http://localhost:3101/form/\(event)/_/forms/\(id)", true, false, false, .allow),
                ("http://localhost:3101/_/forms/\(id)", true, false, false, .cancel),
                ("http://localhost:3101/form/\(other)/_/forms/\(id)", true, false, false, .cancel),
                ("http://localhost:3101/form/\(event)/_/forms/\(id)/challenge", true, false, false, .cancel),
                ("http://localhost:3101/form/\(event)/_/forms/..", true, false, false, .cancel),
                ("http://localhost:3101/form/\(event)/fr/_/forms/\(id)", true, false, false, .cancel),
                ("http://localhost:3101\(try page(formsUrl).address.path())?source=app&theme=light&sent=contact", true, false, false, .allow),
            ])
        }
    }

    /// An origin is a scheme, a host and a port, not a string.
    func testTheOriginIsComparedByItsParts() throws {
        check(try page("https://fest.example/form"), [
            ("https://fest.example:443/form/contact?sent=contact", true, false, false, .allow),
            ("HTTPS://Fest.Example:443/_/forms/\(id)", true, false, false, .allow),
            ("https://fest.example:80/form/contact", true, false, false, .cancel),
            ("https://fest.example.evil.example/form/contact", true, false, false, .cancel),
        ])
        check(try page("https://fest.example:443/form"), [
            ("https://fest.example/form/contact", true, false, false, .allow),
        ])
        check(try page("http://fest.example/form"), [
            ("http://fest.example:80/form/contact", true, false, false, .allow),
            ("http://fest.example:443/form/contact", true, false, false, .cancel),
        ])
        // A name outside ASCII, as the server writes it and as the web view reports it.
        for formsUrl in ["https://bücher.example/form", "https://xn--bcher-kva.example/form", "https://BÜCHER.example/form"] {
            check(try page(formsUrl), [
                ("https://xn--bcher-kva.example/form/contact?sent=contact", true, false, false, .allow),
                ("https://bücher.example/_/forms/\(id)", true, false, false, .allow),
                ("https://bucher.example/form/contact", true, false, false, .cancel),
            ])
        }
        check(try page("http://[::1]:3101/form"), [
            ("http://[::1]:3101/form/contact?sent=contact", true, false, false, .allow),
            ("http://[0:0:0:0:0:0:0:1]:3101/form/contact", true, true, false, browser("http://[0:0:0:0:0:0:0:1]:3101/form/contact")),
            ("http://[::1]:3102/form/contact", true, false, false, .cancel),
            ("http://[::2]:3101/form/contact", true, false, false, .cancel),
        ])
    }

    /// A user name before the host is how an address passes for another: none is opened.
    func testAnAddressWithAUserNameIsNeverOpened() throws {
        check(try page("https://fest.example/form"), [
            ("https://user@fest.example/form/contact", true, false, false, .cancel),
            ("https://user@fest.example/form/contact", true, true, false, .cancel),
            ("https://user:pw@fest.example/_/forms/\(id)", true, false, false, .cancel),
            ("https://fest.example@evil.example/form/contact", true, true, false, .cancel),
            ("https://fest.example:443@evil.example/form/contact", true, true, false, .cancel),
            ("https://user@fest.example/form/contact?source=app&theme=light", true, false, true, .fail),
            ("https://user@fest.example/anything", false, false, false, .cancel),
        ])
    }

    /// A browser reads a backslash before the query as a slash: the host it would go to is not
    /// the one written, so no such address is the page, is followed or is opened outside.
    func testAnAddressWithABackslashIsNeverOpened() throws {
        let page = try page("https://fest.example/form")
        for address in [#"https://festival.example\@evil.test/"#, #"https://evil.test\@fest.example/form/contact"#,
                        #"https://fest.example\form/contact"#, #"https://fest.example/form\contact"#,
                        #"https://fest.example\.evil.test/form/contact"#] {
            // `URL` takes some of these and refuses others: one it takes is never opened.
            guard let url = URL(string: address) else { continue }
            XCTAssertEqual(page.decide(url, mainFrame: true, tapped: true, firstLoad: false), .cancel, address)
            XCTAssertEqual(page.decide(url, mainFrame: true, tapped: false, firstLoad: true), .fail, address)
            XCTAssertEqual(page.decide(url, mainFrame: false, tapped: false, firstLoad: false), .cancel, address)
            XCTAssertNil(FormPage.outside(url), address)
            XCTAssertNil(FormPage(formsUrl: address, key: "contact", dark: false), address)
        }
        XCTAssertNotNil(URL(string: #"https://festival.example\@evil.test/"#), "the address the test is about is one `URL` takes")
        // A backslash in the query is the page's own business.
        XCTAssertEqual(page.decide(URL(string: #"https://fest.example/form/contact?x=a\b"#)!, mainFrame: true, tapped: false, firstLoad: false), .allow)
    }

    /// The website sends every other host of the event to its canonical one.
    func testTheFirstLoadFollowsTheServerToThePageOnAnotherHost() throws {
        let page = try page("https://old.fest.example/form")
        let there = "https://fest.example/form/contact?source=app&theme=light"
        guard case .move(let moved) = page.decide(URL(string: there)!, mainFrame: true, tapped: false, firstLoad: true) else {
            return XCTFail("the page on the canonical host is followed")
        }
        XCTAssertEqual(moved.address.absoluteString, there)
        // The rules are the new origin's from then on.
        check(moved, [
            ("https://fest.example/form/contact?source=app&theme=light&sent=contact", true, false, false, .allow),
            ("https://fest.example/_/forms/\(id)", true, false, false, .allow),
            ("https://fest.example/embed", false, false, false, .allow),
            ("https://old.fest.example/_/forms/\(id)", true, false, false, .cancel),
            ("https://old.fest.example/form/contact", true, false, false, .cancel),
        ])
        // Only the page itself, over https, and only before it shows.
        check(page, [
            ("https://old.fest.example/form/contact?source=app&theme=light", true, false, true, .allow),
            ("http://fest.example/form/contact?source=app&theme=light", true, false, true, .fail),
            ("https://fest.example/form/contact?source=app&theme=dark", true, false, true, .fail),
            ("https://fest.example/form/contact", true, false, true, .fail),
            ("https://fest.example/form/contact/?source=app&theme=light", true, false, true, .fail),
            ("https://fest.example/fr/form/contact?source=app&theme=light", true, false, true, .fail),
            ("https://fest.example/", true, false, true, .fail),
            ("https://login.example/?next=form", true, false, true, .fail),
            ("mailto:hello@fest.example", true, false, true, .fail),
            (there, true, true, true, .fail),
            (there, true, false, false, .cancel),
            (there, true, true, false, browser(there)),
        ])
        // A page reached over http moves to https, on its host or another.
        guard case .move = try self.page("http://fest.example/form").decide(URL(string: there)!, mainFrame: true, tapped: false, firstLoad: true) else {
            return XCTFail("http to https")
        }
    }

    func testThePageGrowsWithTheSystemsTextSize() {
        XCTAssertEqual(FormPage.zoom(textScale: 1), 1)
        XCTAssertEqual(FormPage.zoom(textScale: 1.35), 1.35)
        XCTAssertEqual(FormPage.zoom(textScale: 0.5), 0.85)
        XCTAssertEqual(FormPage.zoom(textScale: 3.1), 2)
        XCTAssertEqual(FormPage.textSizeScript(zoom: 1.35),
                       "document.documentElement.style.setProperty('-webkit-text-size-adjust', '135%', 'important')")
    }

    /// The web view holds to the limits the script writes in the page's viewport: once the page
    /// has loaded, its scroll view has one scale and does not zoom.
    @MainActor
    func testThePageDoesNotZoom() async throws {
        let page = try page("https://fest.example/form")
        let web = FormWeb(page: page, dark: false, background: .white)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 700))
        web.webView.frame = window.bounds
        window.addSubview(web.webView)
        window.isHidden = false
        let html = #"<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><input style="font-size: 12px"></body></html>"#
        web.webView.loadHTMLString(html, baseURL: page.address)
        let scroll = web.webView.scrollView
        // Up to 30 s: the first web view of a simulator just started takes several seconds.
        for _ in 0..<600 where web.phase != .shown || scroll.maximumZoomScale != scroll.minimumZoomScale {
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTAssertEqual(web.phase, .shown)
        let viewport = try await web.webView.evaluateJavaScript(#"document.querySelector('meta[name="viewport"]').content"#) as? String
        XCTAssertEqual(viewport, "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no")
        XCTAssertEqual(scroll.maximumZoomScale, scroll.minimumZoomScale)
    }

    func testALinkOutOfTheFormOpensAsAnyLinkOfTheApp() {
        XCTAssertEqual(FormPage.outside(URL(string: "https://festival.example/privacy")!), .browser(URL(string: "https://festival.example/privacy")!))
        XCTAssertEqual(FormPage.outside(URL(string: "HTTP://festival.example")!), .browser(URL(string: "HTTP://festival.example")!))
        XCTAssertEqual(FormPage.outside(URL(string: "mailto:a@b.example")!), .external(URL(string: "mailto:a@b.example")!))
        XCTAssertEqual(FormPage.outside(URL(string: "tel:112")!), .external(URL(string: "tel:112")!))
        for other in ["sms:112", "about:blank", "data:text/html,x", "https://user@festival.example/privacy"] {
            XCTAssertNil(FormPage.outside(URL(string: other)!), other)
        }
    }
}

/// The form's link, its block and its kill switch, over a store holding the `forms` feed.
@MainActor
final class FormContentTests: XCTestCase {
    private func snapshot(blocks: [Block], killSwitches: [String]? = nil, formsUrl: String? = "https://fest.example/form") throws -> LayoutSnapshot {
        var s = try JSONDecoder().decode(LayoutSnapshot.self, from: Fixtures.bundle.snapshot(locale: "en"))
        s.screens = [Screen(id: "x", title: "X", blocks: blocks)]
        s.killSwitches = killSwitches
        s.event.formsUrl = formsUrl
        return s
    }

    private func store() throws -> ContentStore {
        let store = try Fixtures.store()
        _ = try store.store.seed(locale: "en", bundleId: "forms", snapshot: Fixtures.bundle.snapshot(locale: "en"), feeds: [FormFixtures.page])
        return store
    }

    private var formBlock: Block { .form(FormBlock(id: "fb", props: FormProps(formId: FormFixtures.formId))) }
    private func button(_ formId: String, label: String? = nil) -> Block {
        .button(ButtonBlock(id: "b-\(formId)", props: ButtonProps(link: LinkTarget(kind: .form, formId: formId, label: label))))
    }

    private func shows(_ block: Block, _ content: ResolvedContent) -> Bool {
        BlockRegistry.hasContent(block, content: content, moment: MomentState(moment: .before), now: Fixtures.beforeFestival)
    }

    func testALinkToAFormInTheFeedOpensIt() throws {
        let s = try snapshot(blocks: [button(FormFixtures.formId)])
        let content = Resolver.resolve(snapshot: s, store: try store().store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertEqual(content.forms[FormFixtures.formId]?.key, "contact")
        XCTAssertEqual(content.formsUrl, "https://fest.example/form")
        let link = ResolvedLink.resolve(LinkTarget(kind: .form, formId: FormFixtures.formId), content: content)
        XCTAssertEqual(link, ResolvedLink(title: "Write to us", destination: .route(.form(FormFixtures.formId))))
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .form, formId: FormFixtures.formId, label: "Volunteer"), content: content)?.title, "Volunteer")
        XCTAssertTrue(shows(s.screens[0].blocks[0], content))
    }

    func testAFormWithoutATitleIsCalledAfterTheEvent() {
        var content = ResolvedContent()
        var form = FormFixtures.form
        form.title = nil
        content.forms[form.id] = form
        content.eventName = "Demo Festival"
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .form, formId: form.id), content: content)?.title, "Demo Festival")
    }

    func testALinkToAFormNotInTheFeedRendersNothing() throws {
        let missing = "f0a00000-0000-4000-8000-000000000099"
        let s = try snapshot(blocks: [button(missing), .form(FormBlock(id: "fb", props: FormProps(formId: missing)))])
        let content = Resolver.resolve(snapshot: s, store: try store().store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .form, formId: missing), content: content))
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .form), content: content), "a link without a form")
        for block in s.screens[0].blocks { XCTAssertFalse(shows(block, content)) }
    }

    func testOnlyTheFormsTheBlocksNameAreResolved() throws {
        let s = try snapshot(blocks: [])
        let content = Resolver.resolve(snapshot: s, store: try store().store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertEqual(content.forms, [:])
    }

    func testTheKillSwitchHidesTheBlockAndTheLink() throws {
        let s = try snapshot(blocks: [formBlock, button(FormFixtures.formId)], killSwitches: ["block:form@1"])
        let content = Resolver.resolve(snapshot: s, store: try store().store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertEqual(content.forms, [:])
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .form, formId: FormFixtures.formId), content: content))
        for block in s.screens[0].blocks { XCTAssertFalse(shows(block, content)) }
        let on = Resolver.resolve(snapshot: try snapshot(blocks: [formBlock]), store: try store().store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertNotNil(on.forms[FormFixtures.formId])
    }

    /// A form's page is the website's: without the server's address for it the app offers no
    /// form, rather than a button that opens nothing. The website's own address is no substitute.
    func testWithoutAnAddressForItsPageAFormIsNotOffered() throws {
        var s = try snapshot(blocks: [formBlock, button(FormFixtures.formId)], formsUrl: nil)
        s.event.siteUrl = "https://fest.example/"
        let none = Resolver.resolve(snapshot: s, store: try store().store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertNil(none.formsUrl)
        XCTAssertEqual(none.forms, [:])
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .form, formId: FormFixtures.formId), content: none))
        for block in s.screens[0].blocks { XCTAssertFalse(shows(block, none)) }
    }

    func testAFormLinkOpensASheetOverTheTabAndEachOpeningIsNew() {
        let router = Router()
        router.selectedTab = "home"
        router.push(.screen("info"))
        router.push(.form(FormFixtures.formId))
        XCTAssertEqual(router.path(for: "home"), [.screen("info")], "nothing pushed: the screen stays under the sheet")
        let first = router.form
        XCTAssertEqual(first?.formId, FormFixtures.formId)
        router.form = nil
        router.push(.form(FormFixtures.formId))
        XCTAssertNotEqual(router.form?.id, first?.id, "a new opening, which loads the page anew")
    }
}
