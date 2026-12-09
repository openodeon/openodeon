import Foundation
import Observation

/// A favorite's item id, `<kind>:<id>`, as the server keeps it (CONTRACT.md, Devices and push).
enum FavoriteKey {
    static func session(_ id: String) -> String { "session:\(id)" }
    static func participant(_ id: String) -> String { "participant:\(id)" }
    static func activity(_ id: String) -> String { "activity:\(id)" }
    static func place(_ id: String) -> String { "place:\(id)" }

    /// The ids of one kind among favorite keys.
    static func ids(_ keys: Set<String>, kind: String) -> [String] {
        keys.compactMap { $0.hasPrefix("\(kind):") ? String($0.dropFirst(kind.count + 1)) : nil }.sorted()
    }
}

/// Favorites, kept by the store: one entry per item id, merged last writer wins with the
/// device id, pending until `DeviceSync` uploads them.
@MainActor
@Observable
final class Favorites {
    private(set) var ids: Set<String> = []
    @ObservationIgnored private let store: ContentStore?
    @ObservationIgnored private let now: @Sendable () -> Date
    /// Called after each toggle with the item id and its new state.
    @ObservationIgnored var onToggle: @MainActor (String, Bool) -> Void = { _, _ in }

    init(store: ContentStore?, initial: Set<String> = [], now: @escaping @Sendable () -> Date = { Date() }) {
        self.store = store
        self.now = now
        ids = initial
    }

    func contains(_ id: String) -> Bool { ids.contains(id) }

    /// Shows the change at once and writes it off the main actor; a failed write is undone.
    func toggle(_ id: String) {
        let on = !ids.contains(id)
        if on { ids.insert(id) } else { ids.remove(id) }
        guard let store else { return }
        let ms = Int64((now().timeIntervalSince1970 * 1000).rounded())
        Task {
            do {
                try await store.run { try $0.setFavorite(itemId: id, favorite: on, nowMs: ms) }
                self.onToggle(id, on)
            } catch {
                dataLog.error("favorite: \(String(describing: error), privacy: .public)")
                if on { self.ids.remove(id) } else { self.ids.insert(id) }
            }
        }
    }

    func reload() async {
        guard let store else { return }
        if let loaded = try? await store.run({ try $0.favoriteIds() }) { ids = Set(loaded) }
    }
}
