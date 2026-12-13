import OpenodeonCore
import SwiftUI

// MARK: activities@1

/// The edition's activities (films, shows, talks) in the order the query gives them, each opening
/// its screen.
///
/// A query that keeps its first few (`limit`, `PromoSlots.isPreview`) is a preview, as a home
/// shows one: no search and no chips; `grid` is a row of 4:3 cards that scrolls sideways and snaps
/// card by card, `list` the rows in one card. Otherwise the whole list: the search, then the
/// filters the block offers (type, each tag kind of `filterByTagKinds`, day, place; `FilterControls`),
/// then the activities under a heading per type when they hold several and the type filter does not
/// have exactly one pick; `grid` as two columns of cards, `list` as rows.
///
/// The heading row, with "See all" at its end, opens the block's `link` when it resolves. A card or row says
/// when the activity is on next (`when`) and how many times when more than once. The block is no
/// promo slot.
struct ActivitiesBlockView: View {
    let block: ActivitiesBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.event) private var event
    @Environment(\.actions) private var actions
    /// The picks and the search, kept by the screen.
    private var filterStore = BlockFilters()
    /// The block's width, which a preview's cards take a part of.
    @State private var width: CGFloat = 0

    var body: some View {
        let listing = content.activities(block.id)
        if !listing.items.isEmpty {
            let today = event.festivalDay(now)
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                headingRow
                if PromoSlots.isPreview(block.props.query) {
                    preview(listing, today: today)
                } else {
                    full(listing, today: today)
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        }
    }

    private var columns: Int { typeSize.isAccessibilitySize ? 1 : 2 }

    // MARK: Heading

    /// The heading, and "See all" (or the link's label) when the link resolves: the whole row is
    /// then one button that opens the link, the heading as much as "See all".
    @ViewBuilder private var headingRow: some View {
        let heading = block.props.heading.flatMap { $0.isEmpty ? nil : $0 }
        let link = ResolvedLink.resolve(block.props.link, content: content)
        if let link {
            Button { actions.perform(link) } label: {
                headingLine(heading, seeAll: block.props.link?.label.flatMap { $0.isEmpty ? nil : $0 } ?? t("app.activities.seeAll"))
                    .frame(minHeight: 44)
                    .contentShape(.rect)
            }
            .buttonStyle(PressableStyle())
            .accessibilityIdentifier("activities.seeAll")
        } else if heading != nil {
            headingLine(heading, seeAll: nil)
        }
    }

    private func headingLine(_ heading: String?, seeAll: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            if let heading {
                Text(heading).font(theme.font(.title2, .bold)).foregroundStyle(theme.colors.text)
                    .multilineTextAlignment(.leading)
                    .accessibilityAddTraits(.isHeader)
            }
            Spacer(minLength: 0)
            if let seeAll {
                HStack(spacing: 3) {
                    Text(seeAll)
                    Image(systemName: "chevron.forward").font(.footnote.weight(.bold)).accessibilityHidden(true)
                }
                .font(theme.font(.subheadline, .semibold))
                .foregroundStyle(theme.colors.primaryText)
                .lineLimit(1)
            }
        }
        .padding(.horizontal, inset)
    }

    // MARK: Preview

    @ViewBuilder private func preview(_ listing: ActivityListing, today: String) -> some View {
        if block.variant == "list" {
            rows(listing.items, listing: listing, today: today, grouped: false)
        } else {
            // A preview holds a few cards: no lazy stack, whose height a row of cards would not fit.
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(listing.items, id: \.id) { a in
                        // 264 points, at most 80% of a small screen.
                        card(a, listing: listing, today: today).frame(width: width > 0 ? min(264, width * 0.8) : 264)
                    }
                }
                .scrollTargetLayout()
            }
            .contentMargins(.horizontal, inset, for: .scrollContent)
            .scrollTargetBehavior(.viewAligned)
            .flatScrollEdge()
        }
    }

    // MARK: Full list

    @ViewBuilder private func full(_ listing: ActivityListing, today: String) -> some View {
        let p = block.props
        let state = filterStore.state(block.id)
        let filters = Self.filters(p, listing: listing, content: content, strings: t, labelYear: event.labelYear(at: now))
        let months = filters.first { $0.id == "day" }.map(Self.isMonths) ?? false
        let tagKeys = filters.map(\.id).filter { $0.hasPrefix("tag.") }
        let outcome = VisitorFilters.apply(listing.items, filters: filters, state: state.wrappedValue,
                                           values: { Self.values($0, listing: listing, tagKeys: tagKeys, months: months) },
                                           title: p.search == true ? { $0.title } : nil)
        let shown = outcome.kept
        // With one type picked, its name is said by the control: no heading, no type on the cards.
        let oneType = outcome.picks["type"]?.count == 1
        let groups = Self.groups(shown, types: listing.types, typePicked: oneType, other: t("app.activities.other"))
        if p.search == true { SearchField(placeholder: t("app.activities.search"), text: state.query) }
        FilterControls(model: outcome.controls, state: state)
        if shown.isEmpty {
            FilterEmptyState { withAnimation(theme.animation()) { state.wrappedValue = .none } }
        } else {
            VStack(alignment: .leading, spacing: theme.spacing(18)) {
                ForEach(groups, id: \.key) { g in
                    VStack(alignment: .leading, spacing: 8) {
                        if !g.label.isEmpty { GroupHeading(text: g.label).padding(.horizontal, inset + 4) }
                        if block.variant == "list" {
                            rows(g.items, listing: listing, today: today, grouped: !g.label.isEmpty || oneType)
                        } else {
                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: columns), spacing: 16) {
                                ForEach(g.items, id: \.id) { card($0, listing: listing, today: today, grouped: !g.label.isEmpty || oneType) }
                            }
                            .padding(.horizontal, inset)
                        }
                    }
                }
            }
        }
    }

    // MARK: Cards and rows

    private func when(_ a: ActivityUpsert, listing: ActivityListing, today: String) -> String? {
        Self.when(listing.slots[a.id] ?? [], now: now, today: today, places: content.places, timeZone: timeZone, strings: t)
    }

    /// `grouped`: under its type's heading or its type's chip, which say the type.
    private func card(_ a: ActivityUpsert, listing: ActivityListing, today: String, grouped: Bool = false) -> some View {
        ActivityCard(activity: a, type: grouped ? nil : listing.type(of: a)?.name, when: when(a, listing: listing, today: today),
                     times: listing.slots[a.id]?.count ?? 0)
    }

    /// Rows in one card; `grouped`: under their type's heading or its type's chip, which say the type.
    private func rows(_ items: [ActivityUpsert], listing: ActivityListing, today: String, grouped: Bool) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, a in
                ActivityListRow(activity: a, type: grouped ? nil : listing.type(of: a)?.name,
                                when: when(a, listing: listing, today: today), times: listing.slots[a.id]?.count ?? 0)
                if i < items.count - 1 { RowDivider(leading: 84) }
            }
        }
        .odeonCard()
        .padding(.horizontal, inset)
    }

    // MARK: Rules

    /// When an activity is on, from its sessions by start (`slots`) at `now` (`today`: the festival
    /// day of `now`):
    /// - its next session (not off, and not over: its end, else its start, is not past; one
    ///   without a time counts through its festival day) in progress: `Now · Main stage`;
    /// - else that next one: `Fri 9 · 21:00 · Main stage`, without the time when it has none;
    /// - else, none to come (the edition is over for it, or every session is off): its one day as
    ///   its last session's line, or its first and last days (`Sat 16 – Sat 23`);
    /// - nil without a session with a day.
    /// The place is left out when there is none; it comes last so a short line cuts it first.
    static func when(_ slots: [ActivitySlot], now: Date, today: String, places: [String: PlaceUpsert], timeZone: TimeZone, strings t: Strings) -> String? {
        func place(_ s: ActivitySlot) -> String? { s.placeId.flatMap { places[$0]?.name } }
        func line(_ s: ActivitySlot) -> String? {
            guard let day = s.day else { return nil }
            return [EventTime.shortDayLabel(day, locale: t.locale), s.start.map { EventTime.time($0, timeZone: timeZone, locale: t.locale) }, place(s)]
                .compactMap { $0 }.joined(separator: " · ")
        }
        let next = slots.first { s in
            guard !s.off else { return false }
            if let end = s.end ?? s.start { return end >= now }
            return s.day.map { $0 >= today } ?? false
        }
        if let next {
            if let start = next.start, let end = next.end, start <= now, now < end {
                return [t("app.activities.now"), place(next)].compactMap { $0 }.joined(separator: " · ")
            }
            if let line = line(next) { return line }
        }
        let days = Array(Set(slots.compactMap(\.day))).sorted()
        guard let first = days.first, let last = days.last else { return nil }
        if first == last { return slots.last { $0.day != nil }.flatMap(line) }
        return t("app.activities.days", ("first", EventTime.shortDayLabel(first, locale: t.locale)), ("last", EventTime.shortDayLabel(last, locale: t.locale)))
    }

    /// The filters the block offers, in their order: by type, by each tag kind of `filterByTagKinds`
    /// (its label, else the kind read as words), by day (by month past `ScheduleDates.dayChipsMax`
    /// days) and by place; each with the options the activities hold. `VisitorFilters.apply` leaves
    /// out those with fewer than two.
    static func filters(_ p: ActivitiesProps, listing: ActivityListing, content: ResolvedContent, strings t: Strings, labelYear: Int?) -> [VisitorFilter] {
        let all = listing.items
        var out: [VisitorFilter] = []
        if p.filterByType == true {
            let held = Set(all.compactMap(\.activityTypeId))
            out.append(VisitorFilter(id: "type", name: t("app.filter.type"),
                                     options: listing.types.filter { held.contains($0.id) }.map { .init(value: $0.id, label: $0.name) }))
        }
        let held = Set(all.flatMap { $0.tagIds ?? [] })
        var kinds = Set<String>()
        for f in p.filterByTagKinds ?? [] where kinds.insert(f.tagKind).inserted {
            out.append(VisitorFilter(id: "tag.\(f.tagKind)", name: f.label.flatMap { $0.isEmpty ? nil : $0 } ?? tagKindLabel(kind: f.tagKind),
                                     options: content.tags(ofKind: f.tagKind).filter { held.contains($0.id) }.map { .init(value: $0.id, label: $0.name) }))
        }
        if p.filterByDay == true {
            let days = Array(Set(all.flatMap { listing.days(of: $0.id) })).sorted()
            out.append(VisitorFilter(id: "day", name: t("app.filter.day"), options: ScheduleDates.dayOptions(days, locale: t.locale, labelYear: labelYear)))
        }
        if p.filterByPlace == true {
            let ids = Set(all.flatMap { listing.places(of: $0.id) })
            out.append(VisitorFilter(id: "place", name: t("app.filter.place"),
                                     options: content.placeOrder.filter(ids.contains).compactMap { content.places[$0] }.map { .init(value: $0.id, label: $0.name) }))
        }
        return out
    }

    /// The day filter's options are months (`YYYY-MM`).
    static func isMonths(_ day: VisitorFilter) -> Bool {
        day.options.first.map { $0.value.count == 7 } ?? false
    }

    /// What an activity holds for each filter: its type, its tags (under each tag filter's key of
    /// `tagKeys`), the festival days of its sessions (their months where the options are months)
    /// and their places.
    static func values(_ a: ActivityUpsert, listing: ActivityListing, tagKeys: [String], months: Bool) -> [String: [String]] {
        let days = listing.days(of: a.id)
        var out: [String: [String]] = [
            "type": a.activityTypeId.map { [$0] } ?? [],
            "day": months ? days.map(ScheduleDates.month) : days,
            "place": Array(listing.places(of: a.id)),
        ]
        for key in tagKeys { out[key] = a.tagIds ?? [] }
        return out
    }

    /// Under a heading per type (its plural name), in the types' order, those without one last
    /// under `other`, when the activities hold two types or more and no type is picked; else one
    /// group without a label. Each group keeps the activities' order.
    static func groups(_ items: [ActivityUpsert], types: [ActivityTypeUpsert], typePicked: Bool, other: String) -> [(key: String, label: String, items: [ActivityUpsert])] {
        let known = Set(types.map(\.id))
        var byType: [String: [ActivityUpsert]] = [:]
        for a in items { byType[a.activityTypeId.flatMap { known.contains($0) ? $0 : nil } ?? "", default: []].append(a) }
        guard !typePicked, byType.keys.filter({ !$0.isEmpty }).count > 1 else { return [("", "", items)] }
        return types.compactMap { type in byType[type.id].map { (type.id, type.namePlural, $0) } }
            + (byType[""].map { [("", other, $0)] } ?? [])
    }
}

/// An activity as a card: its 4:3 picture with its heart, its type, its title on up to two lines,
/// when it is on and how many times. It is as tall as what it holds, whatever the card beside it.
struct ActivityCard: View {
    let activity: ActivityUpsert
    var type: String?
    var when: String?
    var times = 0
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button { actions.navigate(.activity(activity.id)) } label: {
            VStack(alignment: .leading, spacing: 8) {
                MediaImage(mediaId: activity.imageId, seed: activity.id) {
                    Text(initials(activity.title)).font(theme.font(size: 32, weight: .bold, design: .rounded, .display)).foregroundStyle(.white.opacity(0.95))
                }
                .aspectRatio(4 / 3, contentMode: .fit)
                .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
                .overlay(alignment: .topTrailing) { FavoriteButton(itemId: FavoriteKey.activity(activity.id), onImage: true).padding(2) }
                VStack(alignment: .leading, spacing: 2) {
                    if let type { Text(type).font(theme.font(.footnote, .semibold)).foregroundStyle(theme.colors.accentText).lineLimit(1) }
                    Text(activity.title).font(theme.font(.headline)).foregroundStyle(theme.colors.text)
                        .lineLimit(typeSize.isAccessibilitySize ? 3 : 2)
                    if let when { Text(when).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(1) }
                    if times > 1 { Text(t.plural("app.session.times", times)).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted) }
                }
                .multilineTextAlignment(.leading)
                .padding(.horizontal, 2)
            }
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(ActivityListRow.spoken(activity, type: type, when: when, times: times, strings: t))
        .accessibilityAddTraits(.isButton)
        .favoriteAccessibilityAction(FavoriteKey.activity(activity.id))
        .accessibilityIdentifier("activity.\(activity.id)")
    }
}

/// An activity as a row of a list: its thumbnail, its type (nil under its type's heading), its
/// title, when it is on and how many times, and its heart.
struct ActivityListRow: View {
    let activity: ActivityUpsert
    var type: String?
    var when: String?
    var times = 0
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let line = [when, times > 1 ? t.plural("app.session.times", times) : nil].compactMap { $0 }.joined(separator: " · ")
        Button { actions.navigate(.activity(activity.id)) } label: {
            HStack(spacing: 14) {
                MediaImage(mediaId: activity.imageId, seed: activity.id) {
                    Text(initials(activity.title)).font(theme.font(.headline, .bold)).foregroundStyle(.white)
                }
                .frame(width: 56, height: 56)
                .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    if let type { Text(type).font(theme.font(.footnote, .semibold)).foregroundStyle(theme.colors.accentText).lineLimit(1) }
                    Text(activity.title).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    if !line.isEmpty {
                        Text(line).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                FavoriteButton(itemId: FavoriteKey.activity(activity.id))
            }
            .padding(.leading, 14)
            .padding(.trailing, 4)
            .padding(.vertical, 10)
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Self.spoken(activity, type: type, when: when, times: times, strings: t))
        .accessibilityAddTraits(.isButton)
        .favoriteAccessibilityAction(FavoriteKey.activity(activity.id))
        .accessibilityIdentifier("activity.\(activity.id)")
    }

    /// `Midnight Choir, Show, Sat 10 · 23:30 · Main stage, 2 times`.
    static func spoken(_ a: ActivityUpsert, type: String?, when: String?, times: Int, strings t: Strings) -> String {
        [a.title, type, when, times > 1 ? t.plural("app.session.times", times) : nil].compactMap { $0 }.joined(separator: ", ")
    }
}
