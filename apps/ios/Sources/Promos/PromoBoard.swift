import Foundation
import OpenodeonCore
import SwiftUI

/// What draws a screen's promos: the store and the content locale, the clock, and the block
/// switches.
struct PromoService: Sendable, Equatable {
    let store: ContentStore
    let locale: String
    let clock: @Sendable () -> Date
    /// `block:promo@1` is not switched off: `promo@1` blocks draw.
    var blocks = true
    /// A promo's `form` link opens its form: `block:form@1` is not switched off, and the app
    /// knows where the forms' pages are.
    var forms = true

    /// `promo@1` blocks and `form` links follow their blocks' switches; `formPages` says the app
    /// has an address for the forms' pages (`ResolvedContent.formsUrl`).
    static func make(_ kill: KillSwitches, store: ContentStore, locale: String, formPages: Bool, clock: @escaping @Sendable () -> Date) -> PromoService {
        PromoService(store: store, locale: locale, clock: clock,
                            blocks: !kill.blocks.contains(PromoBlock.type), forms: formPages && !kill.blocks.contains(FormBlock.type))
    }

    /// A draw of `requests`, off the main actor.
    func load(_ requests: [PromoRequest], now: Date, seed: UInt32) async -> PromoLoader.Result {
        let locale = self.locale, forms = self.forms
        return (try? await store.run { PromoLoader.load(store: $0, locale: locale, requests: requests, nowMs: StatCounter.ms(now), seed: seed, forms: forms) })
            ?? PromoLoader.Result()
    }

    static func == (a: PromoService, b: PromoService) -> Bool {
        a.store === b.store && a.locale == b.locale && a.blocks == b.blocks && a.forms == b.forms
    }
}

/// A promo a slot shows: the `promos` item's id and image, where it goes in a list (the row or
/// group it is above, 0 for a block or a detail) and its link when that resolves.
struct PromoCard: Sendable, Equatable, Identifiable {
    var promoId: String
    var before: Int
    var image: PromoImage
    /// Nil: the promo has no link, or its link leads nowhere the app has (a form not in the
    /// `forms` feed, an item not in its feed); it is not tappable.
    var link: ResolvedLink?

    var id: String { "\(before):\(promoId)" }
}

/// One draw of a screen's slots through the core (`Store.drawPromos`), with the drawn items read
/// from the `promos` feed and their links resolved.
enum PromoLoader {
    struct Result: Sendable, Equatable {
        /// For each request, in order, the promos it shows.
        var slots: [[PromoCard]] = []
        /// When a promo of these slots starts or stops showing: draw again then.
        var nextChangeMs: Int64?
    }

    /// Synchronous: runs off the main actor (`ContentStore.run`). A store error shows nothing.
    static func load(store: Store, locale: String, requests: [PromoRequest], nowMs: Int64, seed: UInt32, forms: Bool) -> Result {
        guard !requests.isEmpty else { return Result() }
        let draw: PromoDraw
        do {
            draw = try store.drawPromos(locale: locale, slots: requests, nowMs: nowMs, seed: seed)
        } catch {
            dataLog.error("draw promos: \(String(describing: error), privacy: .public)")
            return Result()
        }
        var ids: [String] = []
        for shown in draw.slots.joined() where !ids.contains(shown.promoId) { ids.append(shown.promoId) }
        let items: [PromoUpsert] = Resolver.items(store, locale, "promos", ids)
        let byId = Dictionary(items.map { ($0.id.lowercased(), $0) }, uniquingKeysWith: { a, _ in a })
        let links = items.compactMap(\.link)
        var lookups = ResolvedContent()
        lookups.entities = Resolver.entities(store, locale, links: links)
        if forms {
            lookups.forms = Resolver.forms(store, locale, ids: Set(links.filter { $0.kind == .form }.compactMap(\.formId)))
        }
        let slots = draw.slots.map { shown in
            shown.compactMap { s -> PromoCard? in
                guard let item = byId[s.promoId.lowercased()] else { return nil }
                return PromoCard(promoId: item.id, before: Int(s.before), image: item.image, link: ResolvedLink.resolve(item.link, content: lookups))
            }
        }
        return Result(slots: slots, nextChangeMs: draw.nextChangeMs)
    }
}

/// The promo slots of one screen and what each shows: every slot handed to the core in one call,
/// in reading order (CONTRACT.md, Promos), with one seed.
///
/// The seed is drawn when the screen appears (`begin`) and kept while it stays: a sync, a filter or
/// a search that changes a list's rows draws again with it, so the promos of the other slots stay
/// where they are. The screen coming back draws a new one. A draw also runs again at the next
/// instant a promo of the slots starts or stops (`nextChangeMs`), while the screen is on screen,
/// online or not: the feed is in the store.
@MainActor
@Observable
final class PromoBoard {
    /// The key of a detail screen's one slot.
    static let detail = "detail"

    /// What each slot shows, by key: a block's id, or `detail`.
    private(set) var shown: [String: [PromoCard]] = [:]
    @ObservationIgnored private(set) var seed: UInt32 = .random(in: .min ... .max)
    /// The keyed requests of the last draw, in the order the core received them.
    @ObservationIgnored private(set) var drawn: [(key: String, request: PromoRequest)] = []
    @ObservationIgnored private var service: PromoService?
    /// Reading order: the keys of the screen's slots, top to bottom.
    @ObservationIgnored private var order: [String] = []
    /// Each slot's request before what the person does changes it: a `promo@1` block's, a
    /// detail's, and a list without rows until it reports the rows it shows.
    @ObservationIgnored private var fixed: [String: PromoRequest] = [:]
    /// The lists' slots, as their blocks report the rows they show.
    @ObservationIgnored private var lists: [String: PromoRequest] = [:]
    @ObservationIgnored private var onScreen = false
    @ObservationIgnored private var scheduled = false
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var drawing = 0
    @ObservationIgnored private var timer: Task<Void, Never>?

    func cards(_ key: String) -> [PromoCard] { shown[key] ?? [] }

    /// What a list shows, by the unit (row or group) each promo goes before.
    func cardsByUnit(_ key: String) -> [Int: PromoCard] {
        Dictionary(cards(key).map { ($0.before, $0) }, uniquingKeysWith: { a, _ in a })
    }

    /// The requests a draw hands over now, keyed, in reading order. The core draws each from a
    /// stream of its index, so a list that shows no row still holds its place: the same requests in
    /// the same order whatever the filters, the search and the presentation leave.
    var requests: [(key: String, request: PromoRequest)] {
        order.compactMap { key in (lists[key] ?? fixed[key]).map { (key, $0) } }
    }

    /// The screen's slots changed: its blocks, the moment, a switch.
    func configure(service: PromoService?, order: [String], fixed: [String: PromoRequest]) {
        guard service != self.service || order != self.order || fixed != self.fixed else { return }
        self.service = service
        self.order = order
        self.fixed = fixed
        redraw()
    }

    /// A list shows other rows, after a sync, a filter, a search or a switch of presentation.
    func list(_ key: String, _ request: PromoRequest) {
        guard lists[key] != request else { return }
        lists[key] = request
        redraw()
    }

    /// The screen appeared: a new seed, and a draw with it.
    func begin() {
        seed = .random(in: .min ... .max)
        onScreen = true
        redraw()
    }

    /// The screen went away: no draw at a promo's dates until it comes back.
    func end() {
        onScreen = false
        timer?.cancel()
        timer = nil
    }

    /// Draws again with the same seed (the content changed), once for any number of calls made
    /// in one turn of the main actor.
    func redraw() {
        guard !scheduled else { return }
        scheduled = true
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.scheduled = false
            await self.draw()
        }
    }

    /// Draws now with the screen's seed; a newer draw started meanwhile wins.
    func draw() async {
        drawing += 1
        defer { drawing -= 1 }
        generation += 1
        let current = generation
        timer?.cancel()
        timer = nil
        let requests = self.requests
        drawn = requests
        guard let service, !requests.isEmpty else {
            if !shown.isEmpty { shown = [:] }
            return
        }
        let result = await service.load(requests.map(\.request), now: service.clock(), seed: seed)
        guard current == generation else { return }
        apply(result, keys: requests.map(\.key))
    }

    /// Returns once no draw is scheduled or running (tests).
    func settled() async {
        while scheduled || drawing > 0 { try? await Task.sleep(for: .milliseconds(5)) }
    }

    /// Shows a draw of the requests keyed `keys`, and waits for the next change of its slots.
    func apply(_ result: PromoLoader.Result, keys: [String]) {
        var next: [String: [PromoCard]] = [:]
        for (key, cards) in zip(keys, result.slots) where !cards.isEmpty { next[key] = cards }
        if next != shown { shown = next }
        guard onScreen, let at = result.nextChangeMs, let clock = service?.clock else { return }
        // Just past the instant: a start counts from it, an end excludes it.
        let wait = max(0, Double(at - StatCounter.ms(clock())) / 1000) + 0.05
        timer = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(wait))
            guard !Task.isCancelled else { return }
            self?.redraw()
        }
    }
}

/// A list's promo slot: the units its shown rows come in, in reading order. A unit of one row
/// stands alone; a unit of more is rows a promo never parts (a group under its heading, a line of
/// a grid). The core puts each promo before a unit.
struct PromoListShape: Equatable {
    var slot: PromoListSlot
    var units: [Int]

    /// `rows` when every unit is one row, else `groups`; no rows when the list shows none, which
    /// gets no promo and keeps the list's place among the screen's slots.
    var request: PromoRequest {
        let units = self.units.filter { $0 > 0 }
        if units.allSatisfy({ $0 == 1 }) { return .rows(slot: slot, rows: UInt32(units.count)) }
        return .groups(slot: slot, groupRows: units.map { UInt32($0) })
    }

    /// A shape of rows that stand alone.
    static func rows(_ slot: PromoListSlot, _ count: Int) -> PromoListShape {
        PromoListShape(slot: slot, units: Array(repeating: 1, count: count))
    }

    /// `count` units cut into runs, each starting at a unit a promo goes before (the first run may
    /// have none): what a list draws between two promos.
    /// None for no unit: a promo is never left alone in an empty list.
    static func runs(count: Int, promos: [Int: PromoCard]) -> [PromoRun] {
        guard count > 0 else { return [] }
        let starts = [0] + promos.keys.filter { $0 > 0 && $0 < count }.sorted()
        return starts.enumerated().map { i, start in
            PromoRun(units: start..<(i + 1 < starts.count ? starts[i + 1] : count), promo: promos[start])
        }
    }
}

/// Units of a list after a promo, or before the first one.
struct PromoRun: Identifiable, Equatable {
    var units: Range<Int>
    var promo: PromoCard?
    var id: Int { units.lowerBound }
}

/// Which of a screen's blocks are its slots, in reading order.
enum PromoSlots {
    /// The keys of the blocks that can show promos, as a screen reads them: the `promo@1` blocks,
    /// lineups, schedules and places lists the moment shows, whether a list shows rows or not.
    /// Promos are the snapshot's edition's: a list whose query names another edition is no slot,
    /// nor is a list that shows a few of its items (`isPreview`).
    static func order(_ blocks: [Block], content: ResolvedContent, moment: MomentState) -> [String] {
        var out: [String] = []
        for block in blocks where moment.shows(block.moments) {
            switch block {
            case .promo: out.append(block.id)
            case .lineup, .schedule, .places:
                if listQuery(block).map(isPreview) != true, block.otherEdition(current: content.currentEdition) == nil { out.append(block.id) }
            default: break
            }
        }
        return out
    }

    /// Whether a list block's query lists a few items of its list rather than the list (the
    /// schema's `isPreviewQuery`): it keeps its first few (`limit`), or the sessions on now or
    /// next. Such a block, a home's "Up next" or its preview of the lineup, holds no promo slot.
    static func isPreview(_ query: DataQuery) -> Bool {
        query.limit != nil || query.filter?.when == .now || query.filter?.when == .next
    }

    private static func listQuery(_ block: Block) -> DataQuery? {
        switch block {
        case .lineup(let b): b.props.query
        case .schedule(let b): b.props.query
        case .places(let b): b.props.query
        default: nil
        }
    }

    /// The slots' requests before what the person does changes them, by block id: a `promo@1`
    /// block's (none while the block is switched off), and a list without rows until its block
    /// reports what it shows.
    static func requests(_ blocks: [Block], service: PromoService?) -> [String: PromoRequest] {
        guard let service else { return [:] }
        var out: [String: PromoRequest] = [:]
        for block in blocks {
            switch block {
            case .promo(let b): if service.blocks { out[b.id] = .block(promoIds: b.props.promoIds) }
            case .lineup(let b) where !isPreview(b.props.query): out[b.id] = .rows(slot: .lineup, rows: 0)
            case .schedule(let b) where !isPreview(b.props.query): out[b.id] = .rows(slot: .schedule, rows: 0)
            case .places(let b) where !isPreview(b.props.query): out[b.id] = .rows(slot: .places, rows: 0)
            default: break
            }
        }
        return out
    }
}

extension EnvironmentValues {
    /// Draws promos; nil in tests and golden images.
    @Entry var promoService: PromoService? = nil
    /// The promo slots of the screen a view is on; nil shows no promo.
    @Entry var promoBoard: PromoBoard? = nil
}

extension View {
    /// This screen has promo slots, drawn on `board` (the screen's for as long as it lives):
    /// `order` their keys in reading order, `fixed` their requests before what the person does
    /// changes them (`PromoSlots.requests`). A new seed is drawn each time it appears.
    func promoScreen(_ board: PromoBoard, order: [String], fixed: [String: PromoRequest]) -> some View {
        modifier(PromoScreen(board: board, order: order, fixed: fixed))
    }

    /// This list's promo slot, keyed by its block's id: the rows it shows now.
    func promoList(_ key: String, _ shape: PromoListShape) -> some View {
        modifier(PromoList(key: key, request: shape.request))
    }
}

private struct PromoScreen: ViewModifier {
    let board: PromoBoard
    let order: [String]
    let fixed: [String: PromoRequest]
    @Environment(\.promoService) private var service
    @Environment(\.contentRevision) private var revision

    func body(content: Content) -> some View {
        content
            .environment(\.promoBoard, board)
            .onAppear {
                board.configure(service: service, order: order, fixed: fixed)
                board.begin()
            }
            .onDisappear { board.end() }
            .onChange(of: service) { board.configure(service: service, order: order, fixed: fixed) }
            .onChange(of: order) { board.configure(service: service, order: order, fixed: fixed) }
            .onChange(of: fixed) { board.configure(service: service, order: order, fixed: fixed) }
            .onChange(of: revision) { board.redraw() }
    }
}

private struct PromoList: ViewModifier {
    let key: String
    let request: PromoRequest
    @Environment(\.promoBoard) private var board

    func body(content: Content) -> some View {
        content
            .onAppear { board?.list(key, request) }
            .onChange(of: request) { board?.list(key, request) }
    }
}
