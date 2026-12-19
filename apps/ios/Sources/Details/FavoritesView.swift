import OpenodeonCore
import SwiftUI

/// What the person saved: their schedule (favorite sessions, by day), the activities they saved
/// and the people they follow.
///
/// Its promo slot (`favorites`) is a list whose groups are the days of the saved sessions, then
/// the activities, then the people, then the places, as shown; a promo goes above a group's heading, the first group's
/// above the screen's first heading. With nothing saved the message is the list's one row, with
/// the promo above it.
struct FavoritesView: View {
    @Environment(\.favorites) private var favorites
    @Environment(\.reader) private var reader
    @Environment(\.event) private var event
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @State private var sessions: [SessionUpsert] = []
    @State private var activities: [ActivityUpsert] = []
    @State private var people: [ParticipantUpsert] = []
    /// Places hearted on the map.
    @State private var places: [PlaceUpsert] = []
    @State private var loaded = false
    @State private var promos = PromoBoard()

    /// The key of the screen's one promo slot on its board.
    static let promoKey = "favorites"

    /// The `favorites` slot's request: each day's saved sessions, then the activities, then the
    /// people, then the places, leaving out what does not show; the message as one row with
    /// nothing saved.
    static func promoRequest(days: [Int], activities: Int = 0, people: Int, places: Int) -> PromoRequest {
        let groups = (days + [activities, people, places]).filter { $0 > 0 }
        if groups.isEmpty { return .rows(slot: .favorites, rows: 1) }
        return .groups(slot: .favorites, groupRows: groups.map { UInt32($0) })
    }

    var body: some View {
        let days = sessions.isEmpty ? [] : ScheduleData.groups(sessions, by: .day, event: event, content: .empty, locale: t.locale, other: "")
        let promo = promos.cardsByUnit(Self.promoKey)
        // The group index of the activities, the people and the places, after the days.
        let activitiesGroup = days.count
        let peopleGroup = activitiesGroup + (activities.isEmpty ? 0 : 1)
        let placesGroup = peopleGroup + (people.isEmpty ? 0 : 1)
        ScrollView {
            VStack(alignment: .leading, spacing: theme.spacing(22)) {
                if loaded && sessions.isEmpty && activities.isEmpty && people.isEmpty && places.isEmpty {
                    VStack(spacing: 0) {
                        promoView(promo[0])
                        EmptyStateView(systemImage: "heart", title: t("app.favorites.empty"), message: t("app.favorites.empty.hint"))
                            .padding(.top, 40)
                    }
                }
                // A saved session without its reminder: said where it is missed.
                if !sessions.isEmpty { NotificationsOffRow(message: t("app.push.off.favorites")) }
                if !sessions.isEmpty {
                    promoView(promo[0])
                    VStack(alignment: .leading, spacing: 8) {
                        Text(t("app.search.kind.sessions")).font(theme.font(.title3, .bold)).padding(.horizontal, theme.margin).accessibilityAddTraits(.isHeader)
                        ForEach(Array(days.enumerated()), id: \.element.id) { i, g in
                            if i > 0, let card = promo[i] {
                                PromoView(card: card, slot: .favorites, inset: theme.margin).padding(.vertical, 8)
                            }
                            if !g.label.isEmpty { GroupHeading(text: g.label).padding(.horizontal, theme.margin + 4).padding(.top, 6) }
                            VStack(spacing: 0) {
                                ForEach(Array(g.sessions.enumerated()), id: \.element.id) { i, s in
                                    SessionRow(session: s)
                                    if i < g.sessions.count - 1 { RowDivider() }
                                }
                            }
                            .odeonCard()
                            .padding(.horizontal, theme.margin)
                        }
                    }
                }
                if !activities.isEmpty {
                    promoView(promo[activitiesGroup])
                    VStack(alignment: .leading, spacing: 8) {
                        Text(event.activityNamePlural ?? t("app.activity.plural")).font(theme.font(.title3, .bold)).padding(.horizontal, theme.margin).accessibilityAddTraits(.isHeader)
                        VStack(spacing: 0) {
                            ForEach(Array(activities.enumerated()), id: \.element.id) { i, a in
                                ActivityRow(activity: a)
                                if i < activities.count - 1 { RowDivider(leading: 76) }
                            }
                        }
                        .odeonCard()
                        .padding(.horizontal, theme.margin)
                    }
                }
                if !people.isEmpty {
                    promoView(promo[peopleGroup])
                    VStack(alignment: .leading, spacing: 8) {
                        Text(t("app.favorites.people")).font(theme.font(.title3, .bold)).padding(.horizontal, theme.margin).accessibilityAddTraits(.isHeader)
                        VStack(spacing: 0) {
                            ForEach(Array(people.enumerated()), id: \.element.id) { i, p in
                                ParticipantRow(participant: p)
                                if i < people.count - 1 { RowDivider(leading: 76) }
                            }
                        }
                        .odeonCard()
                        .padding(.horizontal, theme.margin)
                    }
                }
                if !places.isEmpty {
                    promoView(promo[placesGroup])
                    VStack(alignment: .leading, spacing: 8) {
                        Text(t("app.search.kind.places")).font(theme.font(.title3, .bold)).padding(.horizontal, theme.margin).accessibilityAddTraits(.isHeader)
                        VStack(spacing: 0) {
                            ForEach(Array(places.enumerated()), id: \.element.id) { i, p in
                                PlaceRow(place: p)
                                if i < places.count - 1 { RowDivider(leading: 76) }
                            }
                        }
                        .odeonCard()
                        .padding(.horizontal, theme.margin)
                    }
                }
            }
            .padding(.vertical, 12)
            .readableWidth()
        }
        .scrollIndicators(.hidden)
        .background(theme.colors.background.ignoresSafeArea())
        .navigationTitle(t("app.favorites.title"))
        .task(id: favorites?.ids ?? []) { await load() }
        .onChange(of: loaded ? Self.promoRequest(days: days.map(\.sessions.count), activities: activities.count, people: people.count, places: places.count) : nil, initial: true) { _, request in
            if let request { promos.list(Self.promoKey, request) }
        }
        .impressionScope()
        .promoScreen(promos, order: [Self.promoKey], fixed: [Self.promoKey: .rows(slot: .favorites, rows: 1)])
    }

    @ViewBuilder private func promoView(_ card: PromoCard?) -> some View {
        if let card { PromoView(card: card, slot: .favorites, inset: theme.margin) }
    }

    private func load() async {
        guard let reader, let ids = favorites?.ids, !ids.isEmpty else {
            sessions = []; activities = []; people = []; places = []; loaded = true
            return
        }
        let placeIds = FavoriteKey.ids(ids, kind: "place")
        places = (await reader.read { store, locale -> [PlaceUpsert] in
            (Resolver.items(store, locale, "places", placeIds) as [PlaceUpsert]).sorted { $0.position < $1.position }
        }) ?? []
        let sessionIds = FavoriteKey.ids(ids, kind: "session"), participantIds = FavoriteKey.ids(ids, kind: "participant")
        let activityIds = FavoriteKey.ids(ids, kind: "activity")
        let found = await reader.read { store, locale -> ([SessionUpsert], [ActivityUpsert], [ParticipantUpsert]) in
            let s: [SessionUpsert] = Resolver.items(store, locale, "sessions", sessionIds)
            let a: [ActivityUpsert] = Resolver.items(store, locale, "activities", activityIds)
            let p: [ParticipantUpsert] = Resolver.items(store, locale, "participants", participantIds)
            return (s.sorted { ($0.startsAt ?? $0.day ?? "~") < ($1.startsAt ?? $1.day ?? "~") },
                    a.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending },
                    p.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending })
        }
        sessions = found?.0 ?? []
        activities = found?.1 ?? []
        people = found?.2 ?? []
        loaded = true
    }
}
