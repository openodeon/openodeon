import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of another edition in the app: a lineup and a programme of an edition the
/// snapshot lists, drawn in its zone and festival days, and the screen of a participant only that
/// edition holds, its sessions under the edition's name. Pinned simulator as BlockGoldenTests.
@MainActor
final class EditionGoldenTests: XCTestCase {
    static let past = "ed000000-0000-4000-8000-000000002025"
    static let oldBand = "9a470000-0000-4000-8000-000000002025"
    static let lake = "91ace000-0000-4000-8000-000000002025"
    static let at = "2026-01-01T00:00:00Z"

    private var resources: URL { Bundle(for: Self.self).bundleURL.appending(path: "Resources") }

    static func item(_ fields: [String: Any]) -> [String: Any] {
        fields.merging(["schemaVersion": 1, "updatedAt": at]) { a, _ in a }
    }

    /// The golden content, its snapshot listing a 2025 edition held in London with a lineup, a
    /// stage and two sets, one of them after midnight.
    func content() throws -> (Store, LayoutSnapshot, ResolvedContent) {
        let dir = FileManager.default.temporaryDirectory.appending(path: "edition-golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let store = try Store.open(path: dir.appending(path: "s.sqlite").path)
        let content = resources.appending(path: "content/en")
        let base = try Data(contentsOf: content.appending(path: "snapshot.json"))
        let feeds = try FileManager.default.contentsOfDirectory(at: content, includingPropertiesForKeys: nil)
            .filter { $0.lastPathComponent != "snapshot.json" }.map { try Data(contentsOf: $0) }
        _ = try store.seed(locale: "en", bundleId: "golden", snapshot: base, feeds: feeds)

        var doc = try JSONSerialization.jsonObject(with: base) as! [String: Any]
        var event = doc["event"] as! [String: Any]
        event["editions"] = [Self.past: ["name": "Fest 2025", "timeZone": "Europe/London", "dayStartsAt": "06:00",
                                         "startsOn": "2025-07-04", "endsOn": "2025-07-06"]]
        doc["event"] = event
        doc["screens"] = [["id": "archive", "title": "Last time", "blocks": [
            ["id": "past-lineup", "type": "lineup@1", "variant": "list",
             "props": ["heading": "Who played in 2025", "showDays": true, "query": ["source": "participants", "sort": "position", "edition": Self.past]]],
            ["id": "past-programme", "type": "schedule@1",
             "props": ["heading": "The 2025 programme", "query": ["source": "sessions", "sort": "start", "edition": Self.past]]],
        ]]]
        let data = try JSONSerialization.data(withJSONObject: doc, options: [.sortedKeys])
        _ = try store.putSnapshot(locale: "en", name: ContentStore.sha256(data), data: data)
        func put(_ feed: String, _ items: [[String: Any]]) throws {
            let page = try JSONSerialization.data(withJSONObject: ["proto": 1, "collection": feed, "cursor": "1", "epoch": 0, "full": true,
                                                                   "upserts": items, "tombstones": []])
            let applied = try store.applyFeed(locale: "en", edition: Self.past, since: nil, page: page)
            XCTAssertEqual(applied.collection, editionFeed(feed: feed, edition: Self.past))
        }
        try put("participants", [
            Self.item(["id": Self.oldBand, "kind": "group", "name": "The Old Band", "bio": "Played the lake stage in 2025.", "position": 1]),
            Self.item(["id": "9a470000-0000-4000-8000-000000002026", "kind": "person", "name": "Mara Lind", "position": 2]),
        ])
        try put("places", [Self.item(["id": Self.lake, "kind": "stage", "name": "Lake stage", "position": 1])])
        try put("sessions", [
            Self.item(["id": "5e550000-0000-4000-8000-000000002025", "title": "The Old Band",
                       "startsAt": "2025-07-05T00:30:00Z", "endsAt": "2025-07-05T01:30:00Z", "participants": [["participantId": Self.oldBand, "billing": "headliner"]],
                       "placeId": Self.lake, "position": 1, "status": "published"]),
            Self.item(["id": "5e550000-0000-4000-8000-000000002026", "title": "Mara Lind",
                       "startsAt": "2025-07-05T19:00:00Z", "endsAt": "2025-07-05T20:00:00Z",
                       "participants": [["participantId": "9a470000-0000-4000-8000-000000002026", "billing": "headliner"]], "placeId": Self.lake, "position": 2, "status": "published"]),
        ])
        let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: data)
        return (store, snapshot, Resolver.resolve(snapshot: snapshot, store: store, locale: "en", now: BlockGoldenTests.now))
    }

    /// A view at phone width on the theme's background, with the snapshot's edition in the
    /// environment as the shell sets it: what is drawn in another edition scopes itself.
    struct Stage<Content: View>: View {
        let snapshot: LayoutSnapshot
        let content: ResolvedContent
        var height: CGFloat?
        @ViewBuilder let view: () -> Content

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            let event = EventInfo(snapshot.event)
            let theme = snapshot.app?.theme ?? ThemeEngine.defaultTheme
            Inner(height: height, view: view)
                .environment(\.content, content)
                .environment(\.event, event)
                .environment(\.displayTimeZone, event.timeZone)
                .environment(\.now, BlockGoldenTests.now)
                .environment(\.moment, MomentState.evaluate(event, now: BlockGoldenTests.now))
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .odeonTheme(theme)
        }

        struct Inner: View {
            var height: CGFloat?
            @ViewBuilder let view: () -> Content
            @Environment(\.odeonTheme) private var theme

            var body: some View {
                if let height {
                    view().frame(width: 393, height: height).background(theme.colors.background)
                } else {
                    view().padding(.vertical, 16).frame(width: 393).fixedSize(horizontal: false, vertical: true)
                        .background(theme.colors.background)
                }
            }
        }
    }

    func testBlocksOfAListedEdition() throws {
        let (_, snapshot, resolved) = try content()
        for block in snapshot.screens[0].blocks {
            withSnapshotTesting(record: Golden.record) {
                assertSnapshot(of: Stage(snapshot: snapshot, content: resolved) { BlockView(block: block) },
                               as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .sizeThatFits, traits: UITraitCollection(displayScale: 1)),
                               named: block.id, testName: "edition")
            }
        }
    }

    func testTheScreenOfAParticipantOnlyAListedEditionHolds() throws {
        let (store, snapshot, resolved) = try content()
        let ctx = QueryContext(event: EventInfo(snapshot.event), now: BlockGoldenTests.now).json
        let d = try XCTUnwrap(DetailData.participant(Self.oldBand, store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(d.edition, Self.past)
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: Stage(snapshot: snapshot, content: resolved, height: 760) {
                               NavigationStack { EditionScoped(edition: d.edition, orShown: true) { ParticipantDetailBody(d: d) } }
                           },
                           as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: 760),
                                      traits: UITraitCollection(displayScale: 1)),
                           named: "participant", testName: "edition")
        }
    }
}
