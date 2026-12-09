import OpenodeonCore
import XCTest
@testable import Openodeon

/// `activities@1`: what a card says of when an activity is on, the filters and the groups by type.
final class ActivitiesTests: XCTestCase {
    private let event = EventInfo(SnapshotEvent(id: "e", perpetual: false, timeZone: "UTC", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "06:00"))
    private let t = Strings(localeIdentifier: "en-GB")
    private let places = ["main": PlaceUpsert(id: "main", kind: .stage, name: "Main stage", schemaVersion: 1, position: 0, updatedAt: "2027-01-01T00:00:00Z")]

    private func at(_ s: String) -> Date { EventTime.parse(s)! }

    private func slot(_ start: String?, _ end: String? = nil, day: String? = nil, place: String? = nil, off: Bool = false) -> ActivitySlot {
        let start = start.map(at)
        return ActivitySlot(start: start, end: end.map(at), day: start.map(event.festivalDay) ?? day, placeId: place, off: off)
    }

    private func when(_ slots: [ActivitySlot], _ now: String) -> String? {
        let now = at(now)
        return ActivitiesBlockView.when(slots, now: now, today: event.festivalDay(now), places: places, timeZone: event.timeZone, strings: t)
    }

    private func activity(_ id: String, _ title: String, type: String? = nil, tags: [String]? = nil) -> ActivityUpsert {
        ActivityUpsert(id: id, activityTypeId: type, title: title, tagIds: tags, schemaVersion: 1, position: 0, updatedAt: "2027-01-01T00:00:00Z")
    }

    private func type(_ id: String, _ name: String, position: Int) -> ActivityTypeUpsert {
        ActivityTypeUpsert(id: id, name: name, namePlural: name + "s", position: position, schemaVersion: 1, updatedAt: "2027-01-01T00:00:00Z")
    }

    func testTheWhenLineSaysTheNextSessionThenNowThenTheDaysOnceOver() {
        let friday = slot("2027-07-09T21:00:00Z", "2027-07-09T23:00:00Z", place: "main")
        let saturday = slot("2027-07-10T18:00:00Z", "2027-07-10T19:00:00Z")
        let slots = [friday, saturday]
        XCTAssertEqual(when(slots, "2027-07-09T12:00:00Z"), "Fri 9 · 21:00 · Main stage")
        XCTAssertEqual(when(slots, "2027-07-09T22:00:00Z"), "Now · Main stage", "in progress")
        XCTAssertEqual(when([saturday], "2027-07-10T18:30:00Z"), "Now", "no place: left out")
        XCTAssertEqual(when(slots, "2027-07-09T23:30:00Z"), "Sat 10 · 18:00", "the next one, without a place")
        // A finished edition: the first and last days, never a wrong "next" nor nothing.
        XCTAssertEqual(when(slots, "2027-07-12T12:00:00Z"), "Fri 9 – Sat 10")
        // Over on its one day: that day's last session.
        let afternoon = slot("2027-07-09T15:00:00Z", "2027-07-09T16:00:00Z")
        XCTAssertEqual(when([afternoon, friday], "2027-07-12T12:00:00Z"), "Fri 9 · 21:00 · Main stage")
    }

    func testACancelledOrPostponedSessionIsNeverNext() {
        let friday = slot("2027-07-09T21:00:00Z", "2027-07-09T23:00:00Z", place: "main", off: true)
        let saturday = slot("2027-07-10T18:00:00Z", "2027-07-10T19:00:00Z")
        XCTAssertEqual(when([friday, saturday], "2027-07-09T12:00:00Z"), "Sat 10 · 18:00")
        var off = saturday
        off.off = true
        XCTAssertEqual(when([friday, off], "2027-07-09T12:00:00Z"), "Fri 9 – Sat 10", "every session off: its days")
    }

    func testAnUntimedSessionCountsThroughItsDay() {
        let untimed = slot(nil, day: "2027-07-10", place: "main")
        XCTAssertEqual(when([untimed], "2027-07-10T20:00:00Z"), "Sat 10 · Main stage")
        XCTAssertEqual(when([untimed], "2027-07-11T20:00:00Z"), "Sat 10 · Main stage", "over: its one day")
        XCTAssertNil(when([slot(nil, place: "main")], "2027-07-10T20:00:00Z"), "no day: no line")
        XCTAssertNil(when([], "2027-07-10T20:00:00Z"))
        // A session without an end is next until it starts.
        XCTAssertEqual(when([slot("2027-07-10T18:00:00Z"), untimed], "2027-07-10T18:30:00Z"), "Sat 10 · Main stage")
    }

    func testTheListingReadsTheEditionsSessionsOfEachActivity() {
        var late = SessionUpsert(id: "late", activityIds: ["film", "short"], startsAt: "2027-07-10T01:00:00Z", position: 0, status: .published,
                                 schemaVersion: 1, title: "Late", updatedAt: "2027-01-01T00:00:00Z")
        late.placeId = "main"
        var cancelled = SessionUpsert(id: "c", activityIds: ["film"], day: "2027-07-11", position: 0, status: .published,
                                      schemaVersion: 1, title: "C", updatedAt: "2027-01-01T00:00:00Z")
        cancelled.cancelledAt = "2027-07-01T00:00:00Z"
        let other = SessionUpsert(id: "o", activityIds: ["elsewhere"], position: 0, status: .published, schemaVersion: 1, title: "O", updatedAt: "")
        let listing = ActivityListing([activity("film", "Film"), activity("short", "Short")], sessions: [late, cancelled, other],
                                      types: [type("b", "Show", position: 2), type("a", "Talk", position: 1)], event: event)
        XCTAssertEqual(listing.slots["film"]?.map(\.day), ["2027-07-09", "2027-07-11"], "01:00 belongs to the evening before")
        XCTAssertEqual(listing.slots["film"]?.map(\.off), [false, true])
        XCTAssertEqual(listing.slots["short"]?.count, 1)
        XCTAssertNil(listing.slots["elsewhere"], "only the block's activities")
        XCTAssertEqual(listing.types.map(\.id), ["a", "b"], "types by position")
        XCTAssertEqual(listing.places(of: "film"), ["main"])
    }

    func testFiltersKeepWhatOnePickOfEachFilterHolds() {
        let choir = activity("choir", "Midnight Choir", type: "show", tags: ["jazz", "night"])
        let etoiles = activity("etoiles", "Les Étoiles", type: "show", tags: ["jazz"])
        let talk = activity("talk", "Sound engineering", type: "talk", tags: ["day"])
        let listing = ActivityListing([choir, etoiles, talk], slots: [
            "choir": [slot("2027-07-10T21:00:00Z", place: "main")],
            "etoiles": [slot("2027-07-09T19:00:00Z", place: "side"), slot("2027-08-01T19:00:00Z")],
            "talk": [slot(nil, day: "2027-07-10")],
        ], types: [type("show", "Show", position: 1), type("talk", "Talk", position: 2)])
        var content = ResolvedContent()
        for (i, tag) in ["jazz", "night", "day"].enumerated() {
            content.tags[tag] = TagUpsert(id: tag, kind: "mood-of-day", name: tag.capitalized, position: i, schemaVersion: 1, updatedAt: "2027-01-01T00:00:00Z")
            content.tagOrder.append(tag)
        }
        content.places = places.merging(["side": PlaceUpsert(id: "side", kind: .stage, name: "Side stage", schemaVersion: 1, position: 1, updatedAt: "2027-01-01T00:00:00Z")]) { a, _ in a }
        content.placeOrder = ["main", "side"]
        let props = ActivitiesProps(query: DataQuery(source: .activities), filterByTagKinds: [ActivityTagFilter(id: "f", tagKind: "mood-of-day")],
                                    filterByType: true, filterByPlace: true, filterByDay: true, search: true)
        let filters = ActivitiesBlockView.filters(props, listing: listing, content: content, strings: t, labelYear: nil)
        XCTAssertEqual(filters.map(\.id), ["type", "tag.mood-of-day", "day", "place"], "type, the tag kinds, day, place")
        XCTAssertEqual(filters.map(\.name), ["Type", "Mood of day", "Day", "Place"], "a tag filter without a label: its kind as words")
        XCTAssertEqual(filters[2].options.map(\.value), ["2027-07-09", "2027-07-10", "2027-08-01"])
        var labelled = props
        labelled.filterByTagKinds = [ActivityTagFilter(id: "f", tagKind: "mood-of-day", label: "Mood")]
        XCTAssertEqual(ActivitiesBlockView.filters(labelled, listing: listing, content: content, strings: t, labelYear: nil)[1].name, "Mood")

        func ids(_ picks: [String: Set<String>] = [:], query: String = "", search: Bool = true) -> [String] {
            VisitorFilters.apply(listing.items, filters: filters, state: FilterState(picks: picks, query: query),
                                 values: { ActivitiesBlockView.values($0, listing: listing, tagKeys: ["tag.mood-of-day"], months: false) },
                                 title: search ? { $0.title } : nil).kept.map(\.id)
        }
        XCTAssertEqual(ids(), ["choir", "etoiles", "talk"])
        XCTAssertEqual(ids(["type": ["show"]]), ["choir", "etoiles"])
        XCTAssertEqual(ids(["tag.mood-of-day": ["night", "day"]]), ["choir", "talk"], "one of the picked tags")
        XCTAssertEqual(ids(["day": ["2027-07-10"]]), ["choir", "talk"])
        XCTAssertEqual(ids(["day": ["2027-07-09", "2027-08-01"]]), ["etoiles"])
        XCTAssertEqual(ids(["place": ["side"]]), ["etoiles"])
        XCTAssertEqual(ids(query: " etoiles "), ["etoiles"], "without case or accents")
        XCTAssertEqual(ids(query: "etoiles", search: false), ["choir", "etoiles", "talk"], "no search: no query")
        XCTAssertEqual(ids(["type": ["show"], "day": ["2027-07-10"]]), ["choir"], "every filter's pick")
        XCTAssertEqual(ids(["type": ["talk"]], query: "choir"), [])
        XCTAssertEqual(ids(["type": ["gone"]]), ["choir", "etoiles", "talk"], "a pick the block does not offer is none")

        // Past `dayChipsMax` days, months.
        let months = VisitorFilter(id: "day", name: "Day", options: [.init(value: "2027-07", label: "July"), .init(value: "2027-08", label: "August")])
        XCTAssertTrue(ActivitiesBlockView.isMonths(months))
        XCTAssertFalse(ActivitiesBlockView.isMonths(filters[2]))
        let august = VisitorFilters.apply(listing.items, filters: [months], state: FilterState(picks: ["day": ["2027-08"]]),
                                          values: { ActivitiesBlockView.values($0, listing: listing, tagKeys: [], months: true) }, title: nil)
        XCTAssertEqual(august.kept.map(\.id), ["etoiles"])
        XCTAssertEqual(august.counts["day"], ["2027-07": 3, "2027-08": 1])
    }

    func testActivitiesOfSeveralTypesGoUnderTheirTypesOthersLast() {
        let types = [type("talk", "Talk", position: 1), type("show", "Show", position: 2)]
        let items = [activity("a", "A", type: "show"), activity("b", "B"), activity("c", "C", type: "talk"), activity("d", "D", type: "show"),
                     activity("e", "E", type: "gone")]
        let groups = ActivitiesBlockView.groups(items, types: types, typePicked: false, other: "Other")
        XCTAssertEqual(groups.map(\.label), ["Talks", "Shows", "Other"])
        XCTAssertEqual(groups.map { $0.items.map(\.id) }, [["c"], ["a", "d"], ["b", "e"]])
        // A type picked, or a single type: one list without a heading.
        XCTAssertEqual(ActivitiesBlockView.groups(items, types: types, typePicked: true, other: "Other").map(\.label), [""])
        let one = ActivitiesBlockView.groups([items[0], items[1]], types: types, typePicked: false, other: "Other")
        XCTAssertEqual(one.map(\.label), [""])
        XCTAssertEqual(one[0].items.map(\.id), ["a", "b"])
    }
}
