import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of what is on: a session of an activity that is on twice, its screen listing the
/// other time; that activity's screen, its sessions under its type's name for them; an activity
/// with its type's fields and its speaker; and a session of participants only, its headliner and
/// its support. Over the golden content in English. Pinned simulator as BlockGoldenTests.
@MainActor
final class ActivityGoldenTests: XCTestCase {
    static let choirSession = "5e550000-0000-4000-8000-000000000008"
    static let choir = "ac710000-0000-4000-8000-000000000003"
    static let talk = "ac710000-0000-4000-8000-000000000002"
    static let making = "ac710000-0000-4000-8000-000000000001"
    static let doubleBill = "5e550000-0000-4000-8000-000000000013"

    private var resources: URL { Bundle(for: Self.self).bundleURL.appending(path: "Resources") }

    func content() throws -> (Store, LayoutSnapshot, ResolvedContent) {
        let dir = FileManager.default.temporaryDirectory.appending(path: "activity-golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let store = try Store.open(path: dir.appending(path: "s.sqlite").path)
        let content = resources.appending(path: "content/en")
        let base = try Data(contentsOf: content.appending(path: "snapshot.json"))
        let feeds = try FileManager.default.contentsOfDirectory(at: content, includingPropertiesForKeys: nil)
            .filter { $0.lastPathComponent != "snapshot.json" }.map { try Data(contentsOf: $0) }
        _ = try store.seed(locale: "en", bundleId: "golden", snapshot: base, feeds: feeds)
        let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: base)
        return (store, snapshot, Resolver.resolve(snapshot: snapshot, store: store, locale: "en", now: BlockGoldenTests.now))
    }

    private func assertScreen<V: View>(_ name: String, _ snapshot: LayoutSnapshot, _ resolved: ResolvedContent, height: CGFloat = 1100,
                                       @ViewBuilder _ view: @escaping () -> V) {
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: EditionGoldenTests.Stage(snapshot: snapshot, content: resolved, height: height) { NavigationStack { view() } },
                           as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: height),
                                      traits: UITraitCollection(displayScale: 1)),
                           named: name, testName: "activity")
        }
    }

    func testASessionListsTheOtherTimesOfItsActivity() throws {
        let (store, snapshot, resolved) = try content()
        let ctx = QueryContext(event: EventInfo(snapshot.event), now: BlockGoldenTests.now).json
        let d = try XCTUnwrap(DetailData.session(Self.choirSession, store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(d.activity?.title, "Midnight Choir")
        XCTAssertEqual(d.type?.name, "Show")
        XCTAssertEqual(d.otherTimes.map(\.id), ["5e550000-0000-4000-8000-000000000009"])
        assertScreen("session", snapshot, resolved) { SessionDetailBody(d: d) }
    }

    func testAnActivityListsItsSessions() throws {
        let (store, snapshot, resolved) = try content()
        let ctx = QueryContext(event: EventInfo(snapshot.event), now: BlockGoldenTests.now).json
        let d = try XCTUnwrap(DetailData.activity(Self.choir, store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(d.type?.sessionsName, "Performances")
        XCTAssertEqual(d.sessions.count, 2)
        assertScreen("choir", snapshot, resolved) { ActivityDetailBody(d: d) }

        let talk = try XCTUnwrap(DetailData.activity(Self.talk, store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(talk.fields.presentation.fields.map(\.label), ["Level", "Topics"])
        let making = try XCTUnwrap(DetailData.activity(Self.making, store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(making.participants.map(\.role), ["Speaker"])
        assertScreen("talk", snapshot, resolved, height: 900) { ActivityDetailBody(d: talk) }
    }

    func testASessionOfParticipantsListsItsHeadlinerAndSupport() throws {
        let (store, snapshot, resolved) = try content()
        let ctx = QueryContext(event: EventInfo(snapshot.event), now: BlockGoldenTests.now).json
        let d = try XCTUnwrap(DetailData.session(Self.doubleBill, store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(d.headliners.map(\.name), ["Les Étoiles"])
        XCTAssertEqual(d.support.map(\.name), ["Aurore"])
        XCTAssertTrue(d.otherTimes.isEmpty)
        assertScreen("double-bill", snapshot, resolved, height: 1000) { SessionDetailBody(d: d) }
    }

    func testAParticipantListsTheActivitiesTheyTakePartIn() throws {
        let (store, snapshot, _) = try content()
        let ctx = QueryContext(event: EventInfo(snapshot.event), now: BlockGoldenTests.now).json
        let d = try XCTUnwrap(DetailData.participant("9a470000-0000-4000-8000-000000000004", store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(d.activities.map(\.activity.title), ["Making of the festival"])
        XCTAssertEqual(d.activities.map(\.roles), [["Speaker"]])
    }
}
