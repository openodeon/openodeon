import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden image of a list's visitor filters (CONTRACT.md, "Visitor filters") over a film
/// festival's films: six filters in one bar, picks in it with the count of what is kept. Pinned
/// simulator as BlockGoldenTests.
@MainActor
final class FilterGoldenTests: XCTestCase {
    static let at = "2027-01-01T00:00:00Z"
    static let blockId = "films"
    static let days = (9...15).map { String(format: "2027-07-%02d", $0) }

    private var resources: URL { Bundle(for: Self.self).bundleURL.appending(path: "Resources") }

    /// The golden snapshot: its event and theme.
    func snapshot() throws -> LayoutSnapshot {
        try JSONDecoder().decode(LayoutSnapshot.self, from: Data(contentsOf: resources.appending(path: "content/en/snapshot.json")))
    }

    static func tag(_ kind: String, _ name: String, _ i: Int) -> TagUpsert {
        TagUpsert(id: "\(kind).\(i)", kind: kind, name: name, position: i, schemaVersion: 1, updatedAt: at)
    }

    static let types = [
        ActivityTypeUpsert(id: "feature", name: "Feature", namePlural: "Features", position: 1, schemaVersion: 1, updatedAt: at),
        ActivityTypeUpsert(id: "short", name: "Short", namePlural: "Shorts", position: 2, schemaVersion: 1, updatedAt: at),
        ActivityTypeUpsert(id: "doc", name: "Documentary", namePlural: "Documentaries", position: 3, schemaVersion: 1, updatedAt: at),
    ]
    static let sections = ["Competition", "Panorama", "Midnight", "Retrospective", "Youth", "Encounters", "Special screenings", "Forum"]
        .enumerated().map { tag("section", $1, $0) }
    static let genres = ["Drama", "Comedy", "Thriller", "Horror", "Animation", "Romance", "Science fiction", "Musical", "War", "Western", "Crime", "Family"]
        .enumerated().map { tag("genre", $1, $0) }
    static let countries = ["Argentina", "Belgium", "Brazil", "Canada", "Chile", "Denmark", "Egypt", "Finland", "France", "Germany", "Iceland",
                            "India", "Iran", "Italy", "Japan", "Mexico", "Norway", "Poland", "Portugal", "Senegal", "South Korea", "Spain"]
        .enumerated().map { tag("country", $1, $0) }
    static let cinemas = ["Grand Rex", "Le Champo", "Studio 28", "Open-air screen"].enumerated().map { i, name in
        PlaceUpsert(id: "cinema.\(i)", kind: .venue, name: name, schemaVersion: 1, position: i, updatedAt: at)
    }
    static let titles = ["The Quiet Harbour", "Salt and Iron", "Northern Lights Hotel", "A Year of Sundays", "Paper Moons", "The Last Ferry",
                         "Glass Orchard", "Red Desert Radio", "Little Fires", "Night Swimmers", "The Cartographer", "Winter Sonata",
                         "Ostrich Days", "Blue Hour", "Ten Thousand Doors", "Mother Tongue"]

    /// Sixteen films of three types, each in a section, a genre and two countries, on one or two of
    /// seven days in one of four cinemas.
    static func content() -> ResolvedContent {
        let films = titles.enumerated().map { i, title in
            ActivityUpsert(id: "film.\(i)", activityTypeId: types[i % 3 == 2 ? 2 : i % 4 == 3 ? 1 : 0].id, title: title,
                           tagIds: [sections[i % 8].id, genres[i % 12].id, countries[i].id, countries[(i + 7) % 22].id],
                           schemaVersion: 1, position: i, updatedAt: at)
        }
        var slots: [String: [ActivitySlot]] = [:]
        let event = EventInfo(SnapshotEvent(id: "e", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "06:00"))
        for (i, film) in films.enumerated() {
            var times = [(days[i % 7], 18 + i % 4)]
            if i % 2 == 0 { times.append((days[(i + 3) % 7], 21)) }
            slots[film.id] = times.map { day, hour in
                let start = EventTime.parse("\(day)T\(String(format: "%02d", hour - 2)):00:00Z")!
                return ActivitySlot(start: start, end: start.addingTimeInterval(6600), day: event.festivalDay(start), placeId: cinemas[i % 4].id)
            }
        }
        var content = ResolvedContent()
        content.blocks[blockId] = .activities(ActivityListing(films, slots: slots, types: types))
        for t in sections + genres + countries {
            content.tags[t.id] = t
            content.tagOrder.append(t.id)
        }
        for p in cinemas { content.places[p.id] = p }
        content.placeOrder = cinemas.map(\.id)
        return content
    }

    /// The films as `list`, with every filter: type, section (labelled), genre (its kind as words),
    /// country (labelled), day and place, and the search.
    static func block() -> ActivitiesBlock {
        ActivitiesBlock(id: blockId, variant: "list", props: ActivitiesProps(
            heading: "Films", query: DataQuery(source: .activities),
            filterByTagKinds: [ActivityTagFilter(id: "s", tagKind: "section", label: "Section"), ActivityTagFilter(id: "g", tagKind: "genre"),
                                       ActivityTagFilter(id: "c", tagKind: "country", label: "Country")],
            filterByType: true, filterByPlace: true, filterByDay: true, search: true))
    }

    func testPicksHighlightTheirControlsAndTheListSaysHowManyItKeeps() throws {
        // One type: no type headings, and the cards leave the type out. Two genres: the name and 2.
        let picks = FilterState(picks: ["type": ["feature"], "tag.genre": ["genre.0", "genre.2"], "day": [Self.days[0], Self.days[3]]])
        let snapshot = try snapshot()
        let stage = Stage(content: Self.content(), event: EventInfo(snapshot.event), theme: snapshot.app?.theme ?? ThemeEngine.defaultTheme,
                          filters: VisitorFilterStore([Self.blockId: picks])) { ActivitiesBlockView(block: Self.block()) }
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: stage, as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .sizeThatFits,
                                                 traits: UITraitCollection(displayScale: 1)),
                           named: "picked", testName: "filters")
        }
    }

    /// A view at phone width on the theme's background, with the films and the picks given.
    struct Stage<V: View>: View {
        let content: ResolvedContent
        let event: EventInfo
        let theme: AppTheme
        let filters: VisitorFilterStore
        @ViewBuilder let view: () -> V

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            Inner(view: view)
                .environment(\.visitorFilters, filters)
                .environment(\.content, content)
                .environment(\.event, event)
                .environment(\.displayTimeZone, event.timeZone)
                .environment(\.now, BlockGoldenTests.now)
                .environment(\.moment, MomentState.evaluate(event, now: BlockGoldenTests.now))
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.favorites, Favorites(store: nil, initial: []))
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .dynamicTypeSize(.large)
                .odeonTheme(theme)
        }

        struct Inner: View {
            @ViewBuilder let view: () -> V
            @Environment(\.odeonTheme) private var theme

            var body: some View {
                view().padding(.vertical, 16).frame(width: 393).fixedSize(horizontal: false, vertical: true)
                    .background(theme.colors.background)
            }
        }
    }
}
