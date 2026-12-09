import Foundation

/// The target of an app link that survives the install. On iOS no store hands a link to
/// the app it installs, so on its first launch the app asks the server whether a tap on the event's
/// link page, from this network address, preceded it: `POST /v1/app/link-claim` with the event's
/// id, answered `{ "link": "<target>" | null }`.
struct LinkClaim: Sendable {
    let address: ApiAddress
    let client: ClientInfo
    let session: URLSession
    /// How long after sending the request an answer still counts. A later one would move the
    /// screen under someone who has started using the app, and is dropped.
    var deadline: TimeInterval = 5

    var baseURL: URL { address.url }

    init(address: ApiAddress, client: ClientInfo, session: URLSession) {
        self.address = address
        self.client = client
        self.session = session
    }

    init(baseURL: URL, client: ClientInfo, session: URLSession) {
        self.init(address: ApiAddress(fixed: baseURL), client: client, session: session)
    }

    /// The claimed target; nil for no link, any status but 200, a body it cannot read, a network
    /// failure, or an answer later than `deadline`.
    func claim(eventId: String) async -> AppLink? {
        let url = baseURL.appending(path: "v1/app/link-claim").appending(queryItems: [URLQueryItem(name: "event", value: eventId)])
        var request = URLRequest(url: url)
        request.timeoutInterval = deadline
        request.httpMethod = "POST"
        request.setValue(client.header, forHTTPHeaderField: ClientInfo.headerName)
        address.identify(&request)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let sent = Date()
        guard let (data, response) = try? await session.data(for: request),
              Date().timeIntervalSince(sent) <= deadline,
              (response as? HTTPURLResponse)?.statusCode == 200,
              let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let target = body["link"] as? String else { return nil }
        // The server never answers a buyer's link here; one that did would not be claimed.
        guard let link = AppLink.parse(webTarget: target), !link.carriesTicketToken else { return nil }
        return link
    }

    /// The claim of the install's first launch: once ever, whatever its answer. The mark is stored
    /// before the request is sent, so a launch that ends during the request does not ask again.
    func claimOnce(eventId: String, store: ContentStore) async -> AppLink? {
        let marked = try? await store.run { s -> Bool in
            guard try s.setting(key: SettingKey.linkClaimed) == nil else { return false }
            try s.setSetting(key: SettingKey.linkClaimed, value: "1")
            return true
        }
        guard marked == true else { return nil }
        return await claim(eventId: eventId)
    }
}
