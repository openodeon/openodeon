import Foundation
import OpenodeonCore

/// One drawn feature as the map's sheet lists it: the core's summary and the item it stands for,
/// when the app has it.
struct MapEntry: Identifiable, Sendable, Equatable {
    var summary: MapFeatureSummary
    /// Its target, a place.
    var place: PlaceUpsert?
    /// Its target, an item of a custom collection, presented with its collection's schema.
    var item: CollectionCard?

    var id: String { summary.id }
    var name: String { summary.name ?? "" }
    var tagIds: [String] { place?.tagIds ?? [] }

    /// The route of the item's own screen: a place's, or a custom item's when the app has its
    /// collection's definition. Scenery has none.
    var route: Route? { place.map { .place($0.id) } ?? item?.route }
}

/// What the map's sheet lists and how it narrows it: every named feature
/// in draw order, chips for the tags of one kind, and the store's search restricted to the map.
/// Pure functions, so they are tested without a map.
enum MapBrowse {
    /// The named features, by `position` then name (the order the map draws them in, and the
    /// order an organizer gave). Unnamed scenery (a fence, an unnamed path) is on the map only.
    static func entries(_ items: [MapFeatureSummary], places: [String: PlaceUpsert], items custom: [String: CollectionCard]) -> [MapEntry] {
        items
            .filter { !($0.name ?? "").isEmpty }
            .map { s in
                MapEntry(
                    summary: s,
                    place: s.targetEntity == "place" ? s.targetId.flatMap { places[$0] } : nil,
                    item: (s.targetEntity?.hasPrefix("collection:") ?? false) ? s.targetId.flatMap { custom[$0] } : nil
                )
            }
            .sorted { ($0.summary.position, $0.name.lowercased(), $0.id) < ($1.summary.position, $1.name.lowercased(), $1.id) }
    }

    /// The tag kind the chips offer: the one the most entries on the map are tagged with (a
    /// festival's `area`, a conference's `topic`), the first in the tags' order on a tie. Nil when
    /// no entry is tagged.
    static func chipKind(_ entries: [MapEntry], tags: [String: TagUpsert], tagOrder: [String]) -> String? {
        var count: [String: Int] = [:]
        for e in entries {
            for kind in Set(e.tagIds.compactMap { tags[$0]?.kind }) { count[kind, default: 0] += 1 }
        }
        guard let best = count.values.max() else { return nil }
        let order = tagOrder.compactMap { tags[$0]?.kind }
        return count.filter { $0.value == best }.keys.min { (order.firstIndex(of: $0) ?? .max, $0) < (order.firstIndex(of: $1) ?? .max, $1) }
    }

    /// The tags of `kind` some entry has, in the tags' order.
    static func chips(_ entries: [MapEntry], kind: String?, tags: [String: TagUpsert], tagOrder: [String]) -> [TagUpsert] {
        guard let kind else { return [] }
        let used = Set(entries.flatMap(\.tagIds))
        return tagOrder.compactMap { tags[$0] }.filter { $0.kind == kind && used.contains($0.id) }
    }

    /// The entries a chip and a search leave: `tagId` nil is "All"; `matches` nil is no search.
    static func filter(_ entries: [MapEntry], tagId: String?, matches: Set<String>?) -> [MapEntry] {
        entries.filter { e in
            (tagId.map { e.tagIds.contains($0) } ?? true) && (matches.map { $0.contains(e.id) } ?? true)
        }
    }

    /// The entries the store's search hits name: a place, a custom item or a feature (scenery is
    /// found by its own name). Hits for anything else, or not on this map, are ignored.
    static func matches(_ hits: [(collection: String, id: String)], entries: [MapEntry]) -> Set<String> {
        var byTarget: [String: String] = [:]
        for e in entries {
            byTarget["map-features/\(e.id)"] = e.id
            if let entity = e.summary.targetEntity, let target = e.summary.targetId {
                byTarget["\(entity == "place" ? "places" : entity)/\(target)"] = e.id
            }
        }
        return Set(hits.compactMap { byTarget["\($0.collection)/\($0.id)"] })
    }

    /// The store's full-text search, as many hits per collection as a map can hold.
    static func search(_ text: String, store: Store, locale: String) -> [(collection: String, id: String)] {
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty, let hits = try? store.search(locale: locale, text: query, perCollection: 200) else { return [] }
        return hits.map { ($0.collection, $0.id) }
    }

    /// A row's second line: the entry's tag of the chips' kind, else its first tag, else a custom
    /// item's subtitle; nil without any.
    static func subtitle(_ e: MapEntry, kind: String?, tags: [String: TagUpsert]) -> String? {
        let own = e.tagIds.compactMap { tags[$0] }
        return (own.first { $0.kind == kind } ?? own.first)?.name ?? e.item?.presentation.subtitle
    }
}
