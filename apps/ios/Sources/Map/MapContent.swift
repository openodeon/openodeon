import Foundation
import OpenodeonCore

/// The camera a map opens on.
struct MapCamera: Sendable, Equatable {
    var latitude: Double
    var longitude: Double
    var zoom: Double
    var bearing: Double = 0
    var pitch: Double = 0
}

/// Everything a map draws and its sheet lists, read from the store off the main actor
/// (`MapContent.load`): the style ready for MapLibre, the `features` source, the camera, and the
/// items the features stand for.
struct MapContent: Sendable, Equatable {
    var mapId: String?
    var name: String?
    /// The style JSON with its `odeon://` URLs rewritten; nil while a stored map's style is
    /// neither stored nor reachable (the map shows its stand-in until it is).
    var style: String?
    /// The style draws from the downloaded files.
    var offline = false
    /// The style name to fetch when `style` is nil.
    var missingStyle: String?
    var features = ""
    var mediaIcons: [String] = []
    var maxBounds: MapLngLatBounds?
    /// Where the map opens: the map's view, else its features, else
    /// its bounds, fitted with the map's bearing and pitch. Nil: the map's own camera.
    var opening: MapOpeningView?
    /// The map's own camera, as the style holds it.
    var camera: MapCamera?
    /// The features' extent, to frame them.
    var extent: MapLngLatBounds?
    /// The basemap's attribution, plain text as the server stores it; nil without streets.
    var attribution: String?
    var entries: [MapEntry] = []
    /// Every drawn feature, named or not.
    var items: [MapFeatureSummary] = []
    var media: [String: MediaUpsert] = [:]

    static let empty = MapContent()

    /// The map's places and features have nothing to draw.
    var isEmpty: Bool { items.isEmpty }

    func entry(_ id: String?) -> MapEntry? { id.flatMap { id in entries.first { $0.id == id } } }
    func item(_ id: String?) -> MapFeatureSummary? { id.flatMap { id in items.first { $0.id == id } } }

    /// The feature that stands for an item: `place`, `collection:<key>`.
    func feature(targeting entity: String, id: String) -> MapFeatureSummary? {
        items.first { $0.targetEntity == entity && $0.targetId == id }
    }

    /// `mapId` nil reads the edition's map. `places` (JSON array) limits the places drawn to a
    /// block's query. `themeColors` is `AppTheme.colors` as JSON, for the style of places drawn
    /// without a map. `at` says where map files are.
    static func load(store: Store, locale: String, mapId: String?, places: String?, themeColors: String, at: MapStyleLocations) -> MapContent {
        do {
            let data = try store.mapData(locale: locale, mapId: mapId, places: places)
            var out = MapContent()
            out.mapId = data.mapId
            out.features = data.features.collection
            out.mediaIcons = data.features.mediaIcons
            out.maxBounds = data.maxBounds
            out.opening = data.opening
            out.items = data.features.items
            out.extent = extent(data.features.items)
            if let json = data.map, let map = try? JSONDecoder().decode(EventMapUpsert.self, from: Data(json.utf8)) {
                out.name = map.name
                if let c = map.center {
                    out.camera = MapCamera(latitude: c.latitude, longitude: c.longitude, zoom: map.zoom ?? 15, bearing: map.bearing ?? 0, pitch: map.pitch ?? 0)
                } else if let b = map.bounds {
                    out.camera = MapCamera(latitude: (b.south + b.north) / 2, longitude: (b.west + b.east) / 2, zoom: map.zoom ?? 15, bearing: map.bearing ?? 0, pitch: map.pitch ?? 0)
                }
                if map.basemap == .streets, map.tiles?.name != nil {
                    out.attribution = map.tiles?.attribution.flatMap { $0.isEmpty ? nil : $0 } ?? "© OpenStreetMap contributors"
                }
            }
            if let name = data.style {
                if let ready = try store.mapStyleJson(name: name, at: at) {
                    out.style = ready.json
                    out.offline = ready.offline
                } else {
                    out.missingStyle = name
                }
            } else {
                // No map: the places on the theme's background.
                out.style = try mapAppStyle(style: mapPlacesStyle(themeColors: themeColors), at: online(at))
            }
            // What the features stand for, for the sheet.
            let placeIds = data.features.items.filter { $0.targetEntity == "place" }.compactMap(\.targetId)
            let places: [PlaceUpsert] = Resolver.items(store, locale, "places", placeIds)
            // Custom items, presented with their collection's schema.
            let ofFeeds = data.features.items.compactMap { item in item.targetEntity.flatMap { $0.hasPrefix("collection:") ? (feed: $0, item: item) : nil } }
            let byFeed = Dictionary(grouping: ofFeeds, by: \.feed)
            let raw = byFeed.flatMap { feed, found in Resolver.customItems(store, locale, feed, found.compactMap(\.item.targetId)) }
            let definitions = Resolver.collectionDefinitions(store, locale, ids: Set(raw.map(\.collectionId)))
            let cards = Resolver.present(raw, definitions: definitions, store: store, locale: locale)
            let custom = Dictionary(cards.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            out.entries = MapBrowse.entries(data.features.items, places: Dictionary(places.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }), items: custom)
            let mediaIds = Set(places.compactMap(\.imageId) + cards.compactMap(\.presentation.imageId) + data.features.mediaIcons)
            out.media = Resolver.media(store, locale, ids: mediaIds)
            return out
        } catch {
            mapLog.error("map data: \(String(describing: error), privacy: .public)")
            return MapContent()
        }
    }

    /// A style fetched from the API before it is stored: drawn online.
    static func remoteStyle(_ json: String, at: MapStyleLocations) -> String? {
        try? mapAppStyle(style: json, at: online(at))
    }

    private static func online(_ at: MapStyleLocations) -> MapStyleLocations {
        var at = at
        at.files = nil
        return at
    }

    /// The box around every feature, to frame a map without a camera.
    static func extent(_ items: [MapFeatureSummary]) -> MapLngLatBounds? {
        let boxes = items.compactMap { $0.bounds ?? $0.center.map { MapLngLatBounds(west: $0.longitude, south: $0.latitude, east: $0.longitude, north: $0.latitude) } }
        guard let first = boxes.first else { return nil }
        return boxes.dropFirst().reduce(first) { a, b in
            MapLngLatBounds(west: min(a.west, b.west), south: min(a.south, b.south), east: max(a.east, b.east), north: max(a.north, b.north))
        }
    }
}
