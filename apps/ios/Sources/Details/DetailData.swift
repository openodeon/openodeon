import Foundation
import OpenodeonCore
import SwiftUI

/// What each detail screen reads from the store, off the main actor.
///
/// An item is found in the snapshot's edition, else in the other editions the snapshot lists, the
/// latest first (`Store.findItem`). `edition` names the listed edition it was found in: its screen
/// is drawn in that edition (`EditionScoped`), and what it reads beside the item (a session's
/// activities and participants, a participant's sessions) is that edition's.
enum DetailData {
    struct Session: Sendable {
        var session: SessionUpsert
        /// What is on, in order: those the app has of its activities.
        var activities: [ActivityUpsert]
        /// The types of its activities, by id.
        var types: [String: ActivityTypeUpsert]
        var headliners: [ParticipantUpsert]
        var support: [ParticipantUpsert]
        /// Its first activity's participants by role (`credits`): who is on a session that names
        /// nobody itself.
        var credited: [Credited] = []
        /// The other sessions of its first activity in the edition, by start.
        var otherTimes: [SessionUpsert]
        var media: [String: MediaUpsert]
        var edition: String?

        var activity: ActivityUpsert? { activities.first }
        var type: ActivityTypeUpsert? { activity?.activityTypeId.flatMap { types[$0] } }
        /// Its own minimum age, else the highest of its activities'.
        var minimumAge: Int? { Activities.minimumAge(session, activities: activities) }
    }

    /// A participant of an activity, with the label of their role in its type.
    struct Credited: Sendable, Identifiable {
        var participant: ParticipantUpsert
        var role: String?
        var id: String { "\(participant.id)/\(role ?? "")" }
    }

    /// A session of an activity, with the titles of the other activities it is presented with.
    struct ActivitySession: Sendable, Identifiable {
        var session: SessionUpsert
        var presentedWith: [String]
        var id: String { session.id }
    }

    /// An activity's sessions in another edition the snapshot lists.
    struct EditionActivitySessions: Sendable, Identifiable {
        var id: String
        var sessions: [ActivitySession]
    }

    struct Activity: Sendable {
        var activity: ActivityUpsert
        var type: ActivityTypeUpsert?
        /// Its type's fields, presented (`presentActivityFields`), its refs named.
        var fields: CollectionCard
        /// Its participants in its type's order of roles, then those without a role, each in the
        /// activity's order.
        var participants: [Credited]
        var sessions: [ActivitySession]
        var media: [String: MediaUpsert]
        var edition: String?
        /// Its sessions in each other listed edition that has some, the latest first.
        var elsewhere: [EditionActivitySessions] = []
    }

    /// An activity a participant takes part in, with the labels of their roles in it.
    struct ParticipantActivity: Sendable, Identifiable {
        var activity: ActivityUpsert
        var type: ActivityTypeUpsert?
        var roles: [String]
        var id: String { activity.id }
    }

    /// The sessions an item has in another edition the snapshot lists.
    struct EditionSessions: Sendable, Identifiable {
        var id: String
        var sessions: [SessionUpsert]
    }

    struct Participant: Sendable {
        var participant: ParticipantUpsert
        /// The activities they take part in, in the edition's order.
        var activities: [ParticipantActivity] = []
        var sessions: [SessionUpsert]
        var media: [String: MediaUpsert]
        var edition: String?
        /// Their sessions in each other listed edition that has some, the latest first.
        var elsewhere: [EditionSessions] = []
    }

    struct Place: Sendable {
        var place: PlaceUpsert
        var sessions: [SessionUpsert]
        var media: [String: MediaUpsert]
        var edition: String?
        /// Its sessions in each other listed edition that has some, the latest first.
        var elsewhere: [EditionSessions] = []
    }

    struct Article: Sendable {
        var article: ArticleUpsert
        var media: [String: MediaUpsert]
    }

    struct Partner: Sendable {
        var partner: PartnerUpsert
        var media: [String: MediaUpsert]
    }

    /// The sessions `filter` keeps in each listed edition but `edition`, for those that have some.
    private static func elsewhere(_ filter: DataQueryFilter, but edition: String?, store: Store, locale: String, ctx: String) -> [EditionSessions] {
        elsewhere(but: edition, store: store, locale: locale) { other in
            Resolver.query(store, locale, DataQuery(edition: other, source: .sessions, filter: filter, sort: .start), ctx, expecting: .sessions)
        }
    }

    /// `sessions` of each listed edition but `edition`, for those that have some.
    private static func elsewhere(but edition: String?, store: Store, locale: String, sessions: (String) -> [SessionUpsert]) -> [EditionSessions] {
        ((try? store.editions(locale: locale)) ?? []).filter { $0.id != edition }.compactMap { other in
            let found = sessions(other.id)
            return found.isEmpty ? nil : EditionSessions(id: other.id, sessions: found)
        }
    }

    /// A participant's sessions in `edition`, by start: those that name them and those of the
    /// activities they take part in (`SessionUpsert.participantIds(through:)`).
    private static func sessions(of id: String, in edition: String?, activities: [ActivityUpsert], store: Store, locale: String, ctx: String) -> [SessionUpsert] {
        // Without such an activity, the core finds those that name them without decoding the others.
        let named = activities.contains { $0.participants?.contains { $0.participantId == id } ?? false }
            ? nil : DataQueryFilter(participantId: id)
        let all: [SessionUpsert] = Resolver.query(store, locale, DataQuery(edition: edition, source: .sessions, filter: named, sort: .start), ctx, expecting: .sessions)
        if named != nil { return all }
        let through = Activities.participants(activities)
        return all.filter { $0.participantIds(through: through).contains(id) }
    }

    /// An item of a custom collection, presented with its collection's definition, its
    /// refs named, and the pictures it shows (its own and those its media refs point to).
    struct CollectionItem: Sendable {
        var card: CollectionCard
        var media: [String: MediaUpsert]

        /// The ids of its media refs, in field order.
        var pictures: [String] {
            card.presentation.fields.flatMap { $0.value.refs.filter { $0.target == "media" }.map(\.id) }
        }
    }

    static func session(_ id: String, store: Store, locale: String, ctx: String) -> Session? {
        guard let (s, edition) = Resolver.located(store, locale, "sessions", id) as (item: SessionUpsert, edition: String?)? else { return nil }
        let activities: [ActivityUpsert] = Resolver.items(store, locale, editionFeed(feed: "activities", edition: edition), s.activityList)
        let credits = activities.first.map { $0.participants ?? [] } ?? []
        let people: [ParticipantUpsert] = Resolver.items(store, locale, editionFeed(feed: "participants", edition: edition),
                                                         (s.participantList + credits.map(\.participantId)).uniqued())
        let byId = Dictionary(people.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let types = types(store, locale, of: activities)
        var others: [SessionUpsert] = []
        if let first = s.activityList.first, activities.first?.id == first {
            others = (Resolver.query(store, locale, DataQuery(edition: edition, source: .sessions, filter: DataQueryFilter(activityId: first), sort: .start), ctx, expecting: .sessions) as [SessionUpsert])
                .filter { $0.id != s.id }
        }
        let media = Resolver.media(store, locale, ids: Set(([s.imageId] + activities.map(\.imageId) + people.map(\.imageId)).compactMap { $0 }))
        let credited = activities.first.map { self.credits($0, type: $0.activityTypeId.flatMap { types[$0] }, people: byId) } ?? []
        return Session(session: s, activities: activities, types: types,
                       headliners: s.headlinerIds.compactMap { byId[$0] }, support: s.supportIds.compactMap { byId[$0] },
                       credited: credited, otherTimes: others, media: media, edition: edition)
    }

    /// The types of `activities`, by id. The same in every edition.
    static func types(_ store: Store, _ locale: String, of activities: [ActivityUpsert]) -> [String: ActivityTypeUpsert] {
        let ids = Set(activities.compactMap(\.activityTypeId)).sorted()
        let found: [ActivityTypeUpsert] = Resolver.items(store, locale, "activity-types", ids)
        return Dictionary(found.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }

    static func activity(_ id: String, store: Store, locale: String, ctx: String) -> Activity? {
        guard let (a, edition) = Resolver.located(store, locale, "activities", id) as (item: ActivityUpsert, edition: String?)? else { return nil }
        let type = types(store, locale, of: [a]).values.first
        let ids = (a.participants ?? []).map(\.participantId).uniqued()
        let people: [ParticipantUpsert] = Resolver.items(store, locale, editionFeed(feed: "participants", edition: edition), ids)
        let participants = credits(a, type: type, people: Dictionary(people.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }))

        let filter = DataQueryFilter(activityId: id)
        let sessions = activitySessions(store, locale, ctx, edition: edition, filter: filter, activityId: id)
        let elsewhere = ((try? store.editions(locale: locale)) ?? []).filter { $0.id != edition }.compactMap { other -> EditionActivitySessions? in
            let found = activitySessions(store, locale, ctx, edition: other.id, filter: filter, activityId: id)
            return found.isEmpty ? nil : EditionActivitySessions(id: other.id, sessions: found)
        }

        var card = CollectionCard(id: a.id, presentation: CollectionItemPresentation(title: "", subtitle: nil, imageId: nil, text: nil, link: nil, fields: Activities.fields(a, type: type)))
        let refs = card.presentation.fields.flatMap(\.value.refs)
        let names = Resolver.refNames(store, locale, refs: refs)
        for (target, ref) in refs { card.refNames["\(target)/\(ref)"] = names["\(target)/\(ref)"] }
        let pictures = refs.filter { $0.target == "media" }.map(\.id)
        let media = Resolver.media(store, locale, ids: Set(([a.imageId] + people.map(\.imageId)).compactMap { $0 } + pictures))
        return Activity(activity: a, type: type, fields: card, participants: participants, sessions: sessions,
                        media: media, edition: edition, elsewhere: elsewhere)
    }

    /// An activity's participants by role: the type's roles in order, then those without one (or
    /// with a role the type no longer has), each in the activity's order; those not in `people`
    /// left out.
    static func credits(_ a: ActivityUpsert, type: ActivityTypeUpsert?, people: [String: ParticipantUpsert]) -> [Credited] {
        let roleOrder = (type?.roles ?? []).map(\.key)
        let ordered = (a.participants ?? []).enumerated().sorted { x, y in
            let rx = x.element.role.flatMap { roleOrder.firstIndex(of: $0) } ?? roleOrder.count
            let ry = y.element.role.flatMap { roleOrder.firstIndex(of: $0) } ?? roleOrder.count
            return (rx, x.offset) < (ry, y.offset)
        }.map(\.element)
        return ordered.compactMap { c in people[c.participantId].map { Credited(participant: $0, role: Activities.roleLabel(c.role, type: type)) } }
    }

    /// The sessions of an activity in an edition, by start, each with the titles of the other
    /// activities it names.
    private static func activitySessions(_ store: Store, _ locale: String, _ ctx: String, edition: String?, filter: DataQueryFilter, activityId: String) -> [ActivitySession] {
        let sessions: [SessionUpsert] = Resolver.query(store, locale, DataQuery(edition: edition, source: .sessions, filter: filter, sort: .start), ctx, expecting: .sessions)
        let otherIds = Array(Set(sessions.flatMap(\.activityList)).subtracting([activityId])).sorted()
        let others: [ActivityUpsert] = Resolver.items(store, locale, editionFeed(feed: "activities", edition: edition), otherIds)
        let titles = Dictionary(others.map { ($0.id, $0.title) }, uniquingKeysWith: { a, _ in a })
        return sessions.map { s in ActivitySession(session: s, presentedWith: s.activityList.filter { $0 != activityId }.compactMap { titles[$0] }) }
    }

    static func participant(_ id: String, store: Store, locale: String, ctx: String) -> Participant? {
        guard let (p, edition) = Resolver.located(store, locale, "participants", id) as (item: ParticipantUpsert, edition: String?)? else { return nil }
        // The activities that list them: the activities source has no participant filter.
        let all: [ActivityUpsert] = Resolver.query(store, locale, DataQuery(edition: edition, source: .activities, sort: .position), ctx, expecting: .activities)
        let sessions = Self.sessions(of: id, in: edition, activities: all, store: store, locale: locale, ctx: ctx)
        let theirs = all.filter { $0.participants?.contains { $0.participantId == id } ?? false }
        let types = types(store, locale, of: theirs)
        let activities = theirs.map { a in
            let type = a.activityTypeId.flatMap { types[$0] }
            let roles = (a.participants ?? []).filter { $0.participantId == id }.compactMap { Activities.roleLabel($0.role, type: type) }
            return ParticipantActivity(activity: a, type: type, roles: roles)
        }
        let media = Resolver.media(store, locale, ids: Set(([p.imageId] + theirs.map(\.imageId)).compactMap { $0 }))
        let elsewhere = Self.elsewhere(but: edition, store: store, locale: locale) { other in
            let activities: [ActivityUpsert] = Resolver.query(store, locale, DataQuery(edition: other, source: .activities), ctx, expecting: .activities)
            return Self.sessions(of: id, in: other, activities: activities, store: store, locale: locale, ctx: ctx)
        }
        return Participant(participant: p, activities: activities, sessions: sessions, media: media, edition: edition, elsewhere: elsewhere)
    }

    static func place(_ id: String, store: Store, locale: String, ctx: String) -> Place? {
        guard let (p, edition) = Resolver.located(store, locale, "places", id) as (item: PlaceUpsert, edition: String?)? else { return nil }
        let filter = DataQueryFilter(placeId: id)
        let sessions: [SessionUpsert] = Resolver.query(store, locale, DataQuery(edition: edition, source: .sessions, filter: filter, sort: .start), ctx, expecting: .sessions)
        let media = Resolver.media(store, locale, ids: Set([p.imageId, p.floorPlanId].compactMap { $0 }))
        return Place(place: p, sessions: sessions, media: media, edition: edition,
                     elsewhere: elsewhere(filter, but: edition, store: store, locale: locale, ctx: ctx))
    }

    static func article(_ id: String, store: Store, locale: String) -> Article? {
        guard let (a, _) = Resolver.located(store, locale, "articles", id) as (item: ArticleUpsert, edition: String?)? else { return nil }
        var ids = Set([a.coverId].compactMap { $0 })
        ids.formUnion(mediaRefs(in: a.body ?? ""))
        return Article(article: a, media: Resolver.media(store, locale, ids: ids))
    }

    static func partner(_ id: String, store: Store, locale: String) -> Partner? {
        guard let (p, _) = Resolver.located(store, locale, "partners", id) as (item: PartnerUpsert, edition: String?)? else { return nil }
        return Partner(partner: p, media: Resolver.media(store, locale, ids: Set([p.logoId].compactMap { $0 })))
    }

    /// Nil when the item is not in `collection:<key>`, or the app does not have its collection's
    /// definition.
    static func collectionItem(key: String, id: String, store: Store, locale: String) -> CollectionItem? {
        guard let raw = Resolver.customItems(store, locale, "collection:\(key)", [id]).first,
              let definition = Resolver.collectionDefinitions(store, locale, ids: [raw.collectionId])[raw.collectionId],
              let card = Resolver.present([raw], definitions: [raw.collectionId: definition], store: store, locale: locale).first
        else { return nil }
        var item = CollectionItem(card: card, media: [:])
        item.media = Resolver.media(store, locale, ids: Set([card.presentation.imageId].compactMap { $0 } + item.pictures))
        return item
    }

    /// `media:<id>` references in markdown.
    static func mediaRefs(in markdown: String) -> Set<String> {
        let pattern = #"media:([0-9a-fA-F-]{36})"#
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = markdown as NSString
        return Set(re.matches(in: markdown, range: NSRange(location: 0, length: ns.length)).map { ns.substring(with: $0.range(at: 1)).lowercased() })
    }
}

extension DetailData.Session {
    /// The screen's promo slot; none for an item found in another edition, whose screen is that
    /// edition's while promos are the snapshot's edition's.
    var promo: PromoRequest? { edition == nil ? .detail(slot: .session, targetId: session.id) : nil }
}

extension DetailData.Activity {
    /// The screen's promo slot; none for an item found in another edition, whose screen is that
    /// edition's while promos are the snapshot's edition's.
    var promo: PromoRequest? { edition == nil ? .detail(slot: .activity, targetId: activity.id) : nil }
}

extension DetailData.Participant {
    /// The screen's promo slot; none for an item found in another edition, whose screen is that
    /// edition's while promos are the snapshot's edition's.
    var promo: PromoRequest? { edition == nil ? .detail(slot: .participant, targetId: participant.id) : nil }
}

extension DetailData.Place {
    /// The screen's promo slot; none for an item found in another edition, whose screen is that
    /// edition's while promos are the snapshot's edition's.
    var promo: PromoRequest? { edition == nil ? .detail(slot: .place, targetId: place.id) : nil }
}

extension EnvironmentValues {
    /// Raised whenever the resolved content changes: detail screens read again.
    @Entry var contentRevision = 0
}

extension EnvironmentValues {
    /// Whether a detail screen's bar shows its background; the screen's column writes it.
    @Entry var detailBarShown: Binding<Bool>? = nil
}

private extension View {
    /// The navigation bar's background, and on iOS 26+ the fade of what scrolls near the bar,
    /// only once `shown`: until then the column shows through the bar as it is.
    @ViewBuilder
    func barBackground(shown: Bool) -> some View {
        if #available(iOS 26, *) {
            toolbarBackground(shown ? .automatic : .hidden, for: .navigationBar)
                .scrollEdgeEffectHidden(!shown, for: .top)
        } else {
            toolbarBackground(shown ? .automatic : .hidden, for: .navigationBar)
        }
    }
}

extension DetailData {
    /// What the screen of `route` reads from the store; nil for a route that is no item's screen.
    static func load(_ route: Route) -> (@Sendable (Store, String, String) -> (any Sendable)?)? {
        switch route {
        case .session(let id): { session(id, store: $0, locale: $1, ctx: $2) }
        case .activity(let id): { activity(id, store: $0, locale: $1, ctx: $2) }
        case .participant(let id): { participant(id, store: $0, locale: $1, ctx: $2) }
        case .place(let id): { place(id, store: $0, locale: $1, ctx: $2) }
        case .article(let id): { store, locale, _ in article(id, store: store, locale: locale) }
        case .partner(let id): { store, locale, _ in partner(id, store: store, locale: locale) }
        case .collectionItem(let key, let id): { store, locale, _ in collectionItem(key: key, id: id, store: store, locale: locale) }
        case .screen, .form, .map, .search, .settings, .favorites, .tickets, .ticket: nil
        }
    }

    /// The read of `route`'s screen with `reader`, off the main actor; nil when nothing is there.
    static func read(_ route: Route, reader: ContentReader) async -> (any Sendable)? {
        guard let load = load(route) else { return nil }
        let ctx = QueryContext(event: reader.event, now: reader.now).json
        return await reader.read { store, locale in load(store, locale, ctx) } ?? nil
    }
}

/// The read of an item's screen begun when its row is tapped, before the screen is pushed: the
/// screen then draws whole on its first frame, in place of a spinner that the content replaces
/// while the screen slides in. One read is held, the last begun; a screen takes it when it is of
/// its route and of the content it shows.
@MainActor
final class DetailPrefetch {
    private var held: (route: Route, revision: Int, task: Task<(any Sendable)?, Never>, value: (any Sendable)??)?

    /// How long a tap waits for the read before the screen is pushed without it.
    static let patience: Duration = .milliseconds(120)

    /// Begins the read of `route` and returns once it ended or `patience` ran out.
    func begin(_ route: Route, reader: ContentReader, revision: Int) async {
        let task = Task { await DetailData.read(route, reader: reader) }
        held = (route, revision, task, nil)
        let finished = Task { [weak self] in
            let value = await task.value
            if let self, self.held?.task == task { self.held?.value = .some(value) }
        }
        let timeout = Task { try? await Task.sleep(for: Self.patience) }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await finished.value }
            group.addTask { await timeout.value }
            await group.next()
            group.cancelAll()
        }
        timeout.cancel()
    }

    /// What the read of `route` at `revision` gave, when it ended: `.some(nil)` for an item that is not there.
    func value(_ route: Route, revision: Int) -> (any Sendable)?? {
        guard let held, held.route == route, held.revision == revision else { return nil }
        return held.value
    }

    /// The read of `route` at `revision`, ended or not.
    func read(_ route: Route, revision: Int) -> Task<(any Sendable)?, Never>? {
        guard let held, held.route == route, held.revision == revision else { return nil }
        return held.task
    }
}

extension EnvironmentValues {
    @Entry var detailPrefetch: DetailPrefetch? = nil
}

/// Loads a detail screen's data when it appears and whenever the content changes. Coming back
/// to the screen (what it pushed was closed) reads nothing while the content is the one it read.
/// A read begun at the tap that opened the screen (`DetailPrefetch`) is the one it shows.
struct DetailLoader<T: Sendable, Body: View>: View {
    let route: Route
    @ViewBuilder let content: (T) -> Body
    @Environment(\.reader) private var reader
    @Environment(\.contentRevision) private var revision
    @Environment(\.detailPrefetch) private var prefetch
    @Environment(\.strings) private var t
    @State private var state: LoadState = .loading
    @State private var barShown = false
    /// The content revision `state` was read at.
    @State private var readAt: Int?

    enum LoadState { case loading, loaded(T), missing }

    /// What shows: the state, and before the first read ended, what the tap's read already gave.
    private var shown: LoadState {
        guard case .loading = state, let ready = prefetch?.value(route, revision: revision) else { return state }
        return (ready as? T).map { .loaded($0) } ?? .missing
    }

    var body: some View {
        Group {
            switch shown {
            case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .loaded(let value): content(value)
            case .missing: EmptyStateView(systemImage: "questionmark.square.dashed", title: t("app.not.found"))
            }
        }
        .environment(\.detailBarShown, $barShown)
        // Set here, around every state: the bar takes a background preference only from a view
        // that is there when the screen is pushed, not from the content read after.
        .barBackground(shown: barShown)
        .task(id: revision) {
            guard let reader else { state = .missing; return }
            guard readAt != revision else { return }
            let value: (any Sendable)?
            if let begun = prefetch?.read(route, revision: revision) {
                value = await begun.value
            } else {
                value = await DetailData.read(route, reader: reader)
            }
            guard !Task.isCancelled else { return }
            state = (value as? T).map { .loaded($0) } ?? .missing
            readAt = revision
        }
    }
}
