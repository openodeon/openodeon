import Foundation
import OpenodeonCore

/// What a data block's query resolved to.
enum BlockData: Sendable, Equatable {
    case sessions([SessionUpsert])
    case participants([ParticipantUpsert])
    case places([PlaceUpsert])
    case articles([ArticleUpsert])
    case faqs([FaqUpsert])
    case partners([PartnerUpsert])
    case collectionItems([CollectionCard])
    case activities(ActivityListing)

    var isEmpty: Bool {
        switch self {
        case .sessions(let a): a.isEmpty
        case .participants(let a): a.isEmpty
        case .places(let a): a.isEmpty
        case .articles(let a): a.isEmpty
        case .faqs(let a): a.isEmpty
        case .partners(let a): a.isEmpty
        case .collectionItems(let a): a.isEmpty
        case .activities(let a): a.items.isEmpty
        }
    }
}

/// An item of a custom collection as the app shows it: the core's presentation of it
/// against its collection's schema (`presentCollectionItem`), and the names of the items its `ref`
/// fields point to, for those the app has.
struct CollectionCard: Sendable, Equatable, Identifiable {
    var id: String
    var presentation: CollectionItemPresentation
    /// Names by `<target>/<id>` (`place/…`, `collection:food-trucks/…`). A ref without one is
    /// left out of what the card shows.
    var refNames: [String: String] = [:]
    /// Its collection's key and name, from the `collections` feed; empty when the app does not
    /// have the collection's definition.
    var key = ""
    var collectionName = ""

    func refName(target: String, id: String) -> String? { refNames["\(target)/\(id)"] }

    /// Its screen; nil without its collection's definition.
    var route: Route? { key.isEmpty ? nil : .collectionItem(key, id) }

    /// What its screen and a search hit are titled: the presented title, else the collection's
    /// name.
    var title: String { presentation.title.isEmpty ? collectionName : presentation.title }

    /// The screen a `ref` opens, when the app has the item it points to (it has a name): a
    /// participant's, an activity's, a place's, a session's or another custom item's. A media item
    /// has none.
    func route(target: String, id: String) -> Route? {
        guard refName(target: target, id: id) != nil else { return nil }
        switch target {
        case "participant": return .participant(id)
        case "activity": return .activity(id)
        case "place": return .place(id)
        case "session": return .session(id)
        case let feed where feed.hasPrefix("collection:"): return .collectionItem(String(feed.dropFirst(11)), id)
        default: return nil
        }
    }
}

/// A custom collection's definition, from the `collections` feed.
struct CollectionDefinition: Sendable, Equatable {
    var id: String
    var key: String
    var name: String
    /// Its `jsonSchema` as JSON, as `presentCollectionItem` reads it.
    var schema: String
}

/// An item an `entity` link names, when it is in its feed.
struct EntityRef: Sendable, Equatable {
    var entity: LinkTargetEntity
    var id: String
    var title: String
}

/// The current locale's content as the screens render it: every data block's items, and the small
/// lookups rows need (places, categories, tags, media, the items links name). Resolved off the main
/// actor from the store whenever a feed, the snapshot, the locale or the minute changes.
struct ResolvedContent: Sendable, Equatable {
    var blocks: [String: BlockData] = [:]
    var places: [String: PlaceUpsert] = [:]
    /// Places in their own order (timetable lanes).
    var placeOrder: [String] = []
    var categories: [String: CategoryUpsert] = [:]
    var tags: [String: TagUpsert] = [:]
    /// Tags in their own order (groups and filter chips).
    var tagOrder: [String] = []
    var media: [String: MediaUpsert] = [:]
    var entities: [String: EntityRef] = [:]
    /// The festival days each participant plays, in order.
    var playingDays: [String: [String]] = [:]
    /// The edition's activities by id: what a session's row says of what is on.
    var activities: [String: ActivityBrief] = [:]
    /// The edition's participants' names by id: who a session's row names beside its title.
    var participantNames: [String: String] = [:]
    /// When and where each participant plays: their timed sessions not cancelled, by start. Resolved with
    /// `playingDays`.
    var performances: [String: [Performance]] = [:]
    /// The website's address of each page, in the snapshot's locale (`event.pageUrls`): what a
    /// `page:` link in markdown and a notification's `page` link open.
    var pageUrls: [String: URL] = [:]
    /// The install's logo.dev publishable key (the snapshot's `logoDevToken`): with it a
    /// web link shows the logo of its site (`LinkLogo`). Nil: no logos, and nothing asks logo.dev.
    var logoDevToken: String?
    /// The title of each screen of the app, by id: what a `screen` link opens and is named after.
    var screenTitles: [String: String] = [:]
    /// The forms `form@1` blocks and `form` links name, by id, for those in the `forms` feed. Empty
    /// while `block:form@1` is switched off or the snapshot gives no address for the forms' pages
    /// (`formsUrl`): no block draws a form and no link opens one.
    var forms: [String: FormUpsert] = [:]
    /// The snapshot's `event.formsUrl`: the address under which the website has the forms' pages
    /// in the snapshot's locale, which the app shows in a web view (`FormPage`); nil without one.
    var formsUrl: String?
    /// The addresses items are shared at: the build's link hosts, else the app link a draft gives
    /// (the snapshot's `event.appLinkUrl`, in openodeon Go); nil without either.
    var shareLinks: WebLinks?
    /// The event's name in the snapshot's locale: what a form without a title is called.
    var eventName = ""
    /// The other editions the snapshot lists, by id: what a block or a screen drawn in one of them
    /// reads in place of the lookups above (`scoped(to:)`).
    var editions: [String: EditionScope] = [:]
    /// Their ids, the latest first.
    var editionOrder: [String] = []
    /// Set on the content of a block or screen drawn in another edition: that edition's id.
    var scopedEdition: String?
    /// The edition the snapshot is of (`event.editionId`).
    var currentEdition: String?

    static let empty = ResolvedContent()

    func data(_ blockId: String) -> BlockData? { blocks[blockId] }

    func sessions(_ blockId: String) -> [SessionUpsert] {
        if case .sessions(let a)? = blocks[blockId] { return a }
        return []
    }

    func participants(_ blockId: String) -> [ParticipantUpsert] {
        if case .participants(let a)? = blocks[blockId] { return a }
        return []
    }

    func places(_ blockId: String) -> [PlaceUpsert] {
        if case .places(let a)? = blocks[blockId] { return a }
        return []
    }

    func articles(_ blockId: String) -> [ArticleUpsert] {
        if case .articles(let a)? = blocks[blockId] { return a }
        return []
    }

    func faqs(_ blockId: String) -> [FaqUpsert] {
        if case .faqs(let a)? = blocks[blockId] { return a }
        return []
    }

    func partners(_ blockId: String) -> [PartnerUpsert] {
        if case .partners(let a)? = blocks[blockId] { return a }
        return []
    }

    func collectionItems(_ blockId: String) -> [CollectionCard] {
        if case .collectionItems(let a)? = blocks[blockId] { return a }
        return []
    }

    /// An activities block's activities and what their cards read; empty without them.
    func activities(_ blockId: String) -> ActivityListing {
        if case .activities(let a)? = blocks[blockId] { return a }
        return ActivityListing()
    }

    /// Tags of `kind`, in their order.
    func tags(ofKind kind: String) -> [TagUpsert] {
        tagOrder.compactMap { tags[$0] }.filter { $0.kind == kind }
    }

    /// A participant's next performance at `now`: the first not over yet, else their last.
    func nextPerformance(of participantId: String, at now: Date) -> Performance? {
        guard let all = performances[participantId], !all.isEmpty else { return nil }
        return all.first { ($0.end ?? $0.start) > now } ?? all.last
    }

    /// What a `form` link without a label is called: its title, else the event's name.
    func title(of form: FormUpsert) -> String {
        if let t = form.title, !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return t }
        return eventName
    }

    func merging(media more: [String: MediaUpsert]) -> ResolvedContent {
        var copy = self
        copy.media.merge(more) { a, _ in a }
        return copy
    }
}

/// A participant's timed session, as rows show it: `Sun 15 · 9:15 PM · Vino Stage`.
struct Performance: Sendable, Equatable {
    var sessionId: String
    var start: Date
    var end: Date?
    /// Its festival day, `YYYY-MM-DD`.
    var day: String
    var placeId: String?
}

/// The query context the core evaluates `when`, `today`, `day`, `from`, `to` and `seasonId` with.
struct QueryContext: Encodable, Sendable {
    var now: String
    var timeZone: String
    var dayStartsAt: String
    var seasons: [String: SnapshotSeason]

    init(event: EventInfo, now: Date) {
        self.now = EventTime.iso(now)
        timeZone = event.timeZoneId
        dayStartsAt = event.dayStartsAt
        seasons = event.seasons
    }

    var json: String { String(decoding: (try? JSONEncoder().encode(self)) ?? Data("{}".utf8), as: UTF8.self) }
}

/// Reads the store for the screens. Every function is synchronous and runs off the main actor.
enum Resolver {
    static func resolve(snapshot: LayoutSnapshot, store: Store, locale: String, now: Date) -> ResolvedContent {
        let event = EventInfo(snapshot.event)
        let ctx = QueryContext(event: event, now: now).json
        var out = ResolvedContent()
        let blocks = snapshot.screens.flatMap(\.blocks)

        for block in blocks {
            switch block {
            case .schedule(let b): out.blocks[b.id] = .sessions(query(store, locale, b.props.query, ctx, expecting: .sessions))
            case .lineup(let b): out.blocks[b.id] = .participants(query(store, locale, b.props.query, ctx, expecting: .participants))
            case .places(let b): out.blocks[b.id] = .places(query(store, locale, b.props.query, ctx, expecting: .places))
            case .news(let b): out.blocks[b.id] = .articles(query(store, locale, b.props.query, ctx, expecting: .articles))
            case .faq(let b): out.blocks[b.id] = .faqs(query(store, locale, b.props.query, ctx, expecting: .faqs))
            case .sponsors(let b): out.blocks[b.id] = .partners(query(store, locale, b.props.query, ctx, expecting: .partners))
            case .collection(let b): out.blocks[b.id] = .collectionItems(collectionItems(store, locale, b.props.query, ctx))
            default: break
            }
        }

        let places: [PlaceUpsert] = query(store, locale, DataQuery(source: .places, sort: .position), ctx, expecting: .places)
        out.places = Dictionary(places.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        out.placeOrder = places.map(\.id)
        let categories: [CategoryUpsert] = query(store, locale, DataQuery(source: .categories, sort: .position), ctx, expecting: .categories)
        out.categories = Dictionary(categories.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let tags: [TagUpsert] = query(store, locale, DataQuery(source: .tags, sort: .position), ctx, expecting: .tags)
        out.tags = Dictionary(tags.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        out.tagOrder = tags.map(\.id)

        /// Whether a lineup drawn in `edition` (nil: the snapshot's) shows or filters by days.
        func lineupDays(in edition: String?) -> Bool {
            blocks.contains { block in
                guard case .lineup(let b) = block, block.otherEdition(current: event.editionId) == edition else { return false }
                return b.props.showDays == true || b.props.filterByDay == true
            }
        }
        let all: [SessionUpsert] = query(store, locale, DataQuery(source: .sessions, sort: .start), ctx, expecting: .sessions)
        // Each edition's sessions by start (nil: the snapshot's), what activities blocks read.
        var sessionsOf: [String?: [SessionUpsert]] = [nil: all]
        (out.activities, out.participantNames) = whatIsOn(store, locale, ctx, edition: nil, sessions: all)
        if lineupDays(in: nil) {
            let through = out.activities.mapValues(\.participants)
            out.playingDays = playingDays(all, event: event, through: through)
            out.performances = performances(all, event: event, through: through)
        }

        // The other editions the snapshot lists: what their blocks' rows and their items' screens
        // look up. The store resolves these queries over that edition's feeds, in its zone.
        out.currentEdition = event.editionId
        out.editionOrder = snapshot.event.listedEditions
        for id in out.editionOrder {
            guard let listed = snapshot.event.editions?[id] else { continue }
            var scope = EditionScope(id: id, event: event.inEdition(id, listed))
            let places: [PlaceUpsert] = query(store, locale, DataQuery(edition: id, source: .places, sort: .position), ctx, expecting: .places)
            scope.places = Dictionary(places.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            scope.placeOrder = places.map(\.id)
            let all: [SessionUpsert] = query(store, locale, DataQuery(edition: id, source: .sessions, sort: .start), ctx, expecting: .sessions)
            sessionsOf[id] = all
            (scope.activities, scope.participantNames) = whatIsOn(store, locale, ctx, edition: id, sessions: all)
            if lineupDays(in: id) {
                let through = scope.activities.mapValues(\.participants)
                scope.playingDays = playingDays(all, event: scope.event, through: through)
                scope.performances = performances(all, event: scope.event, through: through)
            }
            out.editions[id] = scope
        }

        // Activities blocks, with the sessions of the edition they are drawn in.
        for block in blocks {
            guard case .activities(let b) = block else { continue }
            let edition = block.otherEdition(current: event.editionId)
            let list: [ActivityUpsert] = query(store, locale, b.props.query, ctx, expecting: .activities)
            let sessions = sessionsOf[edition] ?? query(store, locale, DataQuery(edition: edition, source: .sessions, sort: .start), ctx, expecting: .sessions)
            let types: [ActivityTypeUpsert] = items(store, locale, "activity-types", Array(Set(list.compactMap(\.activityTypeId))).sorted())
            out.blocks[b.id] = .activities(ActivityListing(list, sessions: sessions, types: types, event: edition.flatMap { out.editions[$0]?.event } ?? event))
        }

        out.media = media(store, locale, ids: mediaIds(blocks: blocks, content: out, app: snapshot.app))
        out.entities = entities(store, locale, links: blocks.flatMap(\.links))
        out.pageUrls = pageUrls(snapshot.event)
        out.logoDevToken = snapshot.logoDevToken
        out.screenTitles = Dictionary(snapshot.screens.map { ($0.id, $0.title) }, uniquingKeysWith: { a, _ in a })
        out.eventName = snapshot.event.name ?? ""
        out.shareLinks = WebLinks.main ?? WebLinks(home: snapshot.event.appLinkUrl)
        out.formsUrl = snapshot.event.formsUrl.flatMap { $0.isEmpty ? nil : $0 }
        if out.formsUrl != nil, !KillSwitches(snapshot.killSwitches ?? []).blocks.contains(FormBlock.type) {
            out.forms = forms(store, locale, ids: blocks.formIds)
        }
        return out
    }

    /// The activities and the participants' names of an edition (nil: the snapshot's), what a
    /// session's row names.
    static func whatIsOn(_ store: Store, _ locale: String, _ ctx: String, edition: String?, sessions: [SessionUpsert]) -> ([String: ActivityBrief], [String: String]) {
        let activities: [ActivityUpsert] = query(store, locale, DataQuery(edition: edition, source: .activities), ctx, expecting: .activities)
        let participants: [ParticipantUpsert] = query(store, locale, DataQuery(edition: edition, source: .participants), ctx, expecting: .participants)
        return (Activities.briefs(activities, sessions: sessions),
                Dictionary(participants.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a }))
    }

    static func forms(_ store: Store, _ locale: String, ids: Set<String>) -> [String: FormUpsert] {
        let found: [FormUpsert] = items(store, locale, "forms", ids.sorted())
        return Dictionary(found.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    /// The items of a query whose source is the block's own; a query of another source shows
    /// nothing, as on the web.
    static func query<T: Decodable & Sendable>(_ store: Store, _ locale: String, _ q: DataQuery, _ ctx: String, expecting source: QuerySource) -> [T] {
        guard q.source == source else { return [] }
        do {
            let json = try store.query(locale: locale, query: String(decoding: try JSONEncoder().encode(q), as: UTF8.self), context: ctx)
            return try JSONDecoder().decode([Lenient<T>].self, from: Data(json.utf8)).compactMap(\.value)
        } catch {
            dataLog.error("query \(source.rawValue, privacy: .public): \(String(describing: error), privacy: .public)")
            return []
        }
    }

    /// The items of a `custom` query, presented with their collection's schema from the
    /// `collections` feed. Left out: items whose collection has no definition there (the app does
    /// not have that collection), and items with no title, picture, subtitle or text to show.
    static func collectionItems(_ store: Store, _ locale: String, _ q: DataQuery, _ ctx: String) -> [CollectionCard] {
        guard q.source == .custom, let key = q.collection, !key.isEmpty else { return [] }
        let found: [RawItem]
        do {
            found = RawItem.parse(try store.query(locale: locale, query: String(decoding: try JSONEncoder().encode(q), as: UTF8.self), context: ctx))
        } catch {
            dataLog.error("query custom: \(String(describing: error), privacy: .public)")
            return []
        }
        let definitions = collectionDefinitions(store, locale, ids: Set(found.map(\.collectionId)))
        return present(found.filter { definitions[$0.collectionId] != nil }, definitions: definitions, store: store, locale: locale)
            .filter { c in
                let p = c.presentation
                return !p.title.isEmpty || p.imageId != nil || p.subtitle != nil || p.text != nil
            }
    }

    /// Custom items of a feed by id, in the order of `ids`, as `present` reads them.
    static func customItems(_ store: Store, _ locale: String, _ feed: String, _ ids: [String]) -> [RawItem] {
        guard !ids.isEmpty else { return [] }
        do {
            return RawItem.parse(try store.items(locale: locale, collection: feed, ids: ids))
        } catch {
            dataLog.error("items \(feed, privacy: .public): \(String(describing: error), privacy: .public)")
            return []
        }
    }

    /// The definitions of the collections with these ids (an item's `collectionId`), by id.
    static func collectionDefinitions(_ store: Store, _ locale: String, ids: Set<String>) -> [String: CollectionDefinition] {
        guard !ids.isEmpty, let json = try? store.items(locale: locale, collection: "collections", ids: ids.sorted()),
              let array = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [[String: Any]] else { return [:] }
        var out: [String: CollectionDefinition] = [:]
        for c in array {
            guard let id = c["id"] as? String, let key = c["key"] as? String, let schema = c["jsonSchema"] as? [String: Any],
                  let data = try? JSONSerialization.data(withJSONObject: schema) else { continue }
            out[id] = CollectionDefinition(id: id, key: key, name: c["name"] as? String ?? "", schema: String(decoding: data, as: UTF8.self))
        }
        return out
    }

    /// Cards of `items`, presented with their collection's definition (an item without one is
    /// presented as with a schema without properties: named by `name`, else `title`, and no
    /// fields, and has no screen), their refs named.
    static func present(_ items: [RawItem], definitions: [String: CollectionDefinition], store: Store, locale: String) -> [CollectionCard] {
        let cards = items.compactMap { item -> CollectionCard? in
            do {
                let definition = definitions[item.collectionId]
                return CollectionCard(id: item.id, presentation: try presentCollectionItem(jsonSchema: definition?.schema ?? "{}", item: item.json),
                                      key: definition?.key ?? "", collectionName: definition?.name ?? "")
            } catch {
                dataLog.error("present \(item.id, privacy: .public): \(String(describing: error), privacy: .public)")
                return nil
            }
        }
        let names = refNames(store, locale, refs: cards.flatMap { $0.presentation.fields.flatMap(\.value.refs) })
        guard !names.isEmpty else { return cards }
        return cards.map { card in
            var card = card
            for (target, id) in card.presentation.fields.flatMap(\.value.refs) {
                card.refNames["\(target)/\(id)"] = names["\(target)/\(id)"]
            }
            return card
        }
    }

    /// The names of the items refs point to, by `<target>/<id>`, for those in their feeds: a
    /// participant's or place's name, an activity's or a session's title, a custom item's presented
    /// title. Media
    /// have no name.
    static func refNames(_ store: Store, _ locale: String, refs: [(target: String, id: String)]) -> [String: String] {
        var out: [String: String] = [:]
        for (target, group) in Dictionary(grouping: refs, by: \.target) {
            let ids = Set(group.map(\.id)).sorted()
            func put(_ id: String, _ name: String) { if !name.isEmpty { out["\(target)/\(id)"] = name } }
            switch target {
            case "participant": for p in items(store, locale, "participants", ids) as [ParticipantUpsert] { put(p.id, p.name) }
            case "place": for p in items(store, locale, "places", ids) as [PlaceUpsert] { put(p.id, p.name) }
            case "activity": for a in items(store, locale, "activities", ids) as [ActivityUpsert] { put(a.id, a.title) }
            case "session": for s in items(store, locale, "sessions", ids) as [SessionUpsert] { put(s.id, s.title) }
            case let feed where feed.hasPrefix("collection:"):
                let found = customItems(store, locale, feed, ids)
                let definitions = collectionDefinitions(store, locale, ids: Set(found.map(\.collectionId)))
                for item in found {
                    guard let schema = definitions[item.collectionId]?.schema, let p = try? presentCollectionItem(jsonSchema: schema, item: item.json) else { continue }
                    put(item.id, p.title)
                }
            default: break
            }
        }
        return out
    }

    /// `event.pageUrls` with only http(s) addresses kept.
    static func pageUrls(_ event: SnapshotEvent) -> [String: URL] {
        (event.pageUrls ?? [:]).compactMapValues { s in
            URL(string: s).flatMap { ["http", "https"].contains($0.scheme?.lowercased() ?? "") ? $0 : nil }
        }
    }

    /// Items of a feed by id, in the order of `ids`; missing ones are left out.
    static func items<T: Decodable & Sendable>(_ store: Store, _ locale: String, _ collection: String, _ ids: [String]) -> [T] {
        guard !ids.isEmpty else { return [] }
        do {
            let json = try store.items(locale: locale, collection: collection, ids: ids)
            return try JSONDecoder().decode([Lenient<T>].self, from: Data(json.utf8)).compactMap(\.value)
        } catch {
            dataLog.error("items \(collection, privacy: .public): \(String(describing: error), privacy: .public)")
            return []
        }
    }

    /// An item wherever the app holds it: in the snapshot's edition, else in the listed editions,
    /// the latest first (`Store.findItem`). `edition` names the listed edition it is of.
    static func located<T: Decodable & Sendable>(_ store: Store, _ locale: String, _ feed: String, _ id: String) -> (item: T, edition: String?)? {
        do {
            guard let found = try store.findItem(locale: locale, feed: feed, id: id),
                  let item = try JSONDecoder().decode(Lenient<T>.self, from: Data(found.item.utf8)).value else { return nil }
            return (item, found.edition)
        } catch {
            dataLog.error("find \(feed, privacy: .public): \(String(describing: error), privacy: .public)")
            return nil
        }
    }

    /// Items of a feed by id as `items` gives them, each one the snapshot's edition does not hold
    /// taken from the listed edition that does: what a link may name.
    static func itemsAnywhere<T: Decodable & Sendable>(_ store: Store, _ locale: String, _ feed: String, _ ids: [String], id: (T) -> String) -> [T] {
        let own: [T] = items(store, locale, feed, ids)
        let have = Set(own.map(id))
        return own + ids.filter { !have.contains($0) }.compactMap { (located(store, locale, feed, $0) as (item: T, edition: String?)?)?.item }
    }

    static func media(_ store: Store, _ locale: String, ids: Set<String>) -> [String: MediaUpsert] {
        let found: [MediaUpsert] = items(store, locale, "media", ids.sorted())
        return Dictionary(found.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    /// The festival days each participant is on, theirs and their activities' sessions
    /// (`through`: each activity's participants, by id).
    static func playingDays(_ sessions: [SessionUpsert], event: EventInfo, through: [String: [String]] = [:]) -> [String: [String]] {
        var out: [String: [String]] = [:]
        for s in sessions {
            guard let day = event.festivalDay(of: s) else { continue }
            for p in s.participantIds(through: through) where !(out[p]?.contains(day) ?? false) {
                out[p, default: []].append(day)
            }
        }
        return out.mapValues { $0.sorted() }
    }

    /// Each participant's timed sessions, theirs and their activities', by start, from sessions
    /// sorted by start. A cancelled session is no performance (as on Android and the web).
    static func performances(_ sessions: [SessionUpsert], event: EventInfo, through: [String: [String]] = [:]) -> [String: [Performance]] {
        var out: [String: [Performance]] = [:]
        for s in sessions where !EventTime.isCancelled(s) {
            guard let start = EventTime.parse(s.startsAt) else { continue }
            let p = Performance(sessionId: s.id, start: start, end: EventTime.parse(s.endsAt), day: event.festivalDay(start), placeId: s.placeId)
            for id in s.participantIds(through: through) { out[id, default: []].append(p) }
        }
        return out.mapValues { $0.sorted { $0.start < $1.start } }
    }

    private static func mediaIds(blocks: [Block], content: ResolvedContent, app: SnapshotApp?) -> Set<String> {
        var ids = Set<String>()
        func add(_ id: String?) { if let id, !id.isEmpty { ids.insert(id) } }
        add(app?.iconId)
        // openodeon Go shows the draft's launch screen.
        add(app?.splashId)
        // The theme's own font files (`ThemeFontFiles`).
        add(app?.theme.fonts?.displayFileId)
        add(app?.theme.fonts?.bodyFileId)
        for block in blocks {
            switch block {
            case .hero(let b): add(b.props.imageId); add(b.props.videoId); add(b.props.logoId)
            case .image(let b): b.props.items.forEach { add($0.imageId) }
            case .cards(let b): b.props.items.forEach { add($0.imageId) }
            default: break
            }
        }
        for data in content.blocks.values {
            switch data {
            case .sessions(let a): a.forEach { add($0.imageId) }
            case .participants(let a): a.forEach { add($0.imageId) }
            case .places(let a): a.forEach { add($0.imageId) }
            case .articles(let a): a.forEach { add($0.coverId) }
            case .partners(let a): a.forEach { add($0.logoId) }
            case .collectionItems(let a): a.forEach { add($0.presentation.imageId) }
            case .activities(let a): a.items.forEach { add($0.imageId) }
            case .faqs: break
            }
        }
        return ids
    }

    static func entities(_ store: Store, _ locale: String, links: [LinkTarget]) -> [String: EntityRef] {
        var wanted: [LinkTargetEntity: Set<String>] = [:]
        for l in links where l.kind == .entity {
            if let e = l.entity, let id = l.id { wanted[e, default: []].insert(id) }
        }
        var out: [String: EntityRef] = [:]
        for (entity, ids) in wanted {
            let ids = ids.sorted()
            switch entity {
            case .participant:
                for p in itemsAnywhere(store, locale, "participants", ids, id: \.id) as [ParticipantUpsert] { out[p.id] = EntityRef(entity: entity, id: p.id, title: p.name) }
            case .place:
                for p in itemsAnywhere(store, locale, "places", ids, id: \.id) as [PlaceUpsert] { out[p.id] = EntityRef(entity: entity, id: p.id, title: p.name) }
            case .article:
                for a in itemsAnywhere(store, locale, "articles", ids, id: \.id) as [ArticleUpsert] { out[a.id] = EntityRef(entity: entity, id: a.id, title: a.title) }
            case .session:
                for s in itemsAnywhere(store, locale, "sessions", ids, id: \.id) as [SessionUpsert] { out[s.id] = EntityRef(entity: entity, id: s.id, title: s.title) }
            case .activity:
                for a in itemsAnywhere(store, locale, "activities", ids, id: \.id) as [ActivityUpsert] { out[a.id] = EntityRef(entity: entity, id: a.id, title: a.title) }
            case .unknown:
                break
            }
        }
        return out
    }
}

/// A custom item as its feed serves it: its ids and its JSON, which the core's presentation reads
/// as is, so every value keeps its JSON type.
struct RawItem: Sendable, Equatable {
    var id: String
    var collectionId: String
    var json: String

    /// The items of a JSON array (a store's answer); one without its ids is left out.
    static func parse(_ array: String) -> [RawItem] {
        guard let all = try? JSONSerialization.jsonObject(with: Data(array.utf8)) as? [[String: Any]] else { return [] }
        return all.compactMap { o in
            guard let id = o["id"] as? String, let collectionId = o["collectionId"] as? String,
                  let data = try? JSONSerialization.data(withJSONObject: o) else { return nil }
            return RawItem(id: id, collectionId: collectionId, json: String(decoding: data, as: UTF8.self))
        }
    }
}

/// Decodes a value, or nil when it doesn't decode, so one bad item never hides the others.
struct Lenient<T: Decodable & Sendable>: Decodable, Sendable {
    let value: T?
    init(from decoder: any Decoder) {
        value = try? T(from: decoder)
    }
}

extension Array where Element == Block {
    /// The forms the blocks name: a `form@1` block's, and every `form` link's.
    var formIds: Set<String> {
        var out = Set<String>()
        for block in self {
            if case .form(let b) = block { out.insert(b.props.formId) }
            for link in block.links where link.kind == .form {
                if let id = link.formId { out.insert(id) }
            }
        }
        return out
    }
}

extension Block {
    var moments: [Moment]? {
        switch self {
        case .activities(let b): b.moments
        case .button(let b): b.moments
        case .cards(let b): b.moments
        case .collection(let b): b.moments
        case .countdown(let b): b.moments
        case .embed(let b): b.moments
        case .faq(let b): b.moments
        case .form(let b): b.moments
        case .hero(let b): b.moments
        case .image(let b): b.moments
        case .lineup(let b): b.moments
        case .linkList(let b): b.moments
        case .map(let b): b.moments
        case .news(let b): b.moments
        case .places(let b): b.moments
        case .promo(let b): b.moments
        case .richText(let b): b.moments
        case .schedule(let b): b.moments
        case .section(let b): b.moments
        case .sponsors(let b): b.moments
        case .tickets(let b): b.moments
        case .video(let b): b.moments
        }
    }

    /// Every link a block holds, for resolving the items `entity` links name.
    var links: [LinkTarget] {
        switch self {
        case .button(let b): [b.props.link]
        case .hero(let b): [b.props.link].compactMap { $0 }
        case .cards(let b): b.props.items.compactMap(\.link)
        case .linkList(let b): b.props.items.map(\.link)
        case .tickets(let b): ([b.props.link] + b.props.items.map(\.link)).compactMap { $0 }
        default: []
        }
    }
}

extension CollectionFieldValue {
    /// The scalars of the value, one or the list's; none for credits.
    var scalars: [CollectionScalarValue] {
        switch self {
        case .single(let v): [v]
        case .multiple(let items): items
        case .credits: []
        }
    }

    /// The `ref` scalars of the value.
    var refs: [(target: String, id: String)] {
        scalars.compactMap { if case .ref(let target, let id) = $0 { (target, id) } else { nil } }
    }
}
