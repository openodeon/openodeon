import OpenodeonCore
import SwiftUI
import XCTest
@testable import Openodeon

final class GateTests: XCTestCase {
    func testKillSwitches() {
        let k = KillSwitches(["block:lineup@1", "block:form@1", "nonsense"])
        XCTAssertEqual(k.blocks, ["lineup@1", "form@1"])
    }
}

final class MomentTests: XCTestCase {
    /// One case of packages/schema/vectors/lifecycle.json through the app's wrapper;
    /// crates/core/tests/vectors.rs runs them all.
    func testMomentComesFromTheCore() {
        let event = EventInfo(SnapshotEvent(id: "e7e00000-0000-4000-8000-000000000001", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"],
                                            startsOn: "2027-07-09", endsOn: "2027-07-09", dayStartsAt: "06:00"))
        let state = MomentState.evaluate(event, now: EventTime.parse("2027-07-09T12:00:00Z")!)
        XCTAssertEqual(state.moment, .during)
        XCTAssertEqual(state.windowStart, EventTime.parse("2027-07-08T22:00:00Z"))
        XCTAssertEqual(state.nextTransition, EventTime.parse("2027-07-10T04:00:00Z"))
    }

    /// A venue is always `open`: no window, so a countdown to the edition has no target, and no
    /// dates in the home bar.
    @MainActor
    func testAVenueIsOpen() {
        let event = EventInfo(SnapshotEvent(id: "e7e00000-0000-4000-8000-000000000001", perpetual: true, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "00:00"))
        let state = MomentState.evaluate(event, now: EventTime.parse("2027-07-09T12:00:00Z")!)
        XCTAssertEqual(state.moment, .open)
        XCTAssertNil(state.windowStart)
        XCTAssertNil(state.nextTransition)
        XCTAssertTrue(state.shows([.open]))
        XCTAssertFalse(state.shows([.before, .during, .after]))
        XCTAssertNil(CountdownBlockView.target(CountdownBlock(id: "c", props: CountdownProps(to: .editionStart)), moment: state))
        XCTAssertNotNil(CountdownBlockView.target(CountdownBlock(id: "c", props: CountdownProps(to: .custom, at: "2027-08-01T20:00:00Z")), moment: state))
    }

    /// A venue's days name any other year than that of the current festival day; a festival's
    /// never do.
    func testAVenuesDayOfAnotherYearNamesItsYear() throws {
        let venue = EventInfo(SnapshotEvent(id: "e", perpetual: true, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "06:00"))
        let year = venue.labelYear(at: try XCTUnwrap(EventTime.parse("2026-11-24T12:00:00Z")))
        XCTAssertEqual(year, 2026)
        // 05:00 in Paris on 1 January is still 31 December's festival day.
        XCTAssertEqual(venue.labelYear(at: try XCTUnwrap(EventTime.parse("2027-01-01T04:00:00Z"))), 2026)
        let en = Locale(identifier: "en_GB")
        XCTAssertEqual(EventTime.dayLabel("2026-12-05", locale: en, year: year), EventTime.dayLabel("2026-12-05", locale: en))
        XCTAssertFalse(EventTime.dayLabel("2026-12-05", locale: en, year: year).contains("2026"))
        XCTAssertTrue(EventTime.dayLabel("2027-01-15", locale: en, year: year).contains("2027"))
        let festival = EventInfo(SnapshotEvent(id: "e", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "06:00"))
        XCTAssertNil(festival.labelYear(at: try XCTUnwrap(EventTime.parse("2026-11-24T12:00:00Z"))))
    }

    /// The query context carries the snapshot's seasons, which a query's `seasonId` is resolved with.
    func testAQueryOfASeasonResolvesWithTheSnapshotsSeasons() throws {
        let event = EventInfo(SnapshotEvent(id: "e", perpetual: true, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"],
                                            seasons: ["s1": SnapshotSeason(name: "2026/27", startsOn: "2026-09-01", endsOn: "2027-06-30")], dayStartsAt: "06:00"))
        let ctx = QueryContext(event: event, now: try XCTUnwrap(EventTime.parse("2026-11-24T12:00:00Z"))).json
        // 04:00 in Paris on 1 September belongs to 31 August, before the season.
        let items = #"[{"id":"before","startsAt":"2026-09-01T02:00:00Z"},{"id":"in","startsAt":"2026-09-01T04:30:00Z"}]"#
        let ids = { (season: String) throws -> [String] in
            let out = try resolveQuery(query: #"{"source":"sessions","filter":{"seasonId":"\#(season)"}}"#, items: items, context: ctx)
            let list = try JSONSerialization.jsonObject(with: Data(out.utf8)) as? [[String: Any]] ?? []
            return list.compactMap { $0["id"] as? String }
        }
        XCTAssertEqual(try ids("s1"), ["in"])
        XCTAssertEqual(try ids("gone"), [])
    }

    func testPlacementMoments() {
        let during = MomentState(moment: .during)
        XCTAssertTrue(during.shows(nil))
        XCTAssertTrue(during.shows([]))
        XCTAssertTrue(during.shows([.before, .during]))
        XCTAssertFalse(during.shows([.after]))
    }

    /// The cases of packages/schema/vectors/query.json that filter sessions by `day` or `today`
    /// alone: the timed sessions the core returns are those the app puts on that festival day.
}

final class ThemeTests: XCTestCase {
    private let theme = AppTheme(
        colors: ThemeColors(background: "#ffffff", primary: "#c2185b"),
        radius: .large, density: .compact, fontDesign: .rounded, motion: .subtle
    )

    func testTokens() {
        let light = ThemeEngine.tokens(for: theme, reduceMotion: false)
        XCTAssertEqual(light.colors.primary, Color(hex: "#c2185b"))
        XCTAssertEqual(light.colors.background, Color(hex: "#ffffff"))
        XCTAssertEqual(light.colors.text, Color(hex: ThemeEngine.shell.text!), "an absent colour keeps the shell's")
        XCTAssertEqual(light.radius, 20)
        XCTAssertEqual(light.density, 0.8)
        XCTAssertEqual(light.fontDesign, .rounded)
        XCTAssertEqual(light.motion, .subtle)
        XCTAssertEqual(light.colorScheme, .light)
        XCTAssertEqual(ThemeEngine.radius(nil), 12)
    }

    func testColorSchemeFollowsTheBackground() {
        XCTAssertEqual(ThemeEngine.colorScheme(background: "#ffffff"), .light)
        XCTAssertEqual(ThemeEngine.colorScheme(background: "#f4f4f5"), .light)
        XCTAssertEqual(ThemeEngine.colorScheme(background: "#09090b"), .dark)
        XCTAssertEqual(ThemeEngine.colorScheme(background: "#1e1b4b"), .dark)
        XCTAssertEqual(ThemeEngine.colorScheme(background: "nope"), .light)
        XCTAssertEqual(ThemeEngine.colorScheme(background: nil), .light)
        var dark = theme
        dark.colors.background = "#0a0a0a"
        XCTAssertEqual(ThemeEngine.tokens(for: dark, reduceMotion: false).colorScheme, .dark)
        // An absent background keeps the shell's, which is light.
        XCTAssertEqual(ThemeEngine.tokens(for: ThemeEngine.defaultTheme, reduceMotion: false).colorScheme, .light)
    }

    func testReduceMotionWins() {
        XCTAssertEqual(ThemeEngine.tokens(for: theme, reduceMotion: true).motion, .off)
        XCTAssertNil(ThemeEngine.tokens(for: theme, reduceMotion: true).animation())
        XCTAssertEqual(ThemeEngine.motion(.full, reduceMotion: false), .full)
        XCTAssertEqual(ThemeEngine.motion(.unknown("x"), reduceMotion: false), .full)
    }

    /// packages/schema/vectors/foregrounds.json through the app's derivation: the app picks the
    /// foregrounds the schema, the website and Android pick.
    func testTheForegroundVectorsHold() throws {
        struct Vectors: Decodable {
            struct Case: Decodable {
                var name: String
                var palette: [String: String]
                var expected: [String: String]
            }
            var cases: [Case]
        }
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/schema/vectors/foregrounds.json")
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: file))
        XCTAssertFalse(vectors.cases.isEmpty)
        for c in vectors.cases {
            let p = c.palette
            let fg = ThemeEngine.HexPalette(ThemeColors(
                background: p["background"], surface: p["surface"], surfaceRaised: p["surfaceRaised"], border: p["border"],
                text: p["text"], muted: p["muted"], primary: p["primary"], onPrimary: p["onPrimary"],
                accent: p["accent"], onAccent: p["onAccent"]
            )).foregrounds
            let got = ["primaryText": fg.primaryText, "primaryIcon": fg.primaryIcon, "accentText": fg.accentText, "accentIcon": fg.accentIcon]
            XCTAssertEqual(got.mapValues { $0.lowercased() }, c.expected.mapValues { $0.lowercased() }, c.name)
        }
    }

    /// The tokens carry the foregrounds of the palette with the shell's colours where it sets none.
    func testTokensCarryTheForegrounds() {
        let cream = AppTheme(colors: ThemeColors(background: "#f2e7cc", surface: "#ebdcb8", surfaceRaised: "#f8f1df", text: "#3b2a12",
                                                 primary: "#ffb800", onPrimary: "#000000", accent: "#00602b"),
                             density: .regular, fontDesign: .default, motion: .full)
        let colors = ThemeEngine.tokens(for: cream, reduceMotion: false).colors
        XCTAssertEqual(colors.primary, Color(hex: "#ffb800"), "the fill keeps the colour")
        XCTAssertEqual(colors.primaryText, Color(hex: "#00602b"))
        XCTAssertEqual(colors.primaryIcon, Color(hex: "#00602b"))
        XCTAssertEqual(colors.accentText, Color(hex: "#00602b"))
        let shell = ThemeEngine.tokens(for: ThemeEngine.defaultTheme, reduceMotion: false).colors
        XCTAssertEqual(shell.primaryText, Color(hex: ThemeEngine.shell.primary!))
    }

    func testIconsFollowTheTable() {
        XCTAssertEqual(AppIcon.known.count, 20)
        XCTAssertEqual(AppIcon.home.systemImage, "house")
        XCTAssertEqual(AppIcon.accessibility.systemImage, "figure.roll")
        XCTAssertEqual(AppIcon.unknown("rocket").systemImage, "square.grid.2x2")
        for icon in AppIcon.known { XCTAssertNotNil(UIImage(systemName: icon.systemImage), icon.rawValue) }
    }
}

@MainActor
final class RegistryTests: XCTestCase {
    func testEveryAppBlockTypeHasAView() {
        XCTAssertEqual(BlockRegistry.app.types, Set(ClientInfo.rendered))
        XCTAssertEqual(BlockRegistry.app.types.union(ClientInfo.notRendered), Set(Capabilities.blockTypes))
        XCTAssertEqual(ClientInfo(version: "1", build: 1).capsHash, ClientInfo.renderedHash)
        // Every app type is drawn: the hash is the generated one, which every server knows
        // without a record.
        XCTAssertTrue(ClientInfo.notRendered.isEmpty)
        XCTAssertEqual(ClientInfo.renderedHash, Capabilities.capsHash)
    }

    func testUnknownAndUndecodableBlocksAreLeftOut() throws {
        let json = """
        {"id":"s","title":"S","blocks":[
          {"id":"a","type":"lineup@9","props":{}},
          {"id":"b","type":"schedule@1","props":{"query":42}},
          {"id":"c","type":"richText@1","variant":"glossy","props":{"body":"Hi"}},
          {"id":"d","type":"button@1","props":{"link":{"kind":"url","url":"https://x.test"}}},
          "not a block"
        ]}
        """
        let screen = try JSONDecoder().decode(Screen.self, from: Data(json.utf8))
        XCTAssertEqual(screen.blocks.map(\.id), ["c", "d"])
        for block in screen.blocks { XCTAssertNotNil(BlockRegistry.app.render(block), "an unknown variant renders the default") }
    }

    func testDataBlocksWithoutItemsShowNothing() {
        let schedule = Block.schedule(ScheduleBlock(id: "s", props: ScheduleProps(heading: "Sched", query: DataQuery(source: .sessions))))
        let moment = MomentState(moment: .during)
        XCTAssertFalse(BlockRegistry.hasContent(schedule, content: .empty, moment: moment, now: Date()))
        var content = ResolvedContent()
        content.blocks["s"] = .sessions([])
        XCTAssertFalse(BlockRegistry.hasContent(schedule, content: content, moment: moment, now: Date()))
        let hidden = Block.richText(RichTextBlock(id: "r", props: RichTextProps(body: "x"), moments: [.after]))
        XCTAssertFalse(BlockRegistry.hasContent(hidden, content: content, moment: moment, now: Date()))
        let button = Block.button(ButtonBlock(id: "b", props: ButtonProps(link: LinkTarget(kind: .screen, screenId: "info"))))
        XCTAssertFalse(BlockRegistry.hasContent(button, content: content, moment: moment, now: Date()), "a screen the app does not have")
        content.screenTitles["info"] = "Information"
        XCTAssertTrue(BlockRegistry.hasContent(button, content: content, moment: moment, now: Date()))
    }

    func testABlockLinkOpensAScreenAndNeverAPageOfTheWebsite() {
        var content = ResolvedContent()
        content.screenTitles = ["info": "Information"]
        content.pageUrls["p"] = URL(string: "https://fest.example/en/tickets")!
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .screen, screenId: "info"), content: content),
                       ResolvedLink(title: "Information", destination: .route(.screen("info"))))
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .screen, screenId: "info", label: "Practical"), content: content)?.title, "Practical")
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .screen, screenId: "missing"), content: content))
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .page, pageId: "p"), content: content))
    }

    func testAPageLinkInMarkdownOpensItsWebsiteAddress() {
        var content = ResolvedContent()
        content.pageUrls = Resolver.pageUrls(SnapshotEvent(id: "e7e00000-0000-4000-8000-000000000001", perpetual: false, timeZone: "UTC", defaultLocale: "en", enabledLocales: ["en"],
                                                                  pageUrls: ["p": "https://fest.example/en/tickets", "bad": "javascript:x"], dayStartsAt: "00:00"))
        XCTAssertEqual(content.pageUrls.keys.sorted(), ["p"], "only web addresses")
        let s = MarkdownText.inline(pageUrls: content.pageUrls, "[a](page:p) [b](page:missing)")
        XCTAssertEqual(s.runs.compactMap(\.link).map(\.absoluteString), ["https://fest.example/en/tickets"])
    }

    func testSvgPicturesLoadAsRenditions() {
        let svg = try! JSONDecoder().decode(MediaUpsert.self, from: Fixtures.json([
            "id": "m", "fileId": "f", "contentType": "image/svg+xml", "url": "https://cdn.example/m",
            "schemaVersion": 1, "updatedAt": "2026-11-14T00:00:00Z", "size": 100,
        ]))
        XCTAssertEqual(MediaURL.image(svg, points: 100, scale: 3)?.absoluteString, "https://cdn.example/m/w288.webp")
    }

    private func picture(_ id: String, width: Int? = nil, type: String = "image/jpeg") -> MediaUpsert {
        MediaUpsert(id: id, fileId: "f", contentType: type, size: 1, width: width, height: width, schemaVersion: 1, url: "https://cdn.example/\(id)", updatedAt: "2026-11-14T00:00:00Z")
    }

    /// Views of about the same size ask for one file: a picture has four addresses in the app.
    func testViewsOfAboutTheSameSizeShareOneRendition() {
        let photo = picture("m", width: 4000)
        let width = { (points: CGFloat, scale: CGFloat) in MediaURL.image(photo, points: points, scale: scale).flatMap(MediaURL.width) }
        // Every row's thumbnail, whatever its size and the screen's scale.
        XCTAssertEqual([48, 56, 72, 84, 96, 104].map { width($0, 3) }, Array(repeating: 288, count: 6))
        XCTAssertEqual([48, 96, 144].map { width($0, 2) }, [288, 288, 288])
        // A grid's card, then a full-width card, a detail's header and what a tap loads.
        XCTAssertEqual([120, 174, 213].map { width($0, 3) }, [640, 640, 640])
        XCTAssertEqual([353, 361, 393, 400, 430, 440].map { width($0, 3) }, Array(repeating: 1280, count: 6))
        XCTAssertEqual(width(375, 2), 1280)
        // The viewer, and anything wider than the widest.
        XCTAssertEqual([852, 956, 2000].map { width($0, 3) }, [2560, 2560, 2560])
        // No wider than the first that holds the whole picture: a wider one is the same pixels.
        let small = picture("s", width: 1000)
        XCTAssertEqual([56, 393, 852].map { MediaURL.image(small, points: $0, scale: 3).flatMap(MediaURL.width) }, [288, 1280, 1280])
        XCTAssertEqual(MediaURL.image(picture("i", width: 200), points: 852, scale: 3)?.absoluteString, "https://cdn.example/i/w288.webp")
        XCTAssertNil(MediaURL.width(of: URL(string: "https://cdn.example/m")!))
    }

    /// A view draws at once what memory holds of its picture: a wider rendition as the picture
    /// itself, a narrower one until its own has loaded.
    func testAViewDrawsTheRenditionAlreadyHeld() async {
        let base = URL(string: "https://cdn.example/held-\(UUID().uuidString)")!
        let image = { (side: CGFloat) in UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in } }
        let cache = ImageCache.shared
        XCTAssertNil(cache.held(renditionOf: MediaURL.rendition(base, width: 1280)))
        let thumb = image(2)
        await cache.keep(thumb, for: MediaURL.rendition(base, width: 288))
        let narrower = cache.held(renditionOf: MediaURL.rendition(base, width: 1280))
        XCTAssertTrue(narrower?.image === thumb)
        XCTAssertEqual(narrower?.covers, false)
        XCTAssertEqual(cache.held(renditionOf: MediaURL.rendition(base, width: 288))?.covers, true)
        let full = image(4)
        await cache.keep(full, for: MediaURL.rendition(base, width: 2560))
        let wider = cache.held(renditionOf: MediaURL.rendition(base, width: 640))
        XCTAssertTrue(wider?.image === full)
        XCTAssertEqual(wider?.covers, true)
        // Its own rendition comes before a wider one.
        let own = image(3)
        await cache.keep(own, for: MediaURL.rendition(base, width: 640))
        XCTAssertTrue(cache.held(renditionOf: MediaURL.rendition(base, width: 640))?.image === own)
    }

    /// Fetched ahead: the heroes at the screen's width first, then every picture's thumbnail.
    func testPicturesFetchedAhead() {
        let media = ["b": picture("b", width: 3000), "a": picture("a", width: 3000), "doc": picture("doc", type: "application/pdf")]
        XCTAssertEqual(MediaURL.ahead(media, wide: ["b", "gone"], points: 393, scale: 3).map(\.absoluteString), [
            "https://cdn.example/b/w1280.webp", "https://cdn.example/a/w288.webp", "https://cdn.example/b/w288.webp",
        ])
    }

    /// Nothing is fetched ahead while a view waits for its picture.
    func testAViewsPictureComesBeforeThoseFetchedAhead() async throws {
        let base = URL(string: "https://cdn.example/order-\(UUID().uuidString)")!
        let shown = base.appending(path: "held"), ahead = [base.appending(path: "a"), base.appending(path: "b")]
        HeldProtocol.reset()
        let cache = ImageCache(protocols: [HeldProtocol.self])
        let view = Task { await cache.image(for: shown) }
        try await HeldProtocol.wait { $0.started == [shown] }
        await cache.fetchAhead(ahead)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(HeldProtocol.state.started, [shown])
        HeldProtocol.release()
        let image = await view.value
        XCTAssertNotNil(image)
        try await HeldProtocol.wait { Set($0.started) == Set([shown] + ahead) }
    }

    /// A picture's request stops when the last view waiting for it has gone.
    func testAPictureNoViewWaitsForStopsLoading() async throws {
        let shown = URL(string: "https://cdn.example/gone-\(UUID().uuidString)/held")!
        HeldProtocol.reset()
        let cache = ImageCache(protocols: [HeldProtocol.self])
        let first = Task { await cache.image(for: shown) }
        let second = Task { await cache.image(for: shown) }
        try await HeldProtocol.wait { $0.started == [shown] }
        first.cancel()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(HeldProtocol.state.stopped, [])
        second.cancel()
        try await HeldProtocol.wait { $0.stopped == [shown] }
        let image = await second.value
        XCTAssertNil(image)
    }

    /// A ThumbHash decodes to the pixels the format's reference decoder gives.
    func testAThumbHashIsItsPicture() throws {
        let opaque = try XCTUnwrap(ThumbHash.rgba([UInt8](Data(base64Encoded: "HggKLJpwdndwd3d3d3aQgAn4hw==")!)))
        XCTAssertEqual([opaque.width, opaque.height], [32, 18])
        XCTAssertEqual(Array(opaque.rgba[0..<8]), [0, 0, 61, 255, 0, 0, 65, 255])
        XCTAssertEqual(Array(opaque.rgba.suffix(4)), [240, 227, 105, 255])
        let clear = try XCTUnwrap(ThumbHash.rgba([UInt8](Data(base64Encoded: "YeiGPQhJU3ZAmHh4d2W/94yHf3WIeIiIeA==")!)))
        XCTAssertEqual([clear.width, clear.height], [32, 32])
        XCTAssertEqual(Array(clear.rgba[0..<8]), [208, 24, 43, 255, 208, 25, 43, 255])
        XCTAssertEqual(Array(clear.rgba.suffix(4)), [195, 97, 167, 26])
        let image = try XCTUnwrap(ThumbHash.image("HggKLJpwdndwd3d3d3aQgAn4hw=="))
        XCTAssertEqual(image.cgImage.map { [$0.width, $0.height] }, [32, 18])
        XCTAssertTrue(ThumbHash.image("HggKLJpwdndwd3d3d3aQgAn4hw==") === image, "decoded once")
        XCTAssertNil(ThumbHash.image(nil))
        XCTAssertNil(ThumbHash.image("AAA="))
        XCTAssertNil(ThumbHash.image("not base64"))
    }

    func testLinkTargets() {
        var content = ResolvedContent()
        content.entities["p1"] = EntityRef(entity: .participant, id: "p1", title: "Aurore")
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .entity, entity: .participant, id: "p1"), content: content),
                       ResolvedLink(title: "Aurore", destination: .route(.participant("p1"))))
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .entity, entity: .participant, id: "gone"), content: content))
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .url, url: "https://tickets.example/a"), content: content)?.title, "tickets.example")
        XCTAssertNil(ResolvedLink.resolve(LinkTarget(kind: .url, url: "javascript:alert(1)"), content: content))
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .email, email: "hi@x.test"), content: content)?.destination, .external(URL(string: "mailto:hi@x.test")!))
        XCTAssertEqual(ResolvedLink.resolve(LinkTarget(kind: .phone, phone: "+33 1 23"), content: content)?.destination, .external(URL(string: "tel:+33123")!))
    }

    func testVideoAddresses() {
        XCTAssertEqual(VideoBlockView.playerURL(URL(string: "https://www.youtube.com/watch?v=dQw4w9WgXcQ")!)?.host(), "www.youtube-nocookie.com")
        XCTAssertEqual(VideoBlockView.playerURL(URL(string: "https://youtu.be/dQw4w9WgXcQ")!)?.path(), "/embed/dQw4w9WgXcQ")
        XCTAssertTrue(VideoBlockView.playerURL(URL(string: "https://vimeo.com/76979871")!)!.absoluteString.contains("dnt=1"))
        XCTAssertNil(VideoBlockView.playerURL(URL(string: "https://example.com/v.mp4")!))
    }
}

final class StringsTests: XCTestCase {
    func testCatalogLookupInTheContentLocale() {
        XCTAssertEqual(Strings(localeIdentifier: "en")("app.tab.more"), "More")
        XCTAssertEqual(Strings(localeIdentifier: "fr")("app.tab.more"), "Plus")
        XCTAssertEqual(Strings(localeIdentifier: "de-AT")("app.tab.more"), "Mehr", "a region falls back to its language")
        XCTAssertEqual(Strings(localeIdentifier: "ja")("app.tab.more"), "More", "an uncatalogued language reads English")
        XCTAssertEqual(Strings(localeIdentifier: "en").plural("app.schedule.sessions", 1), "1 session")
        XCTAssertEqual(Strings(localeIdentifier: "en").plural("app.schedule.sessions", 3), "3 sessions")
        XCTAssertEqual(Strings(localeIdentifier: "en")("app.schedule.timezone", ("timeZone", "Paris")), "Times in Paris")
    }

    func testOrganizerOverridesAreICU() {
        let t = Strings(localeIdentifier: "fr", overrides: [
            "app.tab.more": "Encore",
            "app.schedule.timezone": "Heure de {timeZone}",
            "app.schedule.sessions": "{count, plural, one {# concert} other {# concerts}}",
        ])
        XCTAssertEqual(t("app.tab.more"), "Encore")
        XCTAssertEqual(t("app.schedule.timezone", ("timeZone", "Paris")), "Heure de Paris")
        XCTAssertEqual(t.plural("app.schedule.sessions", 0), "0 concert", "French counts 0 as one")
        XCTAssertEqual(t.plural("app.schedule.sessions", 2), "2 concerts")
    }
}

final class MarkdownTests: XCTestCase {
    func testTheSubset() {
        let parts = MarkdownText.parse("""
        ## Getting there
        Take the **shuttle**.
        It runs late.

        - one
        - two
        1. first
        2. second
        > Quote
        ![Map](media:3ed1a000-0000-4000-8000-000000000002)
        ***
        """)
        XCTAssertEqual(parts, [
            .heading(level: 2, text: "Getting there"),
            .paragraph("Take the **shuttle**. It runs late."),
            .bullets(["one", "two"]),
            .numbered(["first", "second"]),
            .quote("Quote"),
            .image(alt: "Map", src: "media:3ed1a000-0000-4000-8000-000000000002"),
            .rule,
        ])
    }

    func testImagesComeFromMediaOrHttps() {
        XCTAssertEqual(
            MarkdownText.parse("![Poster](https://cdn.test/p.jpg \"A poster\")"),
            [.image(alt: "Poster", src: "https://cdn.test/p.jpg")],
            "an https image keeps its address and drops the title",
        )
        XCTAssertEqual(
            MarkdownText.parse("![Map](media:3ed1a000-0000-4000-8000-000000000002)"),
            [.image(alt: "Map", src: "media:3ed1a000-0000-4000-8000-000000000002")],
        )
    }

    func testLinksThatLeadNowhereKeepTheirText() {
        let s = MarkdownText.inline("[a](participant:1) [b](page:2) [c](https://x.test)")
        let links = s.runs.compactMap(\.link).map(\.absoluteString)
        XCTAssertEqual(links, ["participant:1", "https://x.test"])
        XCTAssertEqual(MarkdownText.excerpt("**Bold** words that go on and on", limit: 14), "Bold words…")
    }
}

@MainActor
final class ScheduleTests: XCTestCase {
    private let event = EventInfo(SnapshotEvent(id: "e", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "06:00"))
    private let now = EventTime.parse("2026-11-28T21:00:00Z")!

    private func session(_ id: String, _ start: String?, end: String? = nil) -> SessionUpsert {
        SessionUpsert(id: id, startsAt: start, endsAt: end, position: 0, status: .published, schemaVersion: 1, title: id, updatedAt: "2026-01-01T00:00:00Z")
    }

    private func data(variant: String? = nil, groupBy: ScheduleGroupBy? = .day, screen: Bool, day: String? = nil, favoritesOnly: Bool = false, mode: ScheduleMode = .grid) -> ScheduleData {
        let block = ScheduleBlock(id: "b", variant: variant, props: ScheduleProps(query: DataQuery(source: .sessions), groupBy: groupBy))
        var content = ResolvedContent.empty
        content.blocks["b"] = .sessions([
            session("fri", "2026-11-27T20:00:00Z"),
            session("sat", "2026-11-28T20:00:00Z"),
            // 00:30 in Paris on the 29th: still the 28th's festival day.
            session("late", "2026-11-28T23:30:00Z"),
            session("sun", "2026-11-29T20:00:00Z"),
            session("anytime", nil),
        ])
        let filters = ScheduleFilters()
        filters.day = day
        filters.favoritesOnly = favoritesOnly
        filters.mode = mode
        return ScheduleData(block: block, fillsScreen: screen, filters: filters, content: content, event: event, now: now,
                            favorites: [FavoriteKey.session("late"), FavoriteKey.session("sun")])
    }

    func testATimetablesTagFilterCountsTheDayShownAndDimsNothing() {
        let block = ScheduleBlock(id: "b", variant: "timetable", props: ScheduleProps(query: DataQuery(source: .sessions), filterByTagKind: "genre"))
        var content = ResolvedContent.empty
        func tagged(_ id: String, _ start: String, _ tag: String) -> SessionUpsert {
            var s = session(id, start)
            s.tagIds = [tag]
            return s
        }
        content.blocks["b"] = .sessions([tagged("fri-jazz", "2026-11-27T20:00:00Z", "jazz"), tagged("sat-rock", "2026-11-28T20:00:00Z", "rock"),
                                          tagged("sat-rock2", "2026-11-28T22:00:00Z", "rock")])
        for (i, tag) in ["jazz", "rock"].enumerated() {
            content.tags[tag] = TagUpsert(id: tag, kind: "genre", name: tag, position: i, schemaVersion: 1, updatedAt: "2026-01-01T00:00:00Z")
            content.tagOrder.append(tag)
        }
        let filters = ScheduleFilters()
        filters.day = "2026-11-28"
        let data = ScheduleData(block: block, fillsScreen: false, filters: filters, picks: FilterState(picks: ["tag": ["jazz"]]),
                                content: content, event: event, now: now, favorites: nil)
        XCTAssertTrue(data.timetable)
        XCTAssertEqual(data.controls.filters.first?.name, "Genre", "the kind as words")
        XCTAssertEqual(data.controls.counts["tag"], ["jazz": 0, "rock": 2], "the day shown's sessions")
        XCTAssertEqual(data.controls.kept, 0)
        XCTAssertFalse(data.controls.dimsEmpty, "a pick holds for every day: jazz stays pickable on Saturday")
        XCTAssertTrue(data.shown.isEmpty)
    }

    func testASessionRowOpensWhatIsOn() {
        // A label alone: the row leads nowhere.
        var doors = session("doors", "2026-11-28T18:00:00Z")
        doors.label = "Doors open"
        XCTAssertNil(Route.opening(doors))

        // Participants only: their one participant's screen stands for it.
        var set = session("set", "2026-11-28T20:00:00Z")
        set.participants = [SessionParticipant(participantId: "p", billing: .headliner)]
        XCTAssertEqual(Route.opening(set), .participant("p"))
        var linked = set
        linked.links = [Link(kind: .website, url: "https://example.org")]
        XCTAssertEqual(Route.opening(linked), .session("set"))
        var labelled = set
        labelled.label = "Acoustic set"
        XCTAssertEqual(Route.opening(labelled), .session("set"))
        var shared = set
        shared.participants?.append(SessionParticipant(participantId: "q", billing: .support))
        XCTAssertEqual(Route.opening(shared), .session("set"))

        // Activities: the session's own screen, which lists them and their other times.
        var screening = session("screening", "2026-11-28T20:00:00Z")
        screening.activityIds = ["film"]
        screening.participants = [SessionParticipant(participantId: "p", billing: .headliner)]
        XCTAssertEqual(Route.opening(screening), .session("screening"))
    }

    func testHeadlinersAreThoseBilledSoElseEveryParticipant() {
        var s = session("s", nil)
        s.participants = [SessionParticipant(participantId: "a", billing: .support), SessionParticipant(participantId: "b", billing: .headliner),
                          SessionParticipant(participantId: "c", billing: .support)]
        XCTAssertEqual(s.headlinerIds, ["b"])
        XCTAssertEqual(s.supportIds, ["a", "c"])
        s.participants = [SessionParticipant(participantId: "a", billing: .support), SessionParticipant(participantId: "c", billing: .support)]
        XCTAssertEqual(s.headlinerIds, ["a", "c"])
        XCTAssertEqual(s.supportIds, [])
    }

    func testARowNamesWhatElseIsOnAndHowManyTimesItsActivityIs() {
        var content = ResolvedContent.empty
        // A short before a feature, with a guest; the feature again the next day.
        var feature = session("feature", "2026-11-28T20:00:00Z")
        feature.activityIds = ["f1", "s1"]
        feature.participants = [SessionParticipant(participantId: "guest", billing: .headliner)]
        var again = session("again", "2026-11-29T18:00:00Z")
        again.activityIds = ["f1"]
        content.activities = Activities.briefs(
            [ActivityUpsert(id: "f1", title: "The Feature", schemaVersion: 1, position: 0, updatedAt: ""),
             ActivityUpsert(id: "s1", title: "A Short", schemaVersion: 1, position: 1, updatedAt: "")],
            sessions: [feature, again])
        content.participantNames = ["guest": "Mara Lind", "opener": "The Openers"]
        XCTAssertEqual(content.activities["f1"]?.sessions, 2)
        XCTAssertEqual(content.withNames(feature), ["A Short", "Mara Lind"])
        XCTAssertEqual(content.repeats(feature), 2)

        var gig = session("gig", nil)
        gig.participants = [SessionParticipant(participantId: "guest", billing: .headliner), SessionParticipant(participantId: "opener", billing: .support)]
        XCTAssertEqual(content.withNames(gig), ["The Openers"])
        XCTAssertNil(content.repeats(gig))

        // A label is beside the title, never "with".
        var night = gig
        night.label = "After dark"
        night.title = "Mara Lind"
        XCTAssertEqual(content.withNames(night), ["The Openers"])

        let t = Strings(localeIdentifier: "en")
        XCTAssertEqual(SessionMeta.line(feature, content: content, showPlace: true, strings: t, length: false), ["with A Short and Mara Lind", "2 times"])
        XCTAssertEqual(SessionMeta.line(night, content: content, showPlace: true, strings: t, length: false), ["After dark", "with The Openers"])
    }

    func testASessionShowsItsOwnMinimumAgeElseTheHighestOfItsActivities() {
        var s = session("s", nil)
        let a = ActivityUpsert(id: "a", title: "A", minimumAge: 12, schemaVersion: 1, position: 0, updatedAt: "")
        let b = ActivityUpsert(id: "b", title: "B", minimumAge: 16, schemaVersion: 1, position: 1, updatedAt: "")
        XCTAssertEqual(Activities.minimumAge(s, activities: [a, b]), 16)
        s.minimumAge = 18
        XCTAssertEqual(Activities.minimumAge(s, activities: [a, b]), 18)
        s.minimumAge = nil
        XCTAssertNil(Activities.minimumAge(s, activities: []))
    }

    func testACancelledSessionIsNoPerformance() {
        var cancelled = session("sat", "2026-11-28T22:00:00Z", end: "2026-11-28T23:00:00Z")
        cancelled.participants = [SessionParticipant(participantId: "p", billing: .headliner)]
        cancelled.cancelledAt = "2026-11-20T10:00:00Z"
        var later = session("sun", "2026-11-29T20:00:00Z", end: "2026-11-29T21:00:00Z")
        later.participants = [SessionParticipant(participantId: "p", billing: .headliner)]
        var content = ResolvedContent.empty
        content.performances = Resolver.performances([cancelled, later], event: event)
        XCTAssertEqual(content.performances["p"]?.map(\.sessionId), ["sun"])
        XCTAssertEqual(content.nextPerformance(of: "p", at: now)?.sessionId, "sun")
    }

    func testAParticipantIsOnTheSessionsOfTheActivitiesTheyTakePartIn() {
        // The workshop names nobody itself: its leader is on it through the activity.
        var workshop = session("sat", "2026-11-28T10:00:00Z", end: "2026-11-28T11:00:00Z")
        workshop.activityIds = ["kites"]
        var set = session("sun", "2026-11-29T20:00:00Z", end: "2026-11-29T21:00:00Z")
        set.participants = [SessionParticipant(participantId: "band", billing: .headliner)]
        set.activityIds = ["kites"]
        let through = ["kites": ["leader", "band"]]
        XCTAssertEqual(workshop.participantIds(through: through), ["leader", "band"])
        // Its own participants first, then its activities', each once.
        XCTAssertEqual(set.participantIds(through: through), ["band", "leader"])
        XCTAssertEqual(set.participantIds(through: [:]), ["band"])
        let days = Resolver.playingDays([workshop, set], event: event, through: through)
        XCTAssertEqual(days["leader"]?.count, 2)
        let performances = Resolver.performances([workshop, set], event: event, through: through)
        XCTAssertEqual(performances["leader"]?.map(\.sessionId), ["sat", "sun"])
        XCTAssertNil(Resolver.playingDays([workshop], event: event)["leader"])
    }

    func testAScheduleShowsOneDayAtATimeWhereItIsAScreenOrATimetable() {
        let stored = ScheduleMode.stored
        defer { ScheduleMode.stored = stored }

        // A list inside a page keeps every day.
        let inline = data(screen: false)
        XCTAssertFalse(inline.scoped)
        XCTAssertEqual(inline.shown.count, 5)

        // As the screen, it opens on the current festival day; a session without a day shows under each.
        let screen = data(screen: true)
        XCTAssertTrue(screen.scoped)
        XCTAssertFalse(screen.timetable)
        XCTAssertEqual(screen.day, "2026-11-28")
        XCTAssertEqual(screen.shown.map(\.id), ["sat", "late", "anytime"])
        XCTAssertEqual(screen.favoriteCounts, ["2026-11-28": 1, "2026-11-29": 1])

        // A picked day wins, one the sessions do not have does not, and the favorites filter narrows the day.
        XCTAssertEqual(data(screen: true, day: "2026-11-27").shown.map(\.id), ["fri", "anytime"])
        XCTAssertEqual(data(screen: true, day: "2026-12-24").day, "2026-11-28")
        XCTAssertEqual(data(screen: true, favoritesOnly: true).shown.map(\.id), ["late"])
        XCTAssertTrue(data(screen: true, day: "2026-11-27", favoritesOnly: true).shown.isEmpty)

        // A timetable is one day wherever it is, as a grid or as a list; grouped by place, a screen's list is not.
        XCTAssertTrue(data(variant: "timetable", groupBy: nil, screen: false).isGrid)
        let asList = data(variant: "timetable", groupBy: nil, screen: false, mode: .list)
        XCTAssertTrue(asList.scoped && asList.timetable && !asList.isGrid)
        XCTAssertFalse(data(groupBy: .place, screen: true).scoped)
    }

    func testACalendarMonthStartsOnTheLocalesFirstWeekday() {
        XCTAssertEqual(ScheduleDates.firstWeekday(Locale(identifier: "en_US")), 7)
        XCTAssertEqual(ScheduleDates.firstWeekday(Locale(identifier: "de_DE")), 1)
        // July 2027 starts on a Thursday.
        let sunday = ScheduleDates.grid("2027-07", first: 7)
        XCTAssertEqual(sunday.count, 5)
        XCTAssertEqual(sunday[0], [nil, nil, nil, nil, "2027-07-01", "2027-07-02", "2027-07-03"])
        XCTAssertEqual(sunday[4], ["2027-07-25", "2027-07-26", "2027-07-27", "2027-07-28", "2027-07-29", "2027-07-30", "2027-07-31"])
        let monday = ScheduleDates.grid("2027-07", first: 1)
        XCTAssertEqual(monday[0], [nil, nil, nil, "2027-07-01", "2027-07-02", "2027-07-03", "2027-07-04"])
        XCTAssertEqual(monday.last, ["2027-07-26", "2027-07-27", "2027-07-28", "2027-07-29", "2027-07-30", "2027-07-31", nil])
        XCTAssertEqual(ScheduleDates.grid("2028-02", first: 1).joined().compactMap { $0 }.count, 29)
    }

    func testACalendarOpensOnTodaysMonthWhileItHasSessionsToCome() {
        let days = ["2027-05-14", "2027-07-09", "2027-07-16", "2027-08-06"]
        XCTAssertEqual(ScheduleDates.openingMonth(days: days, today: "2027-07-10"), "2027-07")
        XCTAssertEqual(ScheduleDates.openingMonth(days: days, today: "2027-07-20"), "2027-08")
        XCTAssertEqual(ScheduleDates.openingMonth(days: days, today: "2027-12-01"), "2027-08")
        XCTAssertEqual(ScheduleDates.openingMonth(days: days, today: "2026-01-01"), "2027-05")
        XCTAssertNil(ScheduleDates.openingMonth(days: [], today: "2027-07-10"))
        let july = ["2027-07-09", "2027-07-16"]
        XCTAssertEqual(ScheduleDates.selectedDay(month: "2027-07", monthDays: july, today: "2027-07-10", asked: nil), "2027-07-16")
        XCTAssertEqual(ScheduleDates.selectedDay(month: "2027-07", monthDays: july, today: "2027-07-20", asked: nil), "2027-07-09")
        XCTAssertEqual(ScheduleDates.selectedDay(month: "2027-07", monthDays: july, today: "2027-07-10", asked: "2027-07-02"), "2027-07-02")
        XCTAssertEqual(ScheduleDates.selectedDay(month: "2027-07", monthDays: july, today: "2027-07-10", asked: "2027-08-02"), "2027-07-16")
    }

    func testAnAgendaGroupsByMonthThenDayInTheQuerysOrder() {
        let sessions = [
            session("a", "2027-07-16T18:00:00Z"), session("b", "2027-07-16T20:00:00Z"),
            session("c", "2027-08-06T18:00:00Z"), session("d", "2027-07-01T18:00:00Z"), session("e", nil),
        ]
        let months = ScheduleDates.months(sessions) { event.festivalDay(of: $0) }
        XCTAssertEqual(months.map(\.id), ["2027-07", "2027-08", "2027-07", ""])
        XCTAssertEqual(months[0].days.map(\.day), ["2027-07-16"])
        XCTAssertEqual(months[0].days[0].sessions.map(\.id), ["a", "b"])
        XCTAssertEqual(months[3].days[0].sessions.map(\.id), ["e"])
        XCTAssertEqual(EventTime.monthLabel("2027-07", locale: Locale(identifier: "en_US"), year: 2027), "July")
        XCTAssertEqual(EventTime.monthLabel("2028-01", locale: Locale(identifier: "en_US"), year: 2027), "January 2028")
        XCTAssertEqual(EventTime.monthLabel("2028-01", locale: Locale(identifier: "en_US")), "January")
    }

    func testTheSeasonChipsOfferTheSeasonsThatLeaveSomethingOut() {
        let seasons = ["s1": SnapshotSeason(name: "2026/27", startsOn: "2026-09-01", endsOn: "2027-06-30"),
                       "s2": SnapshotSeason(name: "2027/28", startsOn: "2027-09-01", endsOn: "2028-06-30")]
        let sessions = [session("june", "2027-06-11T17:00:00Z"), session("july", "2027-07-16T18:00:00Z"), session("sept", "2027-09-10T17:30:00Z")]
        let dayOf = { (s: SessionUpsert) in self.event.festivalDay(of: s) }
        let all = ScheduleDates.seasons(sessions, enabled: true, seasons: seasons, picked: nil, dayOf: dayOf)
        XCTAssertEqual(all.options.map(\.label), ["2026/27", "2027/28"])
        XCTAssertEqual(all.sessions.count, 3)
        XCTAssertEqual(ScheduleDates.seasons(sessions, enabled: true, seasons: seasons, picked: "s2", dayOf: dayOf).sessions.map(\.id), ["sept"])
        XCTAssertEqual(ScheduleDates.seasons(sessions, enabled: true, seasons: seasons, picked: "nope", dayOf: dayOf).sessions.count, 3)
        // One season holding every session leaves nothing out; off, or without seasons, there are none.
        XCTAssertTrue(ScheduleDates.seasons([sessions[2]], enabled: true, seasons: seasons, picked: nil, dayOf: dayOf).options.isEmpty)
        XCTAssertEqual(ScheduleDates.seasons(Array(sessions[1...]), enabled: true, seasons: seasons, picked: nil, dayOf: dayOf).options.map(\.value), ["s2"])
        XCTAssertTrue(ScheduleDates.seasons(sessions, enabled: false, seasons: seasons, picked: nil, dayOf: dayOf).options.isEmpty)
        XCTAssertTrue(ScheduleDates.seasons(sessions, enabled: true, seasons: [:], picked: nil, dayOf: dayOf).options.isEmpty)
    }

    func testAnAgendaOrCalendarIsNeverOneDayAtATime() {
        let agenda = data(variant: "agenda", screen: true)
        XCTAssertFalse(agenda.scoped)
        XCTAssertEqual(agenda.shown.count, 5)
        XCTAssertEqual(data(variant: "calendar", screen: true, favoritesOnly: true).shown.map(\.id), ["late", "sun"])
    }

    func testASessionIsOverOnlyOnceItHasEndedOnTheCurrentDay() {
        let d = data(screen: true)
        XCTAssertTrue(EventTime.isOver(session("a", "2026-11-28T19:00:00Z", end: "2026-11-28T20:00:00Z"), at: now))
        XCTAssertFalse(EventTime.isOver(session("b", "2026-11-28T20:30:00Z"), at: now))
        // Dimming needs the session to be on the day shown as today.
        XCTAssertFalse(d.isOver(session("fri", "2026-11-27T20:00:00Z", end: "2026-11-27T21:00:00Z")))
    }

    func testALengthReadsInHoursAndMinutesAsTheLocaleAbbreviatesThem() {
        let en = Locale(identifier: "en_US"), es = Locale(identifier: "es_ES")
        XCTAssertEqual(EventTime.length(minutes: 45, locale: en), "45 min")
        XCTAssertEqual(EventTime.length(minutes: 75, locale: en), "1 hr 15 min")
        XCTAssertEqual(EventTime.length(minutes: 360, locale: es), "6 h")
        XCTAssertEqual(EventTime.length(minutes: 75, locale: es), "1 h 15 min")
        XCTAssertNil(EventTime.length(minutes: 0, locale: en))
        let s = session("a", "2026-11-28T19:00:00Z", end: "2026-11-28T20:15:00Z")
        XCTAssertEqual(EventTime.length(s, locale: en), "1 hr 15 min")
        XCTAssertEqual(EventTime.spokenLength(s, locale: en), "1 hour, 15 minutes")
        XCTAssertNil(EventTime.length(session("b", "2026-11-28T19:00:00Z"), locale: en))
    }

    private func place(_ id: String, _ name: String) -> PlaceUpsert {
        PlaceUpsert(id: id, kind: .venue, name: name, schemaVersion: 1, position: 0, updatedAt: "2026-01-01T00:00:00Z")
    }

    func testARowLeavesOutThePlaceASessionIsNamedAfter() {
        var content = ResolvedContent.empty
        content.places = ["fair": place("fair", "Wine Fair"), "plaza": place("plaza", "Plaza del Pueblo")]
        var fair = session("Wine fair", "2026-11-28T15:00:00Z")
        fair.placeId = "fair"
        var contest = session("Thursday's contest", "2026-11-28T17:50:00Z")
        contest.placeId = "plaza"
        var accented = session("PLAZA DEL PUÉBLO", "2026-11-28T17:50:00Z")
        accented.placeId = "plaza"
        XCTAssertNil(SessionMeta.place(fair, content: content, showPlace: true))
        XCTAssertNil(SessionMeta.place(accented, content: content, showPlace: true))
        XCTAssertEqual(SessionMeta.place(contest, content: content, showPlace: true), "Plaza del Pueblo")
        XCTAssertNil(SessionMeta.place(contest, content: content, showPlace: false))
    }

    func testATimetableHasALaneOnlyForThePlacesItsSessionsAreAt() {
        let places = ["main": place("main", "Main"), "tent": place("tent", "Tent"), "plaza": place("plaza", "Plaza")]
        func at(_ id: String, _ placeId: String?, _ start: String, _ end: String) -> SessionUpsert {
            var s = session(id, start, end: end)
            s.placeId = placeId
            return s
        }
        let sessions = [
            at("a", "tent", "2026-11-28T18:00:00Z", "2026-11-28T19:00:00Z"),
            at("b", "main", "2026-11-28T18:30:00Z", "2026-11-28T20:00:00Z"),
            // Overlaps `b`: a second row in the lane.
            at("c", "main", "2026-11-28T19:00:00Z", "2026-11-28T19:30:00Z"),
            at("d", "gone", "2026-11-28T21:00:00Z", "2026-11-28T22:00:00Z"),
        ]
        let metrics = TimetableLayout.Metrics(leading: 30, trailing: 30, ruler: 28, header: 30, row: 62)
        let layout = TimetableLayout(sessions: sessions, places: places, placeOrder: ["plaza", "main", "tent"], noPlace: "Elsewhere",
                                     favorites: [FavoriteKey.session("c")], now: nil, timeZone: TimeZone(identifier: "Europe/Paris")!, metrics: metrics)
        // No lane for the plaza, which has no session here; one for the place that is not known.
        // The tent starts the day, so its lane comes first.
        XCTAssertEqual(layout.lanes.map(\.id), ["tent", "main", ""])
        XCTAssertEqual(layout.lanes.map(\.name), ["Tent", "Main", "Elsewhere"])
        XCTAssertEqual(layout.lanes.map(\.favorites), [0, 1, 0])
        XCTAssertEqual(layout.hours, 4)
        XCTAssertEqual(layout.opensAt, layout.axisStart)
        // The tent has one row, so the main lane starts one row down; main has two, so the last
        // lane starts two rows below it.
        XCTAssertEqual(layout.lanes[1].y - layout.lanes[0].y, 30 + 62 + 10)
        XCTAssertEqual(layout.lanes[2].y - layout.lanes[1].y, 30 + 2 * 62 + 10)
        let frames = Dictionary(uniqueKeysWithValues: layout.cards.map { ($0.id, $0.frame) })
        XCTAssertEqual(frames["a"]?.minX, 30)
        XCTAssertEqual(frames["c"]?.minX, 30 + 240)
        XCTAssertEqual(frames["c"]!.minY - frames["b"]!.minY, 62)
        XCTAssertEqual(layout.x(of: EventTime.parse("2026-11-28T18:30:00Z")!), 30 + 120)
        XCTAssertNil(layout.x(of: EventTime.parse("2026-11-28T23:30:00Z")!))
    }

    func testOnTheCurrentDayLanesGoByWhatIsLeftAndEndedOnesGoLast() {
        let places = ["entrance": place("entrance", "Entrance"), "kids": place("kids", "Kids"),
                      "main": place("main", "Main"), "tent": place("tent", "Tent")]
        func at(_ id: String, _ placeId: String, _ start: String, _ end: String?) -> SessionUpsert {
            var s = session(id, start, end: end)
            s.placeId = placeId
            return s
        }
        let sessions = [
            at("doors", "entrance", "2026-11-28T15:00:00Z", "2026-11-28T16:00:00Z"),
            at("kids", "kids", "2026-11-28T16:00:00Z", "2026-11-28T18:00:00Z"),
            at("opener", "main", "2026-11-28T17:00:00Z", "2026-11-28T18:00:00Z"),
            at("tent", "tent", "2026-11-28T18:00:00Z", "2026-11-28T19:00:00Z"),
            at("headliner", "main", "2026-11-28T21:00:00Z", "2026-11-28T22:30:00Z"),
        ]
        func lanes(_ now: String?) -> [String] {
            TimetableLayout(sessions: sessions, places: places, placeOrder: ["entrance", "kids", "main", "tent"], noPlace: "Elsewhere",
                            favorites: nil, now: now.flatMap(EventTime.parse), timeZone: TimeZone(identifier: "Europe/Paris")!,
                            metrics: .init(leading: 30, trailing: 30, ruler: 28, header: 30, row: 62)).lanes.map(\.id)
        }
        // Another day goes by each lane's first session.
        XCTAssertEqual(lanes(nil), ["entrance", "kids", "main", "tent"])
        // Lanes with something left go by their first session still to end; ended ones follow,
        // by their first session.
        XCTAssertEqual(lanes("2026-11-28T17:30:00Z"), ["kids", "main", "tent", "entrance"])
        // Main's opener has ended, so it goes by its headliner, after the tent.
        XCTAssertEqual(lanes("2026-11-28T18:00:00Z"), ["tent", "main", "entrance", "kids"])
        XCTAssertEqual(lanes("2026-11-28T19:30:00Z"), ["main", "entrance", "kids", "tent"])
    }

    /// packages/schema/vectors/timetable.json: the layout the app draws has the lanes, the ruler and
    /// the opening instant of the Rust core's rule, which the website and Android follow.
    func testTheSharedTimetableVectorsHold() throws {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/schema/vectors/timetable.json")
        let doc = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let cases = try XCTUnwrap(doc["cases"] as? [[String: Any]])
        for c in cases {
            let name = c["name"] as! String
            let sessions = (c["sessions"] as! [[String: Any]]).map { v in
                var s = session(v["id"] as! String, v["startsAt"] as? String, end: v["endsAt"] as? String)
                s.placeId = v["placeId"] as? String
                return s
            }
            let places = c["places"] as! [String]
            let now = (c["now"] as? String).flatMap(EventTime.parse)
            let zone = try XCTUnwrap(TimeZone(identifier: c["timeZone"] as! String))
            let expected = c["expected"] as! [String: Any]
            let lanes = (expected["lanes"] as! [Any]).map { $0 as? String ?? "" }
            let layout = TimetableLayout(sessions: sessions, places: [:], placeOrder: places, noPlace: "", favorites: nil, now: now, timeZone: zone,
                                         metrics: .init(leading: 30, trailing: 30, ruler: 28, header: 30, row: 62))
            XCTAssertEqual(layout.lanes.map(\.id), lanes, name)
            XCTAssertEqual(layout.axisStart, EventTime.parse(expected["axisStart"] as? String), name)
            XCTAssertEqual(layout.axisEnd, EventTime.parse(expected["axisEnd"] as? String), name)
            XCTAssertEqual(layout.opensAt, EventTime.parse(expected["opensAt"] as? String), name)
            // A card's row, from where it is drawn under its lane's name.
            let rows = expected["rows"] as! [String: Int]
            for card in layout.cards {
                let lane = layout.lanes.last { $0.y <= card.frame.minY }!
                XCTAssertEqual(Int(((card.frame.minY - lane.y - 30 - 4) / 62).rounded()), rows[card.id], "\(name): \(card.id)")
            }
        }
        XCTAssertGreaterThanOrEqual(cases.count, 7)
    }
}

/// Answers every request with a small picture, except an address ending in `held`, which waits
/// for `release`.
final class HeldProtocol: URLProtocol, @unchecked Sendable {
    struct State {
        var started: [URL] = []
        var stopped: [URL] = []
        var held: [HeldProtocol] = []
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var _state = State()

    static var state: State { lock.withLock { _state } }

    static func reset() { lock.withLock { _state = State() } }

    static func release() {
        let held = lock.withLock { let h = _state.held; _state.held = []; return h }
        for request in held { request.answer() }
    }

    /// Returns once `condition` holds, and throws when it does not within two seconds.
    static func wait(_ condition: @Sendable (State) -> Bool) async throws {
        for _ in 0..<100 {
            if condition(state) { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        throw URLError(.timedOut)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let held = request.url!.lastPathComponent == "held"
        Self.lock.withLock {
            Self._state.started.append(request.url!)
            if held { Self._state.held.append(self) }
        }
        if !held { answer() }
    }

    override func stopLoading() {
        Self.lock.withLock {
            if Self._state.held.contains(where: { $0 === self }) { Self._state.stopped.append(request.url!) }
        }
    }

    private func answer() {
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 2)).pngData { _ in }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: picture)
        client?.urlProtocolDidFinishLoading(self)
    }
}
