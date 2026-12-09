import Foundation
import Observation
import OpenodeonCore
import SwiftUI

/// What map views need of the app beyond the content: where map files are and how to fetch what
/// is missing.
struct MapServices: Sendable {
    /// The offline files of the event's store; nil keeps none (golden tests, previews).
    var files: MapFiles?
    var client: SyncClient?
    var locations: MapStyleLocations

    static let none = MapServices(files: nil, client: nil, locations: MapStyleLocations(assets: MapAssets.url.absoluteString, apiBase: "", files: nil))

    /// A style the store does not hold yet, from the API.
    func fetchStyle(_ name: String) async -> String? {
        guard let client else { return nil }
        var request = URLRequest(url: client.url("map-styles/\(name)", query: [:]))
        request.setValue(client.client.header, forHTTPHeaderField: ClientInfo.headerName)
        guard let (data, response) = try? await client.session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return String(decoding: data, as: UTF8.self)
    }
}

extension EnvironmentValues {
    @Entry var mapServices = MapServices.none
}

/// One map view's content, read when it appears and whenever the content changes.
@MainActor
@Observable
final class MapState {
    private(set) var content = MapContent.empty
    private(set) var loaded = false

    /// `places`: a block's places as JSON (nil: every stored place).
    func load(reader: ContentReader?, services: MapServices, mapId: String?, places: String?, theme: AppTheme) async {
        guard let reader else { return }
        let colors = String(decoding: (try? JSONEncoder().encode(theme.colors)) ?? Data("{}".utf8), as: UTF8.self)
        let at = services.locations
        var next = await reader.read { store, locale in
            MapContent.load(store: store, locale: locale, mapId: mapId, places: places, themeColors: colors, at: at)
        } ?? MapContent()
        if next.style == nil, let name = next.missingStyle, let json = await services.fetchStyle(name) {
            next.style = MapContent.remoteStyle(json, at: at)
        }
        // A style that loaded keeps drawing: switching to the offline copy would reload the map
        // under the person's eyes. The next visit draws from the files.
        if loaded, content.style != nil, next.style != nil, content.mapId == next.mapId, content.offline != next.offline {
            next.style = content.style
            next.offline = content.offline
        }
        if next != content { content = next }
        loaded = true
    }
}

/// What a shared feature opens: the app link `https://{host}{linkPath}/map/<mapId>?feature=<id>`
/// on the build's canonical link host or the draft's (`ResolvedContent.shareLinks`), else
/// `<scheme>://map/<mapId>?feature=<id>`.
enum MapLink {
    static func url(scheme: String?, web: WebLinks?, mapId: String?, feature: String?) -> URL? {
        let target = AppLinkTarget.map(mapId: mapId, feature: feature)
        if let web { return web.url(target) }
        guard let scheme, !scheme.isEmpty, let text = appLinkTargetText(target: target) else { return nil }
        return URL(string: "\(scheme)://\(text)")
    }
}
