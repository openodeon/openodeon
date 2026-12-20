import Foundation
@testable import Openodeon

/// The app's own bundle (festival-demo, the schema's fixture edition) and helpers around it.
enum Fixtures {
    static let client = ClientInfo(version: "0.1.0", build: 10)
    /// A week before the fixture edition (9 to 11 July 2027, Paris).
    static let beforeFestival = try! Date("2027-07-02T10:00:00Z", strategy: .iso8601)

    static var bundle: BundledContent { .main }

    /// A fresh store in a temporary directory.
    static func store() throws -> ContentStore {
        try ContentStore.open(event: "e7e00000-0000-4000-8000-000000000001", in: FileManager.default.temporaryDirectory.appending(path: "odeon-\(UUID().uuidString)"))
    }

    static func syncer(_ store: ContentStore) -> Syncer {
        Syncer(client: SyncClient(baseURL: URL(string: "https://odeon.test")!, client: client, session: StubProtocol.session()),
               store: store, event: "e7e00000-0000-4000-8000-000000000001")
    }

    @MainActor
    static func model(_ store: ContentStore, syncer: Syncer? = nil, links: WebLinks? = nil) throws -> AppModel {
        AppModel(store: store, bundle: bundle, manifest: try bundle.manifest(), syncer: syncer, client: client, links: links,
                 preferredLanguages: ["en-GB"], clock: { beforeFestival })
    }

    static func json(_ object: Any) -> Data {
        try! JSONSerialization.data(withJSONObject: object)
    }

    static func query(_ request: URLRequest) -> [String: String] {
        let items = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    }

    /// A feed page; `full` when it reads from the start (no `since`); `more` when the feed goes on
    /// after it.
    static func feed(_ collection: String, cursor: String, upserts: [[String: Any]] = [], tombstones: [[String: Any]] = [], full: Bool = false, more: Bool = false) -> Data {
        json(["proto": 1, "collection": collection, "cursor": cursor, "epoch": 0, "full": full, "more": more, "upserts": upserts, "tombstones": tombstones])
    }

    static func pointer(_ name: String, min: Int = 0, recommended: Int = 0, heads: [String: String]? = nil) -> Data {
        var pointer: [String: Any] = ["name": name, "proto": 1, "minSupportedBuild": min, "recommendedBuild": recommended]
        if let heads { pointer["heads"] = heads }
        return json(pointer)
    }
}
