import OpenodeonCore
import SwiftUI

/// Search over the store's full-text index, as the person types: every word must match,
/// the last as a prefix, without case or accents. The field is focused when the screen opens.
/// Results are grouped by kind, in the rows the rest of the app shows them in, then by custom
/// collection, each under its name.
///
/// Its promo slot (`search`) is a list: the message shown before anything is typed or when nothing
/// is found is its one row, with the promo above it; results are its groups, a promo above a
/// group's heading. The seed stays while the screen does, so the promo above the message is the
/// one above the first results.
struct SearchView: View {
    @Environment(\.reader) private var reader
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @State private var text = ""
    @State private var results = Results()
    @State private var searched = ""
    @State private var searching = false
    @State private var focusedOnce = false
    @State private var promos = PromoBoard()

    enum Hit: Identifiable, Sendable {
        case session(SessionUpsert)
        case activity(ActivityUpsert)
        case participant(ParticipantUpsert)
        case place(PlaceUpsert)
        case partner(PartnerUpsert)
        case article(ArticleUpsert)
        case faq(FaqUpsert)
        /// An item of a custom collection, presented with its collection's definition.
        case custom(CollectionCard)

        var id: String {
            switch self {
            case .session(let s): s.id
            case .activity(let a): a.id
            case .participant(let p): p.id
            case .place(let p): p.id
            case .partner(let p): p.id
            case .article(let a): a.id
            case .faq(let f): f.id
            case .custom(let c): c.id
            }
        }

        /// The media its row shows.
        var mediaId: String? {
            switch self {
            case .session(let s): s.imageId
            case .activity(let a): a.imageId
            case .participant(let p): p.imageId
            case .place(let p): p.imageId
            case .partner(let p): p.logoId
            case .article(let a): a.coverId
            case .faq: nil
            case .custom(let c): c.presentation.imageId
            }
        }
    }

    /// The hits of one kind (`participants`) or of one custom collection (`collection:<key>`).
    struct ResultGroup: Identifiable, Sendable {
        var id: String
        var hits: [Hit]
        /// A custom collection's name, its section's title.
        var title: String?
    }

    struct Results: Sendable {
        var groups: [ResultGroup] = []
        /// The pictures of the hits.
        var media: [String: MediaUpsert] = [:]
        /// The types of the activities among them, by id.
        var types: [String: ActivityTypeUpsert] = [:]
    }

    /// Kinds in the order results show; custom collections follow, by name.
    nonisolated static let order = ["participants", "activities", "sessions", "places", "partners", "articles", "faqs"]

    /// What the screen shows: a message, results, or neither while a search runs.
    enum Shown: Equatable {
        case start
        case noResults
        case results
        case searching
    }

    static func shown(text: String, searched: String, groups: Int) -> Shown {
        if text.trimmingCharacters(in: .whitespaces).isEmpty { return .start }
        if searched != text { return groups == 0 ? .searching : .results }
        return groups == 0 ? .noResults : .results
    }

    /// The `search` slot's request for what shows: the message as one row, results as their
    /// groups' rows in order; nil while a search runs and nothing shows, which keeps the last.
    static func promoRequest(_ shown: Shown, groups: [ResultGroup]) -> PromoRequest? {
        switch shown {
        case .start, .noResults: .rows(slot: .search, rows: 1)
        case .results: .groups(slot: .search, groupRows: groups.map { UInt32($0.hits.count) })
        case .searching: nil
        }
    }

    var body: some View {
        let shown = Self.shown(text: text, searched: searched, groups: results.groups.count)
        let promo = promos.cardsByUnit(Self.promoKey)
        ScrollView {
            VStack(alignment: .leading, spacing: theme.spacing(22)) {
                switch shown {
                case .start:
                    VStack(spacing: 0) {
                        promoView(promo[0])
                        EmptyStateView(systemImage: "magnifyingglass", title: t("app.search.start"), message: t("app.search.start.hint"))
                            .padding(.top, 40)
                    }
                case .noResults:
                    VStack(spacing: 0) {
                        promoView(promo[0])
                        EmptyStateView(systemImage: "text.magnifyingglass", title: t("app.search.no.results"),
                                       message: t("app.search.no.results.hint", ("query", text)))
                            .padding(.top, 40)
                    }
                case .results, .searching:
                    ForEach(Array(results.groups.enumerated()), id: \.element.id) { i, group in
                        promoView(promo[i])
                        section(group)
                    }
                }
            }
            .padding(.vertical, 12)
            .readableWidth()
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .onChange(of: Self.promoRequest(shown, groups: results.groups), initial: true) { _, request in
            if let request { promos.list(Self.promoKey, request) }
        }
        .impressionScope()
        .promoScreen(promos, order: [Self.promoKey], fixed: [Self.promoKey: .rows(slot: .search, rows: 1)])
        .background(theme.colors.background.ignoresSafeArea())
        .environment(\.content, content.merging(media: results.media))
        .navigationTitle(t("app.search"))
        .searchable(text: $text, isPresented: $searching, placement: .navigationBarDrawer(displayMode: .always), prompt: t("app.search.placeholder"))
        .onAppear {
            // The keyboard comes up as the screen opens, not again on the way back from a result.
            guard !focusedOnce else { return }
            focusedOnce = true
            searching = true
        }
        .task(id: text) {
            let query = text.trimmingCharacters(in: .whitespaces)
            guard !query.isEmpty else { results = Results(); searched = ""; return }
            try? await Task.sleep(for: .milliseconds(120))
            guard !Task.isCancelled, let reader else { return }
            let found = await reader.read { store, locale in Self.search(query, store: store, locale: locale) } ?? Results()
            guard !Task.isCancelled else { return }
            results = found
            searched = text
        }
    }

    /// The key of the screen's one promo slot on its board.
    static let promoKey = "search"

    @ViewBuilder private func promoView(_ card: PromoCard?) -> some View {
        if let card { PromoView(card: card, slot: .search, inset: theme.margin) }
    }

    private func section(_ group: ResultGroup) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(group.title ?? label(group.id)).font(theme.font(.title3, .bold)).foregroundStyle(theme.colors.text)
                .padding(.horizontal, theme.margin)
                .accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(Array(group.hits.enumerated()), id: \.element.id) { i, hit in
                    row(hit)
                    if i < group.hits.count - 1 { RowDivider(leading: Self.dividerInset(group.id)) }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
    }

    /// Separators start past a row's thumbnail, as in the lineup and the favorites.
    private static func dividerInset(_ kind: String) -> CGFloat {
        switch kind {
        case "sessions", "faqs": 16
        default: 76
        }
    }

    @ViewBuilder private func row(_ hit: Hit) -> some View {
        switch hit {
        case .session(let s):
            SessionRow(session: s, showDay: true)
        case .activity(let a):
            ActivityRow(activity: a, subtitle: a.activityTypeId.flatMap { results.types[$0]?.name } ?? "")
        case .participant(let p):
            ParticipantRow(participant: p, subtitle: participantLine(p))
        case .place(let p):
            PlaceRow(place: p)
        case .article(let a):
            SearchThumbnailRow(title: a.title, subtitle: a.date.map { EventTime.date($0, timeZone: timeZone, locale: t.locale) },
                               route: .article(a.id), id: a.id) {
                MediaImage(mediaId: a.coverId, seed: a.id) {
                    Image(systemName: "newspaper").font(.headline).foregroundStyle(.white)
                }
            }
        case .partner(let p):
            SearchThumbnailRow(title: p.name, subtitle: nil, route: .partner(p.id), id: p.id) {
                MediaImage(mediaId: p.logoId, seed: p.id, fit: .fit) {
                    Text(initials(p.name)).font(theme.font(.headline, .bold)).foregroundStyle(theme.colors.text.opacity(0.8))
                }
                .padding(6)
                .background(theme.colors.subtleFill)
                .partnerImpression(p.id)
            }
        case .custom(let c):
            if let route = c.route {
                SearchThumbnailRow(title: c.title, subtitle: c.presentation.subtitle, route: route, id: c.id) {
                    MediaImage(mediaId: c.presentation.imageId, seed: c.id) {
                        Image(systemName: "square.grid.2x2").font(.headline).foregroundStyle(.white)
                    }
                }
            }
        case .faq(let f):
            VStack(alignment: .leading, spacing: 4) {
                Text(f.question).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                Text(MarkdownText.excerpt(f.answer, limit: 160)).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(3)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("search.hit.\(f.id)")
        }
    }

    /// An artist's next performance when the lineup knows it, else their tags (`Rock · Punk`).
    private func participantLine(_ p: ParticipantUpsert) -> String {
        if let next = content.nextPerformance(of: p.id, at: now) {
            return next.label(content: content, timeZone: timeZone, locale: t.locale)
        }
        let tags = Set(p.tagIds ?? [])
        return content.tagOrder.filter(tags.contains).compactMap { content.tags[$0]?.name }.joined(separator: " · ")
    }

    private func label(_ kind: String) -> String {
        switch kind {
        case "participants": t("app.search.kind.people")
        case "sessions": t("app.search.kind.sessions")
        case "activities": event.activityNamePlural ?? t("app.activity.plural")
        case "places": t("app.search.kind.places")
        case "partners": t("app.search.kind.sponsors")
        case "articles": t("app.search.kind.news")
        default: t("app.search.kind.faq")
        }
    }

    nonisolated static func search(_ text: String, store: Store, locale: String) -> Results {
        guard let hits = try? store.search(locale: locale, text: text, perCollection: 8) else { return Results() }
        var bySection: [String: [Hit]] = [:]
        var custom: [String: [RawItem]] = [:]
        let decoder = JSONDecoder()
        for h in hits {
            if h.collection.hasPrefix("collection:") {
                custom[h.collection, default: []] += RawItem.parse("[\(h.item)]")
                continue
            }
            let data = Data(h.item.utf8)
            let hit: Hit?
            switch h.collection {
            case "sessions": hit = (try? decoder.decode(SessionUpsert.self, from: data)).map { .session($0) }
            case "activities": hit = (try? decoder.decode(ActivityUpsert.self, from: data)).map { .activity($0) }
            case "participants": hit = (try? decoder.decode(ParticipantUpsert.self, from: data)).map { .participant($0) }
            case "places": hit = (try? decoder.decode(PlaceUpsert.self, from: data)).map { .place($0) }
            case "partners": hit = (try? decoder.decode(PartnerUpsert.self, from: data)).map { .partner($0) }
            case "articles": hit = (try? decoder.decode(ArticleUpsert.self, from: data)).map { .article($0) }
            case "faqs": hit = (try? decoder.decode(FaqUpsert.self, from: data)).map { .faq($0) }
            default: hit = nil
            }
            if let hit { bySection[h.collection, default: []].append(hit) }
        }
        let groups = order.compactMap { k in bySection[k].map { ResultGroup(id: k, hits: $0) } }
            + customGroups(custom, store: store, locale: locale)
        // Their pictures, in one read.
        let mediaIds = Set(groups.flatMap { $0.hits.compactMap(\.mediaId) })
        let activities = groups.flatMap(\.hits).compactMap { if case .activity(let a) = $0 { a } else { nil } }
        return Results(groups: groups, media: Resolver.media(store, locale, ids: mediaIds),
                       types: DetailData.types(store, locale, of: activities))
    }

    /// A group per custom collection the app has the definition of, titled with its name, by
    /// name then key; hits in the order the index ranked them.
    nonisolated static func customGroups(_ items: [String: [RawItem]], store: Store, locale: String) -> [ResultGroup] {
        let definitions = Resolver.collectionDefinitions(store, locale, ids: Set(items.values.flatMap { $0.map(\.collectionId) }))
        return items.compactMap { feed, raw -> ResultGroup? in
            let cards = Resolver.present(raw.filter { definitions[$0.collectionId] != nil }, definitions: definitions, store: store, locale: locale)
                .filter { $0.route != nil }
            guard let first = cards.first else { return nil }
            return ResultGroup(id: feed, hits: cards.map { .custom($0) }, title: first.collectionName)
        }
        .sorted { a, b in
            let order = (a.title ?? "").localizedStandardCompare(b.title ?? "")
            return order == .orderedSame ? a.id < b.id : order == .orderedAscending
        }
    }
}

/// A search result with a square thumbnail, a title and a line under it, like a place's row.
private struct SearchThumbnailRow<Thumbnail: View>: View {
    let title: String
    let subtitle: String?
    let route: Route
    let id: String
    @ViewBuilder var thumbnail: () -> Thumbnail
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button { actions.navigate(route) } label: {
            HStack(spacing: 14) {
                thumbnail()
                    .frame(width: 48, height: 48)
                    .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(1)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                RowChevron()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("search.hit.\(id)")
    }
}
