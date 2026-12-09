import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of a list's visitor filters (CONTRACT.md, "Visitor filters") over a film
/// festival's films: six filters in one bar, picks in it with the count of what is kept, a
/// filter's options in their sheet with their counts and search, one short filter as chips, what
/// shows when nothing is kept, and the bar at a large text size. Pinned simulator as
/// BlockGoldenTests.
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
    static func block(type: Bool = true, tags: [ActivityTagFilter]? = nil, day: Bool = true, place: Bool = true) -> ActivitiesBlock {
        ActivitiesBlock(id: blockId, variant: "list", props: ActivitiesProps(
            heading: "Films", query: DataQuery(source: .activities),
            filterByTagKinds: tags ?? [ActivityTagFilter(id: "s", tagKind: "section", label: "Section"), ActivityTagFilter(id: "g", tagKind: "genre"),
                                       ActivityTagFilter(id: "c", tagKind: "country", label: "Country")],
            filterByType: type, filterByPlace: place, filterByDay: day, search: true))
    }

    private func assertGolden<V: View>(_ name: String, filters: VisitorFilterStore, height: CGFloat? = nil, typeSize: DynamicTypeSize = .large,
                                       dark: Bool = false, @ViewBuilder _ view: @escaping () -> V) throws {
        let snapshot = try snapshot()
        var theme = snapshot.app?.theme ?? ThemeEngine.defaultTheme
        if dark { theme.colors = BlockGoldenTests.darkColors }
        let stage = Stage(content: Self.content(), event: EventInfo(snapshot.event), theme: theme, filters: filters, height: height, typeSize: typeSize, view: view)
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: stage, as: .image(precision: 0.99, perceptualPrecision: 0.98,
                                                 layout: height.map { .fixed(width: 393, height: $0) } ?? .sizeThatFits,
                                                 traits: UITraitCollection(displayScale: 1)),
                           named: name, testName: "filters")
        }
    }

    private func films(_ block: ActivitiesBlock = block()) -> some View {
        ActivitiesBlockView(block: block)
    }

    func testSixFiltersAreOneBar() throws {
        try assertGolden("bar", filters: VisitorFilterStore()) { self.films() }
        try assertGolden("bar-dark", filters: VisitorFilterStore(), dark: true) { self.films() }
    }

    func testPicksHighlightTheirControlsAndTheListSaysHowManyItKeeps() throws {
        // One type: no type headings, and the cards leave the type out. Two genres: the name and 2.
        let picks = FilterState(picks: ["type": ["feature"], "tag.genre": ["genre.0", "genre.2"], "day": [Self.days[0], Self.days[3]]])
        try assertGolden("picked", filters: VisitorFilterStore([Self.blockId: picks])) { self.films() }
    }

    func testAFiltersSheetCountsWhatEachOptionWouldKeepAndSearchesALongList() throws {
        let picks = FilterState(picks: ["type": ["feature"], "tag.country": ["country.8", "country.15"]])
        let content = Self.content()
        let listing = content.activities(Self.blockId)
        let strings = Strings(localeIdentifier: "en")
        let filters = ActivitiesBlockView.filters(Self.block().props, listing: listing, content: content, strings: strings, labelYear: nil)
        let tagKeys = filters.map(\.id).filter { $0.hasPrefix("tag.") }
        let outcome = VisitorFilters.apply(listing.items, filters: filters, state: picks,
                                           values: { ActivitiesBlockView.values($0, listing: listing, tagKeys: tagKeys, months: false) }, title: { $0.title })
        let country = try XCTUnwrap(outcome.filters.first { $0.id == "tag.country" })
        XCTAssertEqual(country.options.count, 22)
        XCTAssertFalse(outcome.kept.isEmpty)
        XCTAssertTrue(outcome.kept.allSatisfy { $0.activityTypeId == "feature" && !Set($0.tagIds ?? []).isDisjoint(with: ["country.8", "country.15"]) })
        try assertGolden("sheet-country", filters: VisitorFilterStore(), height: 760) {
            FilterSheet(filter: country, counts: outcome.counts["tag.country"] ?? [:], kept: outcome.kept.count, state: .constant(picks))
        }
        // A feature drama picked: the genres' counts are of the features.
        let drama = FilterState(picks: ["type": ["feature"], "tag.genre": ["genre.0"]])
        let features = VisitorFilters.apply(listing.items, filters: filters, state: drama,
                                            values: { ActivitiesBlockView.values($0, listing: listing, tagKeys: tagKeys, months: false) }, title: { $0.title })
        let genre = try XCTUnwrap(features.filters.first { $0.id == "tag.genre" })
        XCTAssertEqual(features.counts["tag.genre"]?["genre.0"], 2)
        try assertGolden("sheet-genre-searched", filters: VisitorFilterStore(), height: 620) {
            FilterSheet(filter: genre, counts: features.counts["tag.genre"] ?? [:], kept: features.kept.count, state: .constant(drama), query: "r")
        }
        let section = try XCTUnwrap(outcome.filters.first { $0.id == "tag.section" })
        try assertGolden("sheet-section", filters: VisitorFilterStore(), height: 620) {
            FilterSheet(filter: section, counts: outcome.counts["tag.section"] ?? [:], kept: outcome.kept.count, state: .constant(picks))
        }
    }

    func testOneShortFilterIsARowOfToggleChips() throws {
        let block = Self.block(type: true, tags: [], day: false, place: false)
        try assertGolden("chips", filters: VisitorFilterStore()) { self.films(block) }
        try assertGolden("chips-picked", filters: VisitorFilterStore([Self.blockId: FilterState(picks: ["type": ["feature", "doc"]])])) { self.films(block) }
    }

    func testNothingKeptSaysSoAndClearsEverything() throws {
        let picks = FilterState(picks: ["tag.genre": ["genre.3"]], query: "harbour")
        try assertGolden("empty", filters: VisitorFilterStore([Self.blockId: picks])) { self.films() }
    }

    func testTheBarGrowsWithTheTextAndScrolls() throws {
        let picks = FilterState(picks: ["tag.section": ["section.0"]])
        try assertGolden("bar-large-text", filters: VisitorFilterStore([Self.blockId: picks]), height: 900, typeSize: .accessibility2) { self.films() }
    }

    /// A view at phone width on the theme's background, with the films and the picks given.
    struct Stage<V: View>: View {
        let content: ResolvedContent
        let event: EventInfo
        let theme: AppTheme
        let filters: VisitorFilterStore
        var height: CGFloat?
        var typeSize: DynamicTypeSize
        @ViewBuilder let view: () -> V

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            Inner(height: height, view: view)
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
                .dynamicTypeSize(typeSize)
                .odeonTheme(theme)
        }

        struct Inner: View {
            var height: CGFloat?
            @ViewBuilder let view: () -> V
            @Environment(\.odeonTheme) private var theme

            var body: some View {
                if let height {
                    view().frame(width: 393, height: height, alignment: .top).background(theme.colors.background)
                } else {
                    view().padding(.vertical, 16).frame(width: 393).fixedSize(horizontal: false, vertical: true)
                        .background(theme.colors.background)
                }
            }
        }
    }
}
