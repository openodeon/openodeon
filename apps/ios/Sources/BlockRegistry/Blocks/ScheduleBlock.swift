import OpenodeonCore
import SwiftUI

// MARK: schedule@1

/// Sessions from the block's query.
///
/// - `list`: grouped by festival day (`groupBy: day`, with the event's `dayStartsAt`, so a set at
///   01:00 belongs to the evening before), by place, or not at all, in the order the query gives.
/// - `timetable`: one festival day at a time, an hour ruler over one lane per place, each session
///   drawn from its start for its length; on the current day, a line at the current minute and the
///   lanes done for the day last. Sessions without a time are listed under it. The person can read the day as a list instead. Without any session that has a
///   day, the list shows instead. Past `ScheduleDates.dayChipsMax` days, the day picker is compact.
/// - `agenda` and `calendar` (`ScheduleDates.swift`): by month and day, or a month grid with the
///   picked day's sessions under it.
///
/// `filterByTagKind` filters by the tags of that kind the sessions hold (`FilterControls`, named
/// `filterLabel`), and `filterBySeason` adds chips for the event's seasons, one at a time: the
/// schedule's scope, not a filter. A timetable's day picker is its own. What is on
/// now is marked, and what is over on the current day is dimmed. Times are in the display time zone.
///
/// A screen whose only block is a schedule is drawn by `ScheduleScreen` instead: the same pieces
/// with the day picker pinned under the bar.
struct ScheduleBlockView: View {
    let block: ScheduleBlock
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.favorites) private var favorites
    @Environment(\.odeonTheme) private var theme
    @State private var filters = ScheduleFilters()
    /// The tag filter's picks, kept by the screen.
    private var filterStore = BlockFilters()

    var body: some View {
        let state = filterStore.state(block.id)
        let data = ScheduleData(block: block, fillsScreen: false, filters: filters, picks: state.wrappedValue, content: content, event: event, now: now, favorites: favorites?.ids)
        if !data.all.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                ScheduleHeader(data: data, filters: filters, picks: state, showsControls: data.timetable)
                ScheduleBody(block: block, data: data, filters: filters, picks: state)
            }
        }
    }
}

/// A screen that is one schedule: the day picker and the tag filter stay under the bar, the
/// favorites filter and the timetable/list switch are in it, and the day opens at the current time.
/// The timetable's hour ruler stays under the day picker while the grid scrolls, and the screen
/// scrolls both ways under a timetable's grid, so one drag moves through the day and the lanes.
struct ScheduleScreen: View {
    let block: ScheduleBlock
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.favorites) private var favorites
    @Environment(\.odeonTheme) private var theme
    @State private var filters = ScheduleFilters()
    /// The tag filter's picks, kept by the screen.
    private var filterStore = BlockFilters()
    /// The bottom of the header, on screen.
    @State private var headerBottom: CGFloat?
    /// The leading edge of the header, which is that of what the scroll view shows, on screen.
    @State private var headerLeading: CGFloat = 0
    @State private var position = ScrollPosition()
    private static let top = "schedule.top"

    var body: some View {
        let state = filterStore.state(block.id)
        let data = ScheduleData(block: block, fillsScreen: true, filters: filters, picks: state.wrappedValue, content: content, event: event, now: now, favorites: favorites?.ids)
        // A timetable's grid takes the scroll view both ways; everything else in it stays put sideways.
        let pan = ScheduleBody.showsGrid(data) ? TimetablePan(position: $position, leading: headerLeading) : nil
        ScrollViewReader { proxy in
            ScrollView(pan == nil ? .vertical : [.horizontal, .vertical]) {
                VStack(alignment: .leading, spacing: theme.spacing(12)) {
                    BlockHeading(text: block.props.heading).timetableHeld(pan)
                    ScheduleBody(block: block, data: data, filters: filters, picks: state, lazy: true)
                }
                .padding(.top, 8)
                .padding(.bottom, 32)
                .readableWidth(pan == nil)
                .id(Self.top)
                .environment(\.timetableRulerPin, headerBottom)
                .environment(\.timetablePan, pan)
            }
            .scrollPosition($position)
            // A day shorter than the screen stays at the top, not in the middle.
            .defaultScrollAnchor(pan == nil ? nil : .topLeading)
            .scrollIndicators(.hidden)
            .safeAreaInset(edge: .top, spacing: 0) {
                // The background reaches up behind the bar, so nothing shows through it. The rows
                // that scroll sideways must not touch the bar: iOS 26 would take them for content
                // passing under it and fade them out.
                ScheduleHeader(data: data, filters: filters, picks: state, showsControls: false)
                    .padding(.top, 2)
                    .padding(.bottom, 8)
                    .frame(maxWidth: .infinity)
                    .background(theme.colors.background)
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { headerBottom = $0 }
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minX } action: { headerLeading = $0 }
            }
            .task(id: data.day) {
                // The current day opens on what is on or next, not on the morning; an agenda on
                // today's or the next session.
                let next: SessionUpsert?
                if data.variant == "agenda" {
                    next = data.shown.first { (data.day(of: $0) ?? "") >= data.today }
                } else {
                    guard data.scoped, !data.isGrid, data.day == data.today else { return }
                    next = data.shown.first { !data.isOver($0) }
                }
                guard let next, next.id != data.shown.first?.id else { return }
                try? await Task.sleep(for: .milliseconds(60))
                guard !Task.isCancelled else { return }
                proxy.scrollTo(next.id, anchor: .top)
            }
            .onChange(of: data.day) {
                // A timetable opens at its top, its first lane under the ruler: the screen opens
                // there, and another day picked brings it back there, at the day's start.
                if data.isGrid { proxy.scrollTo(Self.top, anchor: .topLeading) }
            }
        }
        .toolbarBackground(.hidden, for: .navigationBar)
        .flatScrollEdge()
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                FavoritesOnlyButton(filters: filters).barItemFont()
                if data.timetable { ScheduleModeButton(filters: filters).barItemFont() }
            }
        }
    }
}

/// What the person picked in a schedule.
@MainActor
@Observable
final class ScheduleFilters {
    var day: String?
    /// The calendar's month (`YYYY-MM`); nil: the month it opens on.
    var month: String?
    var season: String?
    var favoritesOnly = false
    /// How a timetable shows; kept for the next launch.
    var mode = ScheduleMode.stored { didSet { ScheduleMode.stored = mode } }
}

enum ScheduleMode: String, Sendable {
    case grid, list

    private static let key = "odeon.schedule.mode"

    @MainActor static var stored: ScheduleMode {
        get { UserDefaults.standard.string(forKey: key).flatMap(ScheduleMode.init) ?? .grid }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: key) }
    }
}

/// A schedule's sessions as its filters show them.
struct ScheduleData {
    struct Group: Identifiable {
        var id: String
        var label: String
        var sessions: [SessionUpsert]
    }

    /// Every session of the query.
    var all: [SessionUpsert]
    /// `list`, `timetable`, `agenda` or `calendar`.
    var variant: String
    /// The event's seasons that hold a session, when picking one leaves something out.
    var seasonOptions: [FilterChips.Option]
    /// The tag filter, as `FilterControls` draws it.
    var controls: FilterControlsModel
    /// The festival days the sessions are on, in order.
    var days: [String]
    var today: String
    /// The variant is `timetable` and at least one session has a day.
    var timetable: Bool
    /// One day shows at a time: a timetable, or a screen's list grouped by day over several days.
    var scoped: Bool
    var isGrid: Bool
    /// The day shown when `scoped`.
    var day: String
    /// The sessions the tag filter, the favorites filter and the day leave, in the query's order.
    var shown: [SessionUpsert]
    /// Favorite sessions per day.
    var favoriteCounts: [String: Int]
    var favoritesOnly: Bool
    /// The year day labels leave out (`EventInfo.labelYear`).
    var labelYear: Int?
    private var now: Date
    private var dayOf: [String: String]

    @MainActor
    init(block: ScheduleBlock, fillsScreen: Bool, filters: ScheduleFilters, picks: FilterState = .none, content: ResolvedContent, event: EventInfo, now: Date, favorites: Set<String>?) {
        let all = content.sessions(block.id)
        var dayOf: [String: String] = [:]
        for s in all { if let d = event.festivalDay(of: s) { dayOf[s.id] = d } }
        let seasons = ScheduleDates.seasons(all, enabled: block.props.filterBySeason == true, seasons: event.seasons, picked: filters.season) { dayOf[$0.id] }
        let pool = seasons.sessions
        let days = Set(pool.compactMap { dayOf[$0.id] }).sorted()
        let today = event.festivalDay(now)
        let variant = block.variant ?? "list"
        let timetable = variant == "timetable" && !days.isEmpty
        let dated = variant == "agenda" || variant == "calendar"
        let scoped = timetable || (!dated && fillsScreen && block.props.groupBy == .day && days.count > 1)
        let day = filters.day.flatMap { days.contains($0) ? $0 : nil } ?? days.first { $0 >= today } ?? days.first ?? ""

        var tagFilters: [VisitorFilter] = []
        if let kind = block.props.filterByTagKind {
            let held = Set(pool.flatMap { $0.tagIds ?? [] })
            tagFilters = [VisitorFilter(id: "tag", name: block.props.filterLabel.flatMap { $0.isEmpty ? nil : $0 } ?? tagKindLabel(kind: kind),
                                        options: content.tags(ofKind: kind).filter { held.contains($0.id) }.map { .init(value: $0.id, label: $0.name) })]
        }
        let outcome = VisitorFilters.apply(pool, filters: tagFilters, state: picks, values: { ["tag": $0.tagIds ?? []] }, title: nil)

        var counts: [String: Int] = [:]
        if let favorites {
            for s in all where favorites.contains(FavoriteKey.session(s.id)) { if let d = dayOf[s.id] { counts[d, default: 0] += 1 } }
        }

        var shown = outcome.kept
        if filters.favoritesOnly, let favorites { shown = shown.filter { favorites.contains(FavoriteKey.session($0.id)) } }
        // A session without a day is on none of them: it shows under every day, after the others.
        if scoped { shown = shown.filter { dayOf[$0.id] == nil || dayOf[$0.id] == day } }

        self.all = all
        self.variant = variant
        seasonOptions = seasons.options
        self.now = now
        labelYear = event.labelYear(at: now)
        self.dayOf = dayOf
        self.days = days
        self.today = today
        self.timetable = timetable
        self.scoped = scoped
        isGrid = timetable && filters.mode == .grid
        self.day = day
        var controls = outcome.controls
        if scoped {
            // One day at a time: the options count the day shown's sessions, and the count is of
            // its sessions, while a pick holds for every day.
            let ofDay = VisitorFilters.apply(pool.filter { dayOf[$0.id] == nil || dayOf[$0.id] == day }, filters: tagFilters, state: picks,
                                             values: { ["tag": $0.tagIds ?? []] }, title: nil)
            controls.counts = ofDay.counts
            controls.kept = ofDay.kept.count
            controls.dimsEmpty = false
        }
        self.controls = controls
        favoriteCounts = counts
        favoritesOnly = filters.favoritesOnly && favorites != nil
        self.shown = shown
    }

    func day(of s: SessionUpsert) -> String? { dayOf[s.id] }

    /// Over, on the current festival day: dimmed, so what is left of the day stands out.
    func isOver(_ s: SessionUpsert) -> Bool { EventTime.isOver(s, at: now) && dayOf[s.id] == today }

    /// Groups in the order of their first session.
    static func groups(_ sessions: [SessionUpsert], by groupBy: ScheduleGroupBy?, event: EventInfo, content: ResolvedContent, locale: Locale, other: String, year: Int? = nil) -> [Group] {
        let single = [Group(id: "", label: "", sessions: sessions)]
        guard let groupBy else { return single }
        if case .unknown = groupBy { return single }
        var out: [Group] = []
        var index: [String: Int] = [:]
        for s in sessions {
            let key: String
            let label: String
            switch groupBy {
            case .place:
                key = s.placeId ?? ""
                label = s.placeId.flatMap { content.places[$0]?.name } ?? other
            default:
                key = event.festivalDay(of: s) ?? ""
                label = key.isEmpty ? "" : EventTime.dayLabel(key, locale: locale, year: year)
            }
            if let i = index[key] {
                out[i].sessions.append(s)
            } else {
                index[key] = out.count
                out.append(Group(id: key, label: label, sessions: [s]))
            }
        }
        return out
    }
}

/// The day picker (or the day's name when there is one day), the season chips and the tag filter.
struct ScheduleHeader: View {
    let data: ScheduleData
    let filters: ScheduleFilters
    @Binding var picks: FilterState
    /// The favorites filter and the timetable/list switch, where no bar holds them.
    var showsControls: Bool
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t

    var body: some View {
        let season = Binding<String?>(get: { filters.season }, set: { filters.season = $0; filters.month = nil; filters.day = nil })
        // Nothing to show: no view, so a stack that spaces its children leaves no gap for it.
        if data.scoped || data.controls.layout != nil || data.controls.narrowed || !data.seasonOptions.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if data.scoped {
                    HStack(spacing: 4) {
                        if data.days.count > ScheduleDates.dayChipsMax {
                            CompactDayPicker(days: data.days, today: data.today, byDay: ScheduleDates.byDay(data.all) { data.day(of: $0) },
                                             selection: Binding(get: { data.day }, set: { filters.day = $0 }), labelYear: data.labelYear)
                        } else if data.days.count > 1 {
                            ScheduleDayPicker(days: data.days, today: data.today, favoriteCounts: data.favoriteCounts,
                                              selection: Binding(get: { data.day }, set: { filters.day = $0 }), labelYear: data.labelYear)
                        } else {
                            GroupHeading(text: EventTime.dayLabel(data.day, locale: t.locale, year: data.labelYear)).padding(.leading, inset + 4)
                        }
                        if showsControls {
                            HStack(spacing: 6) {
                                FavoritesOnlyButton(filters: filters)
                                ScheduleModeButton(filters: filters)
                            }
                            .buttonStyle(InlineIconButtonStyle())
                            .padding(.trailing, inset)
                        }
                    }
                }
                FilterChips(options: data.seasonOptions, picked: season, accessibilityLabel: t("app.schedule.seasons"),
                            allLabel: t("app.schedule.allSeasons"), showsOne: true)
                FilterControls(model: data.controls, state: $picks)
            }
        }
    }
}

/// The sessions: the timetable, one day's list, or every group's list.
///
/// Promos of the `schedule` slot run through the list the filters leave: before a session of a
/// day's timed list, or before the sessions without a time under their heading, or before a group
/// when there are groups, else before a row. The timetable's grid has none.
struct ScheduleBody: View {
    let block: ScheduleBlock
    let data: ScheduleData
    let filters: ScheduleFilters
    @Binding var picks: FilterState
    /// Rows are made as they scroll into view: on a screen that is one schedule, which can hold
    /// thousands of sessions. A block among others is sized by its content.
    var lazy = false
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.promoBoard) private var promoBoard
    @Environment(\.timetablePan) private var pan

    /// The timetable's grid is drawn: the day shown has a session with a start.
    static func showsGrid(_ data: ScheduleData) -> Bool {
        data.scoped && data.isGrid && data.shown.contains { data.day(of: $0) != nil && $0.startsAt != nil }
    }

    var body: some View {
        let promos = promoBoard?.cardsByUnit(block.id) ?? [:]
        let groups = data.scoped || data.variant == "agenda" || data.variant == "calendar" ? [] : ScheduleData.groups(data.shown, by: block.props.groupBy, event: event, content: content, locale: t.locale, other: t("app.schedule.noPlace"), year: data.labelYear)
        VStack(alignment: .leading, spacing: theme.spacing(12)) {
            if data.shown.isEmpty {
                empty
            } else if data.variant == "agenda" {
                AgendaList(sessions: data.shown, lazy: lazy)
            } else if data.variant == "calendar" {
                ScheduleCalendar(data: data, filters: filters)
            } else if data.scoped {
                let dated = data.shown.filter { data.day(of: $0) != nil }
                let timed = dated.filter { $0.startsAt != nil }
                // Without a time, or without a day at all.
                let untimed = data.shown.filter { $0.startsAt == nil }
                if data.isGrid {
                    if !timed.isEmpty {
                        TimetableGrid(sessions: timed.sorted { ($0.startsAt ?? "") < ($1.startsAt ?? "") }, isToday: data.day == data.today)
                            .id(data.day)
                    }
                    if !untimed.isEmpty { untimedList(untimed).timetableHeld(pan) }
                } else {
                    // Each timed session is a unit, and those without a time are one.
                    ForEach(PromoListShape.runs(count: timed.count + (untimed.isEmpty ? 0 : 1), promos: promos)) { run in
                        if let promo = run.promo { PromoView(card: promo, slot: .schedule) }
                        let rows = run.units.clamped(to: 0..<timed.count)
                        if !rows.isEmpty { card(Array(timed[rows]), showPlace: true) }
                        if !untimed.isEmpty, run.units.contains(timed.count) { untimedList(untimed) }
                    }
                }
            } else if groups.count == 1, groups[0].label.isEmpty {
                ForEach(PromoListShape.runs(count: groups[0].sessions.count, promos: promos)) { run in
                    if let promo = run.promo { PromoView(card: promo, slot: .schedule) }
                    card(Array(groups[0].sessions[run.units]), showPlace: block.props.groupBy != .place)
                }
            } else {
                list(groups, promos: promos)
            }
            Text(t("app.schedule.timezone", ("timeZone", timeZone.localizedName(for: .generic, locale: t.locale) ?? timeZone.identifier)))
                .font(theme.font(.caption))
                .foregroundStyle(theme.colors.muted)
                .padding(.horizontal, inset + 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .timetableHeld(pan)
        }
        .animation(theme.animation(), value: data.favoritesOnly)
        .promoList(block.id, Self.shape(data, groups: groups))
    }

    /// The units a promo goes before in what `data` shows; none in the timetable's grid, which has
    /// no promo, and when nothing shows.
    static func shape(_ data: ScheduleData, groups: [ScheduleData.Group]) -> PromoListShape {
        // Promos in the agenda and the calendar are not built.
        guard !data.shown.isEmpty, !data.isGrid, data.variant != "agenda", data.variant != "calendar" else { return PromoListShape(slot: .schedule, units: []) }
        if data.scoped {
            let timed = data.shown.filter { data.day(of: $0) != nil && $0.startsAt != nil }.count
            let untimed = data.shown.filter { $0.startsAt == nil }.count
            return PromoListShape(slot: .schedule, units: Array(repeating: 1, count: timed) + (untimed > 0 ? [untimed] : []))
        }
        if groups.count == 1, groups[0].label.isEmpty { return .rows(.schedule, groups[0].sessions.count) }
        return PromoListShape(slot: .schedule, units: groups.map(\.sessions.count))
    }

    /// The sessions without a time, under their heading.
    @ViewBuilder private func untimedList(_ sessions: [SessionUpsert]) -> some View {
        Text(t("app.schedule.timeTba")).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.muted)
            .padding(.horizontal, inset + 4)
        card(sessions, showPlace: true)
    }

    @ViewBuilder private var empty: some View {
        if data.favoritesOnly {
            VStack(spacing: 6) {
                Image(systemName: "heart").font(.title2).foregroundStyle(theme.colors.primaryIcon).accessibilityHidden(true)
                Text(t("app.schedule.favorites.empty")).font(theme.font(.headline)).foregroundStyle(theme.colors.text)
                Text(t("app.schedule.favorites.hint")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                Button(t("app.schedule.favorites.showAll")) { withAnimation(theme.animation()) { filters.favoritesOnly = false } }
                    .font(theme.font(.subheadline, .semibold))
                    .foregroundStyle(theme.colors.primaryText)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("schedule.showAll")
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, inset + 8)
            .padding(.vertical, 24)
        } else {
            FilterEmptyState { withAnimation(theme.animation()) { picks = .none } }
        }
    }

    /// When `lazy`, the rows are the lazy stack's own `ForEach`, so the screen can scroll to one
    /// not made yet.
    private func card(_ sessions: [SessionUpsert], showPlace: Bool) -> some View {
        SessionStack(lazy: lazy, spacing: 0) {
            ForEach(Array(sessions.enumerated()), id: \.element.id) { i, s in
                SessionRow(session: s, showPlace: showPlace).id(s.id)
                if i < sessions.count - 1 { RowDivider(leading: 16) }
            }
        }
        .odeonCard()
        .padding(.horizontal, inset)
    }

    private func list(_ groups: [ScheduleData.Group], promos: [Int: PromoCard]) -> some View {
        SessionStack(lazy: lazy, alignment: .leading, spacing: theme.spacing(18)) {
            ForEach(Array(groups.enumerated()), id: \.element.id) { i, g in
                if let promo = promos[i] { PromoView(card: promo, slot: .schedule) }
                VStack(alignment: .leading, spacing: 8) {
                    if !g.label.isEmpty {
                        HStack(alignment: .firstTextBaseline) {
                            GroupHeading(text: g.label)
                            Text(t.plural("app.schedule.sessions", g.sessions.count)).font(theme.font(.caption)).foregroundStyle(theme.colors.muted)
                                .fixedSize()
                        }
                        .padding(.horizontal, inset + 4)
                    }
                    card(g.sessions, showPlace: block.props.groupBy != .place)
                }
            }
        }
    }
}

/// A `LazyVStack` or a `VStack`.
private struct SessionStack<Content: View>: View {
    let lazy: Bool
    var alignment = HorizontalAlignment.center
    var spacing: CGFloat?
    @ViewBuilder var content: () -> Content

    var body: some View {
        if lazy {
            LazyVStack(alignment: alignment, spacing: spacing, content: content)
        } else {
            VStack(alignment: alignment, spacing: spacing, content: content)
        }
    }
}

/// A session in a list: time, category color, title, then place, label, who or what else is on,
/// length and how many times its activity is on; on now, favorite. Dimmed once it is over on the
/// current festival day; a cancelled one is dimmed, its title struck through and marked as
/// cancelled. A label-only session's row leads nowhere and is drawn lighter: its title and start
/// in a regular weight, the title a size down, and no category color.
struct SessionRow: View {
    let session: SessionUpsert
    var showPlace = true
    var showDay = false
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.shownParticipantId) private var shownParticipantId
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var timeWidth: CGFloat = 68

    var body: some View {
        Group {
            // On the screen of the participant it would open, the row leads nowhere.
            if let route = Route.opening(session), route != shownParticipantId.map(Route.participant) {
                Button { actions.navigate(route) } label: { label }
                    .buttonStyle(PressableStyle())
                    .accessibilityAddTraits(.isButton)
            } else {
                label
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(SessionMeta.spoken(session, content: content, showPlace: showPlace, timeZone: timeZone, strings: t, on: EventTime.isOn(session, at: now)))
        .favoriteAccessibilityAction(FavoriteKey.session(session.id))
        .accessibilityIdentifier("session.\(session.id)")
    }

    @ViewBuilder private var label: some View {
        let start = EventTime.parse(session.startsAt)
        let end = EventTime.parse(session.endsAt)
        let on = EventTime.isOn(session, at: now)
        // Over, on the current festival day: dimmed, so what is left of the day stands out.
        let over = EventTime.isOver(session, at: now) && event.festivalDay(of: session) == event.festivalDay(now)
        let cancelled = EventTime.isCancelled(session)
        let marker = session.isLabelOnly
        HStack(alignment: typeSize.isAccessibilitySize ? .top : .center, spacing: 12) {
            if !typeSize.isAccessibilitySize {
                VStack(alignment: .trailing, spacing: 2) {
                    if let start {
                        Text(EventTime.time(start, timeZone: timeZone, locale: t.locale)).font(theme.font(.subheadline, marker ? .regular : .bold)).foregroundStyle(theme.colors.text)
                        if let end { Text(EventTime.time(end, timeZone: timeZone, locale: t.locale)).font(theme.font(.caption)).foregroundStyle(theme.colors.muted) }
                    } else {
                        Text(verbatim: "–").font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                    }
                }
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(width: timeWidth, alignment: .trailing)
            }
            RoundedRectangle(cornerRadius: 2).fill(categoryColor).frame(width: 3).frame(minHeight: 36).opacity(marker ? 0 : 1)
            VStack(alignment: .leading, spacing: 3) {
                if typeSize.isAccessibilitySize, let start {
                    Text(EventTime.range(start, end, timeZone: timeZone, locale: t.locale)).font(theme.font(.subheadline, marker ? .regular : .bold)).foregroundStyle(theme.colors.text)
                }
                if showDay, let day = event.festivalDay(of: session) {
                    Text(EventTime.dayLabel(day, locale: t.locale, year: event.labelYear(at: now))).font(theme.font(.caption, .semibold)).foregroundStyle(theme.colors.muted)
                }
                Text(session.title).font(marker ? theme.font(.callout) : theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                    .strikethrough(cancelled)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                let line = SessionMeta.line(session, content: content, showPlace: showPlace, strings: t, length: true)
                if !line.isEmpty {
                    SessionMetaLine(parts: line).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                }
                if on { Badge(filled: t("app.schedule.live")).padding(.top, 2) }
                if let status = EventTime.status(session) { SessionStatusBadge(status: status).padding(.top, 2) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 4)
            FavoriteButton(itemId: FavoriteKey.session(session.id))
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .padding(.vertical, 10)
        .opacity(over || cancelled ? 0.5 : 1)
    }

    private var categoryColor: Color {
        session.categoryId.flatMap { content.categories[$0]?.color }.flatMap(Color.init(hex:)) ?? theme.colors.primary.opacity(0.6)
    }
}

enum SessionMeta {
    /// The place a row names, or nil: not where `showPlace` is off, and not when the session is
    /// named after it (`Wine Fair` at the Wine Fair), ignoring case and accents.
    static func place(_ s: SessionUpsert, content: ResolvedContent, showPlace: Bool) -> String? {
        guard showPlace, let name = s.placeId.flatMap({ content.places[$0]?.name }), !name.isEmpty else { return nil }
        let same = s.title.trimmingCharacters(in: .whitespacesAndNewlines)
            .compare(name.trimmingCharacters(in: .whitespacesAndNewlines), options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame
        return same ? nil : name
    }

    /// Its label, when the title is not the label.
    static func label(_ s: SessionUpsert) -> String? {
        guard let label = s.label?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty,
              label != s.title.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        return label
    }

    /// "with …": who and what else is on beside what the title names (`ResolvedContent.withNames`).
    static func with(_ s: SessionUpsert, content: ResolvedContent, strings t: Strings) -> String? {
        let names = content.withNames(s)
        guard !names.isEmpty else { return nil }
        return t("app.session.withNames", ("names", names.formatted(.list(type: .and).locale(t.locale))))
    }

    /// "4 times", when the session's first activity is on more than once in the edition.
    static func times(_ s: SessionUpsert, content: ResolvedContent, strings t: Strings) -> String? {
        content.repeats(s).map { t.plural("app.session.times", $0) }
    }

    /// The line under a row's title: place, label, "with …", the length (`length`) and how many
    /// times its activity is on.
    static func line(_ s: SessionUpsert, content: ResolvedContent, showPlace: Bool, strings t: Strings, length: Bool) -> [String] {
        [place(s, content: content, showPlace: showPlace), label(s), with(s, content: content, strings: t),
         length ? EventTime.length(s, locale: t.locale) : nil, times(s, content: content, strings: t)].compactMap { $0 }
    }

    /// VoiceOver: title first, its state (cancelled, postponed, sold out) or on now, then time,
    /// place, label, who else is on, length in words and how many times it is on.
    static func spoken(_ s: SessionUpsert, content: ResolvedContent, showPlace: Bool, timeZone: TimeZone, strings t: Strings, on: Bool) -> String {
        var parts = [s.title]
        if let status = EventTime.status(s) { parts.append(t(status.rawValue)) }
        if on { parts.append(t("app.schedule.live")) }
        if let a = EventTime.parse(s.startsAt) { parts.append(EventTime.range(a, EventTime.parse(s.endsAt), timeZone: timeZone, locale: t.locale)) }
        if let place = place(s, content: content, showPlace: showPlace) { parts.append(place) }
        if let label = label(s) { parts.append(label) }
        if let with = with(s, content: content, strings: t) { parts.append(with) }
        if let length = EventTime.spokenLength(s, locale: t.locale) { parts.append(length) }
        if let times = times(s, content: content, strings: t) { parts.append(times) }
        return parts.joined(separator: ", ")
    }
}

/// "Cancelled", "Postponed", "Sold out" or "Few tickets left", on a session's row and detail.
struct SessionStatusBadge: View {
    let status: SessionStatus
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        let selling = status == .soldOut || status == .fewLeft
        Badge(text: t(status.rawValue), color: selling ? theme.colors.primaryText : theme.colors.text)
    }
}

/// A row's details, `·` between them, on one line or two, then cut short; wrapped in full at
/// accessibility sizes.
struct SessionMetaLine: View {
    let parts: [String]
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Text(parts.joined(separator: " · ")).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
    }
}

