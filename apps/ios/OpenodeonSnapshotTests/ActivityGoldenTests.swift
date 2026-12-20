import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden image of a detail screen: a session of an activity that is on twice, its screen listing
/// the other time. Over the golden content in English. Pinned simulator as BlockGoldenTests.
@MainActor
final class ActivityGoldenTests: XCTestCase {
    static let choirSession = "5e550000-0000-4000-8000-000000000008"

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

    func testASessionListsTheOtherTimesOfItsActivity() throws {
        let (store, snapshot, resolved) = try content()
        let ctx = QueryContext(event: EventInfo(snapshot.event), now: BlockGoldenTests.now).json
        let d = try XCTUnwrap(DetailData.session(Self.choirSession, store: store, locale: "en", ctx: ctx))
        XCTAssertEqual(d.activity?.title, "Midnight Choir")
        XCTAssertEqual(d.type?.name, "Show")
        XCTAssertEqual(d.otherTimes.map(\.id), ["5e550000-0000-4000-8000-000000000009"])
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: Stage(snapshot: snapshot, content: resolved, height: 1100) { NavigationStack { SessionDetailBody(d: d) } },
                           as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: 1100),
                                      traits: UITraitCollection(displayScale: 1)),
                           named: "session", testName: "activity")
        }
    }

    /// A screen at phone width on the theme's background, with the snapshot's event in the
    /// environment as the shell sets it.
    struct Stage<Content: View>: View {
        let snapshot: LayoutSnapshot
        let content: ResolvedContent
        let height: CGFloat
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
            let height: CGFloat
            @ViewBuilder let view: () -> Content
            @Environment(\.odeonTheme) private var theme

            var body: some View {
                view().frame(width: 393, height: height).background(theme.colors.background)
            }
        }
    }
}
