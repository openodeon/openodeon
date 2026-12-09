import OpenodeonCore
import SwiftUI

/// Visitor filters of a list (`activities@1`, `lineup@1`, `schedule@1`). The rules are the Rust
/// core's (`filterLayout`, `applyFilters`, `parseFilterPick`, `writeFilterPick`, `tagKindLabel`,
/// `filterLimits`), the ones the website and Android follow; CONTRACT.md, "Visitor filters", says
/// how they are drawn. Here is what the app adds: the search and the picks' state.
enum VisitorFilters {
    typealias Layout = FilterLayout

    /// A filter's options get a search field of their own past this many.
    static let optionSearchMin = Int(filterLimits().optionSearchMin)

    /// The text a search compares, without case or accents.
    static func fold(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }

    /// The items `state` keeps of `items`, with what the controls show. `values` gives what an item
    /// holds per filter; `title` what the search looks in, nil where the block has no search.
    static func apply<Item>(_ items: [Item], filters: [VisitorFilter], state: FilterState,
                            values: (Item) -> [String: [String]], title: ((Item) -> String)?) -> FilterOutcome<Item> {
        let offered = filters.filter { $0.options.count > 1 }
        // A pick of what the block does not offer (any more) is no pick.
        var picks: [String: Set<String>] = [:]
        for f in offered {
            let pick = (state.picks[f.id] ?? []).intersection(f.options.map(\.value))
            if !pick.isEmpty { picks[f.id] = pick }
        }
        let needle = fold(state.query.trimmingCharacters(in: .whitespacesAndNewlines))
        let searched = title.map { title in needle.isEmpty ? items : items.filter { fold(title($0)).contains(needle) } } ?? items
        let held = searched.map(values)
        let outcome = applyFilters(options: Dictionary(offered.map { ($0.id, $0.options.map(\.value)) }, uniquingKeysWith: { a, _ in a }),
                                   items: held, picks: picks.mapValues(Array.init))
        let kept = zip(searched, outcome.kept).filter(\.1).map(\.0)
        let counts = outcome.counts.mapValues { $0.mapValues(Int.init) }
        return FilterOutcome(filters: offered, layout: filterLayout(optionCounts: offered.map { UInt32($0.options.count) }), picks: picks, kept: kept,
                             counts: counts, narrowed: !picks.isEmpty || (title != nil && !needle.isEmpty))
    }
}

/// One of a filter's options: the value a pick holds, and its label.
struct FilterOption: Hashable, Sendable {
    var value: String
    var label: String
}

/// A filter of a block: its key (`type`, `tag.<kind>`, `tag`, `day`, `place`), its name and its
/// options, in their order.
struct VisitorFilter: Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var options: [FilterOption]
}

/// What the visitor picked in a block: per filter key, and the search.
struct FilterState: Equatable, Sendable {
    var picks: [String: Set<String>] = [:]
    var query = ""

    /// Every pick dropped and the search cleared.
    static let none = FilterState()
}

/// What a block's filters keep and what the controls show.
struct FilterOutcome<Item> {
    /// The filters offered: those with two options or more, in the block's order.
    var filters: [VisitorFilter]
    var layout: VisitorFilters.Layout?
    /// The picks of the offered filters that hold an option they offer.
    var picks: [String: Set<String>]
    var kept: [Item]
    /// Per filter and option, the items it would keep with the other picks and the search.
    var counts: [String: [String: Int]]
    /// A pick or the search narrows the list.
    var narrowed: Bool

    var controls: FilterControlsModel {
        FilterControlsModel(filters: filters, layout: layout, picks: picks, counts: counts, kept: kept.count, narrowed: narrowed)
    }
}

/// What `FilterControls` draws, without the items.
struct FilterControlsModel: Equatable {
    var filters: [VisitorFilter]
    var layout: VisitorFilters.Layout?
    var picks: [String: Set<String>]
    var counts: [String: [String: Int]]
    var kept: Int
    var narrowed: Bool
    /// An option that would keep nothing is dimmed and cannot be picked; not on a timetable, whose
    /// counts are the day shown's while a pick holds for every day.
    var dimsEmpty = true
}

/// The picks and searches of a screen's blocks, by block id. A screen holds one, so they survive
/// opening an item and coming back, and go with the screen.
@MainActor
@Observable
final class VisitorFilterStore {
    private var states: [String: FilterState]

    init(_ states: [String: FilterState] = [:]) {
        self.states = states
    }

    subscript(block: String) -> FilterState {
        get { states[block] ?? .none }
        set { states[block] = newValue }
    }
}

extension EnvironmentValues {
    /// The screen's filter picks; nil outside a screen, where a block keeps its own.
    @Entry var visitorFilters: VisitorFilterStore?
}

/// Where a block keeps its picks: the screen's store, else one of its own.
@MainActor
struct BlockFilters: DynamicProperty {
    @Environment(\.visitorFilters) private var shared
    @State private var own = VisitorFilterStore()

    func state(_ blockId: String) -> Binding<FilterState> {
        let store = shared ?? own
        return Binding(get: { store[blockId] }, set: { store[blockId] = $0 })
    }
}
