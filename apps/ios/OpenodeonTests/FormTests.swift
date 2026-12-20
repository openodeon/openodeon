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

/// What the app's web view may do on a form's page.
final class FormPageTests: XCTestCase {
    private let event = FormFixtures.eventId
    private let id = FormFixtures.formId

    private func page(_ formsUrl: String, dark: Bool = false) throws -> FormPage {
        try XCTUnwrap(FormPage(formsUrl: formsUrl, key: "contact", dark: dark), formsUrl)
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
}

/// The form's kill switch, over a store holding the `forms` feed.
@MainActor
final class FormContentTests: XCTestCase {
    private func snapshot(blocks: [Block], killSwitches: [String]? = nil) throws -> LayoutSnapshot {
        var s = try JSONDecoder().decode(LayoutSnapshot.self, from: Fixtures.bundle.snapshot(locale: "en"))
        s.screens = [Screen(id: "x", title: "X", blocks: blocks)]
        s.killSwitches = killSwitches
        s.event.formsUrl = "https://fest.example/form"
        return s
    }

    private func store() throws -> ContentStore {
        let store = try Fixtures.store()
        _ = try store.store.seed(locale: "en", bundleId: "forms", snapshot: Fixtures.bundle.snapshot(locale: "en"), feeds: [FormFixtures.page])
        return store
    }

    private var formBlock: Block { .form(FormBlock(id: "fb", props: FormProps(formId: FormFixtures.formId))) }
    private func button(_ formId: String) -> Block {
        .button(ButtonBlock(id: "b-\(formId)", props: ButtonProps(link: LinkTarget(kind: .form, formId: formId))))
    }

    private func shows(_ block: Block, _ content: ResolvedContent) -> Bool {
        BlockRegistry.hasContent(block, content: content, moment: MomentState(moment: .before), now: Fixtures.beforeFestival)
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
}
