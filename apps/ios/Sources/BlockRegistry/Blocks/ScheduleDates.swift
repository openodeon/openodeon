import SwiftUI

// MARK: schedule@1 over many dates

/// Months, days and seasons of a schedule. Pure: the tests call it.
enum ScheduleDates {
    /// A programme longer than this many festival days gets the compact day picker, and a lineup's
    /// day filter offers months (the schema's `DAY_CHIPS_MAX`).
    static let dayChipsMax = 14

    /// The month (`YYYY-MM`) of a calendar date.
    static func month(_ day: String) -> String { String(day.prefix(7)) }

    /// A day filter's options for festival days in order: a day each, or past `dayChipsMax` days
    /// a month (`YYYY-MM`) each.
    static func dayOptions(_ days: [String], locale: Locale, labelYear: Int?) -> [FilterOption] {
        days.count > dayChipsMax
            ? days.map(month).uniqued().map { FilterOption(value: $0, label: EventTime.monthLabel($0, locale: locale, year: labelYear)) }
            : days.map { FilterOption(value: $0, label: EventTime.shortDayLabel($0, locale: locale)) }
    }

    /// The month a calendar opens on, from the days that have sessions (in order) and today:
    /// today's month while a session of it is still to come, else the next session's, else the last.
    static func openingMonth(days: [String], today: String) -> String? {
        (days.first { $0 >= today } ?? days.last).map(month)
    }

    /// The day a calendar's month shows: the one asked for when it is in the month, else the first
    /// with sessions from today on, else the month's first with any.
    static func selectedDay(month: String, monthDays: [String], today: String, asked: String?) -> String? {
        if let asked, asked.count == 10, Self.month(asked) == month { return asked }
        return monthDays.first { $0 >= today } ?? monthDays.first
    }

    /// The ISO weekday (1 Monday … 7 Sunday) a week starts on in the locale: Sunday in `en`
    /// (the United States), Monday in `de`.
    static func firstWeekday(_ locale: Locale) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        // Foundation counts from Sunday (1).
        return (calendar.firstWeekday + 5) % 7 + 1
    }

    /// The weeks of a month as a calendar draws them, seven calendar dates each from the weekday
    /// `first` (ISO), nil before the month's first day and after its last.
    static func grid(_ month: String, first: Int) -> [[String?]] {
        guard let start = EventTime.dayDate("\(month)-01") else { return [] }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let length = calendar.range(of: .day, in: .month, for: start)?.count ?? 30
        let weekday = (calendar.component(.weekday, from: start) + 5) % 7 + 1
        var cells: [String?] = Array(repeating: nil, count: (weekday - first + 7) % 7)
        for d in 1...length { cells.append(String(format: "%@-%02d", month, d)) }
        while cells.count % 7 != 0 { cells.append(nil) }
        return stride(from: 0, to: cells.count, by: 7).map { Array(cells[$0..<$0 + 7]) }
    }

    /// A day of a month and its sessions.
    struct Day: Identifiable {
        var id: String { day }
        var day: String
        var sessions: [SessionUpsert]
    }

    /// A month of the agenda; `id` is empty for the sessions without a day.
    struct Month: Identifiable {
        var id: String
        var days: [Day]
    }

    /// Sessions by month, then by festival day, in the order they come; those without a day last,
    /// as a month of their own. Linear.
    static func months(_ sessions: [SessionUpsert], dayOf: (SessionUpsert) -> String?) -> [Month] {
        var out: [Month] = []
        var undated: [SessionUpsert] = []
        for s in sessions {
            guard let day = dayOf(s) else { undated.append(s); continue }
            if out.last?.id != month(day) { out.append(Month(id: month(day), days: [])) }
            if out[out.count - 1].days.last?.day == day {
                out[out.count - 1].days[out[out.count - 1].days.count - 1].sessions.append(s)
            } else {
                out[out.count - 1].days.append(Day(day: day, sessions: [s]))
            }
        }
        if !undated.isEmpty { out.append(Month(id: "", days: [Day(day: "", sessions: undated)])) }
        return out
    }

    /// The days that have sessions, each with its sessions in the order they come.
    static func byDay(_ sessions: [SessionUpsert], dayOf: (SessionUpsert) -> String?) -> [String: [SessionUpsert]] {
        var out: [String: [SessionUpsert]] = [:]
        for s in sessions { if let d = dayOf(s) { out[d, default: []].append(s) } }
        return out
    }

    /// `filterBySeason`: the event's seasons that hold one of the sessions, in their order, when
    /// picking one would leave something out; and the sessions the pick leaves.
    static func seasons(_ sessions: [SessionUpsert], enabled: Bool, seasons all: [String: SnapshotSeason], picked: String?,
                        dayOf: (SessionUpsert) -> String?) -> (options: [FilterChips.Option], picked: String?, sessions: [SessionUpsert]) {
        guard enabled, !all.isEmpty else { return ([], nil, sessions) }
        let ordered = all.sorted { ($0.value.startsOn, $0.key) < ($1.value.startsOn, $1.key) }
        let days = sessions.map(dayOf)
        func within(_ s: SnapshotSeason) -> (String?) -> Bool { { d in d.map { $0 >= s.startsOn && $0 <= s.endsOn } ?? false } }
        let held = ordered.filter { days.contains(where: within($0.value)) }
        guard held.count > 1 || (held.count == 1 && !days.allSatisfy(within(held[0].value))) else { return ([], nil, sessions) }
        let options = held.map { FilterChips.Option(value: $0.key, label: $0.value.name ?? "\($0.value.startsOn) – \($0.value.endsOn)") }
        guard let picked, let season = held.first(where: { $0.key == picked }) else { return (options, nil, sessions) }
        let inside = within(season.value)
        return (options, picked, zip(sessions, days).filter { inside($0.1) }.map(\.0))
    }
}

extension EventTime {
    /// A month (`YYYY-MM`) as a heading: `July`, and `July 2027` when its year is not `year`
    /// (`EventInfo.labelYear`; nil: never).
    static func monthLabel(_ month: String, locale: Locale, year: Int? = nil) -> String {
        guard let date = dayDate("\(month)-01") else { return month }
        var style = Date.FormatStyle(locale: locale).month(.wide)
        if let year, Int(month.prefix(4)) != year { style = style.year() }
        style.timeZone = .gmt
        return date.formatted(style).capitalized(with: locale)
    }

    /// The day of the month of a calendar date, in the locale's digits.
    static func dayNumber(_ day: String, locale: Locale) -> String {
        (Int(day.suffix(2)) ?? 0).formatted(.number.locale(locale))
    }
}

/// A session in the agenda: the day's number and weekday on the first row of a day, the
/// category's colour, the time and the doors, title, the line of place, label, "with …" and how
/// many times its activity is on, status, the picture its item carries and the favorite heart. It
/// opens what a schedule row opens.
struct AgendaRow: View {
    let session: SessionUpsert
    /// The day, on its first row; nil on the others, which keep its column empty.
    var date: String?
    /// No date column at all: under the calendar's day.
    var showsDate = true
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .title3) private var dateWidth: CGFloat = 38
    @ScaledMetric(relativeTo: .body) private var thumbSize: CGFloat = 48

    var body: some View {
        Group {
            if let route = Route.opening(session) {
                Button { actions.navigate(route) } label: { label }
                    .buttonStyle(PressableStyle())
                    .accessibilityAddTraits(.isButton)
            } else {
                label
            }
        }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(spoken)
            .favoriteAccessibilityAction(FavoriteKey.session(session.id))
            .accessibilityIdentifier("session.\(session.id)")
    }

    private var spoken: String {
        var parts: [String] = []
        if let date { parts.append(EventTime.dayLabel(date, locale: t.locale, year: event.labelYear(at: now))) }
        parts.append(SessionMeta.spoken(session, content: content, showPlace: true, timeZone: timeZone, strings: t, on: EventTime.isOn(session, at: now)))
        if let doors = EventTime.parse(session.doorsAt) { parts.append(t("app.schedule.doors", ("time", EventTime.time(doors, timeZone: timeZone, locale: t.locale)))) }
        return parts.joined(separator: ", ")
    }

    @ViewBuilder private var label: some View {
        let cancelled = EventTime.isCancelled(session)
        let over = EventTime.isOver(session, at: now) && event.festivalDay(of: session) == event.festivalDay(now)
        HStack(alignment: .center, spacing: 12) {
            if showsDate {
                VStack(spacing: 1) {
                    if let date {
                        Text(EventTime.dayNumber(date, locale: t.locale)).font(theme.font(.title3, .bold)).foregroundStyle(theme.colors.text)
                        Text(EventTime.weekday(date, locale: t.locale)).font(theme.font(.caption, .semibold)).foregroundStyle(theme.colors.muted)
                            .textCase(.uppercase)
                    }
                }
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(width: dateWidth)
                .frame(maxHeight: .infinity, alignment: .top)
                .padding(.top, 2)
            }
            RoundedRectangle(cornerRadius: 2).fill(categoryColor).frame(width: 3).frame(minHeight: 36).opacity(session.isLabelOnly ? 0 : 1)
            VStack(alignment: .leading, spacing: 3) {
                // The doors beside the time, or under it where both do not fit.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { times; doors }
                    VStack(alignment: .leading, spacing: 3) { times; doors }
                }
                Text(session.title).font(session.isLabelOnly ? theme.font(.callout) : theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                    .strikethrough(cancelled)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                let line = SessionMeta.line(session, content: content, showPlace: true, strings: t, length: false)
                if !line.isEmpty {
                    SessionMetaLine(parts: line).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                }
                if EventTime.isOn(session, at: now) { Badge(filled: t("app.schedule.live")).padding(.top, 2) }
                if let status = EventTime.status(session) { SessionStatusBadge(status: status).padding(.top, 2) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if let thumb = content.thumbnail(of: session), !typeSize.isAccessibilitySize {
                MediaImage(mediaId: thumb, seed: session.id) { EmptyView() }
                    .frame(width: thumbSize, height: thumbSize)
                    .clipShape(.rect(cornerRadius: theme.radius * 0.5, style: .continuous))
                    .accessibilityHidden(true)
            }
            FavoriteButton(itemId: FavoriteKey.session(session.id))
        }
        .padding(.leading, 12)
        .padding(.trailing, 4)
        .padding(.vertical, 10)
        .opacity(over || cancelled ? 0.5 : 1)
    }

    @ViewBuilder private var times: some View {
        if let start = EventTime.parse(session.startsAt) {
            Text(Self.range(start, EventTime.parse(session.endsAt), timeZone: timeZone, locale: t.locale))
                .font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.text).monospacedDigit()
                .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: false)
        } else {
            Text(verbatim: "–").font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
        }
    }

    @ViewBuilder private var doors: some View {
        if let at = EventTime.parse(session.doorsAt) {
            Text(t("app.schedule.doors", ("time", EventTime.time(at, timeZone: timeZone, locale: t.locale))))
                .font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                .fixedSize(horizontal: !typeSize.isAccessibilitySize, vertical: false)
        }
    }

    /// `8:00 – 10:30 PM`; over midnight the two times without their dates, as the row's day says it.
    static func range(_ start: Date, _ end: Date?, timeZone: TimeZone, locale: Locale) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        guard let end, end > start, !calendar.isDate(start, inSameDayAs: end) else {
            return EventTime.range(start, end, timeZone: timeZone, locale: locale)
        }
        return "\(EventTime.time(start, timeZone: timeZone, locale: locale)) – \(EventTime.time(end, timeZone: timeZone, locale: locale))"
    }

    private var categoryColor: Color {
        session.categoryId.flatMap { content.categories[$0]?.color }.flatMap(Color.init(hex:)) ?? theme.colors.primary.opacity(0.6)
    }
}

extension ResolvedContent {
    /// The picture a session's row shows: the one its item carries (its first activity's, else
    /// its first headliner's), once the app has it.
    func thumbnail(of s: SessionUpsert) -> String? {
        guard let id = s.imageId, media[id] != nil else { return nil }
        return id
    }
}

/// The agenda: a heading per month (pinned while its days scroll on a screen) over a card of its
/// days. The rows are made as they scroll into view when `lazy`.
struct AgendaList: View {
    let sessions: [SessionUpsert]
    var lazy = false
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t

    var body: some View {
        let months = ScheduleDates.months(sessions) { event.festivalDay(of: $0) }
        let year = event.labelYear(at: now)
        Group {
            if lazy {
                LazyVStack(alignment: .leading, spacing: theme.spacing(18), pinnedViews: [.sectionHeaders]) { sections(months, year: year) }
            } else {
                VStack(alignment: .leading, spacing: theme.spacing(18)) { sections(months, year: year) }
            }
        }
    }

    private func sections(_ months: [ScheduleDates.Month], year: Int?) -> some View {
        ForEach(months) { month in
            Section {
                VStack(spacing: 0) {
                    ForEach(Array(month.days.enumerated()), id: \.element.id) { i, day in
                        ForEach(Array(day.sessions.enumerated()), id: \.element.id) { j, s in
                            if i > 0 || j > 0 { RowDivider(leading: j == 0 ? 0 : 16) }
                            AgendaRow(session: s, date: j == 0 && !month.id.isEmpty ? day.day : nil, showsDate: !month.id.isEmpty).id(s.id)
                        }
                    }
                }
                .odeonCard()
                .padding(.horizontal, inset)
            } header: {
                GroupHeading(text: month.id.isEmpty ? t("app.schedule.timeTba") : EventTime.monthLabel(month.id, locale: t.locale, year: year))
                    .padding(.horizontal, inset + 4)
                    .padding(.vertical, 6)
                    .background(lazy ? theme.colors.background : .clear)
            }
        }
    }
}

/// A month's grid: the weekdays over the weeks, each day with sessions marked with up to three of
/// its categories' colours, today ringed and the picked day filled. `allDays`: a day without
/// sessions can be picked too; else it is dimmed and inert.
struct MonthGrid: View {
    let month: String
    let byDay: [String: [SessionUpsert]]
    let selected: String?
    let today: String
    var allDays = true
    let pick: (String) -> Void
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @ScaledMetric(relativeTo: .body) private var cell: CGFloat = 34

    var body: some View {
        let first = ScheduleDates.firstWeekday(t.locale)
        let columns = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)
        VStack(spacing: 4) {
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { i in
                    // 2027-03-01 is a Monday.
                    Text(Self.narrow(String(format: "2027-03-%02d", (first - 1 + i) % 7 + 1), locale: t.locale))
                        .font(theme.font(.caption, .semibold)).foregroundStyle(theme.colors.muted)
                        .frame(maxWidth: .infinity)
                }
            }
            .accessibilityHidden(true)
            LazyVGrid(columns: columns, spacing: 2) {
                ForEach(Array(ScheduleDates.grid(month, first: first).joined().enumerated()), id: \.offset) { _, day in
                    if let day { dayCell(day) } else { Color.clear.frame(height: cell + 12) }
                }
            }
        }
    }

    static func narrow(_ day: String, locale: Locale) -> String {
        guard let date = EventTime.dayDate(day) else { return day }
        var style = Date.FormatStyle(locale: locale).weekday(.narrow)
        style.timeZone = .gmt
        return date.formatted(style)
    }

    private func dayCell(_ day: String) -> some View {
        let sessions = byDay[day] ?? []
        let on = day == selected
        let colors = sessions.map { $0.categoryId.flatMap { content.categories[$0]?.color } ?? "" }.uniqued().prefix(3)
        let enabled = allDays || !sessions.isEmpty
        return Button { pick(day) } label: {
            VStack(spacing: 3) {
                Text(EventTime.dayNumber(day, locale: t.locale))
                    .font(theme.font(.body, sessions.isEmpty ? .regular : .semibold))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .foregroundStyle(on ? theme.colors.onPrimary : day == today ? theme.colors.primaryText : sessions.isEmpty ? theme.colors.muted : theme.colors.text)
                    .frame(width: cell, height: cell)
                    .background(on ? theme.colors.primary : .clear, in: .circle)
                    .overlay(Circle().strokeBorder(day == today && !on ? theme.colors.primaryText : .clear, lineWidth: 1.5))
                HStack(spacing: 3) {
                    ForEach(Array(colors.enumerated()), id: \.offset) { _, hex in
                        Circle().fill(Color(hex: hex) ?? theme.colors.primaryIcon).frame(width: 5, height: 5)
                    }
                }
                .frame(height: 5)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(.rect)
            .opacity(enabled ? 1 : 0.45)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityLabel(EventTime.dayLabel(day, locale: t.locale, year: event.labelYear(at: now)))
        .accessibilityValue(sessions.isEmpty ? t("app.schedule.nothingOn") : t.plural("app.schedule.sessions", sessions.count))
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("schedule.calendar.\(day)")
    }
}

/// The calendar: the month's grid under its name, the previous and next month (only those with
/// sessions) and "Today", a swipe across the grid to change months, and the picked day's sessions
/// under it.
struct ScheduleCalendar: View {
    let data: ScheduleData
    let filters: ScheduleFilters
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.layoutDirection) private var direction

    var body: some View {
        let byDay = ScheduleDates.byDay(data.shown) { data.day(of: $0) }
        let days = byDay.keys.sorted()
        let months = days.map(ScheduleDates.month).uniqued()
        if let opening = ScheduleDates.openingMonth(days: days, today: data.today) {
            let month = filters.month.flatMap { months.contains($0) ? $0 : nil } ?? opening
            let index = months.firstIndex(of: month) ?? 0
            let previous = index > 0 ? months[index - 1] : nil
            let next = index + 1 < months.count ? months[index + 1] : nil
            let selected = ScheduleDates.selectedDay(month: month, monthDays: days.filter { ScheduleDates.month($0) == month }, today: data.today, asked: filters.day)
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                HStack(spacing: 2) {
                    GroupHeading(text: EventTime.monthLabel(month, locale: t.locale, year: data.labelYear))
                        .padding(.leading, inset + 4)
                    Button(t("app.schedule.today")) { go(nil) }
                        .font(theme.font(.subheadline, .semibold))
                        .foregroundStyle(theme.colors.primaryText)
                        .frame(minHeight: 44)
                        .padding(.horizontal, 6)
                        .accessibilityIdentifier("schedule.calendar.today")
                    HStack(spacing: 6) {
                        step(previous, symbol: "chevron.backward", label: t("app.schedule.previousMonth"))
                        step(next, symbol: "chevron.forward", label: t("app.schedule.nextMonth"))
                    }
                    .buttonStyle(InlineIconButtonStyle())
                    .padding(.trailing, inset)
                }
                MonthGrid(month: month, byDay: byDay, selected: selected, today: data.today) { day in
                    withAnimation(theme.animation()) { filters.month = month; filters.day = day }
                }
                .padding(.horizontal, inset)
                .id(month)
                .transition(.opacity)
                .contentShape(.rect)
                .gesture(DragGesture(minimumDistance: 24).onEnded { value in
                    guard abs(value.translation.width) > abs(value.translation.height) * 1.5, abs(value.translation.width) > 50 else { return }
                    // Towards the reading direction's end: the next month.
                    let forward = (value.translation.width < 0) == (direction == .leftToRight)
                    go(forward ? next : previous)
                })
                .sensoryFeedback(.selection, trigger: month)
                if let selected {
                    let listed = byDay[selected] ?? []
                    VStack(alignment: .leading, spacing: 8) {
                        GroupHeading(text: EventTime.dayLabel(selected, locale: t.locale, year: data.labelYear))
                            .padding(.horizontal, inset + 4)
                        if listed.isEmpty {
                            Text(t("app.schedule.nothingOn")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                                .padding(.horizontal, inset + 4)
                        } else {
                            VStack(spacing: 0) {
                                ForEach(Array(listed.enumerated()), id: \.element.id) { i, s in
                                    if i > 0 { RowDivider(leading: 16) }
                                    AgendaRow(session: s, showsDate: false)
                                }
                            }
                            .odeonCard()
                            .padding(.horizontal, inset)
                        }
                    }
                }
            }
            .accessibilityAction(named: t("app.schedule.previousMonth")) { go(previous) }
            .accessibilityAction(named: t("app.schedule.nextMonth")) { go(next) }
        }
    }

    /// To `month`, or back to the month the calendar opens on (nil, from "Today").
    private func go(_ month: String?) {
        withAnimation(theme.animation()) {
            filters.month = month
            filters.day = nil
        }
    }

    private func step(_ month: String?, symbol: String, label: String) -> some View {
        Button { go(month) } label: {
            Image(systemName: symbol).foregroundStyle(month == nil ? theme.colors.muted : theme.colors.text)
        }
        .disabled(month == nil)
        .accessibilityLabel(label)
    }
}

/// The day picker of a programme of more than `ScheduleDates.dayChipsMax` days: the previous and
/// next day around the picked one, which opens the months' grids to pick a day that has sessions.
struct CompactDayPicker: View {
    let days: [String]
    let today: String
    let byDay: [String: [SessionUpsert]]
    @Binding var selection: String
    var labelYear: Int?
    @State private var picking = false
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.now) private var now

    var body: some View {
        let index = days.firstIndex(of: selection) ?? 0
        let previous = index > 0 ? days[index - 1] : nil
        let next = index + 1 < days.count ? days[index + 1] : nil
        HStack(spacing: 6) {
            step(previous, symbol: "chevron.backward", label: t("app.schedule.previousDay"))
            Button { picking = true } label: {
                HStack(spacing: 6) {
                    Text(selection == today ? t("app.schedule.today") : EventTime.dayLabel(selection, locale: t.locale, year: labelYear))
                        .font(theme.font(.headline))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                    Image(systemName: "chevron.down").font(.caption.weight(.bold)).foregroundStyle(theme.colors.muted)
                }
                .foregroundStyle(theme.colors.text)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(t("app.schedule.pickDay"))
            .accessibilityValue(EventTime.dayLabel(selection, locale: t.locale, year: labelYear))
            .accessibilityIdentifier("schedule.pickDay")
            step(next, symbol: "chevron.forward", label: t("app.schedule.nextDay"))
        }
        .buttonStyle(InlineIconButtonStyle())
        .padding(.horizontal, max(0, inset - 6))
        .sensoryFeedback(.selection, trigger: selection)
        .sheet(isPresented: $picking) {
            DaySheet(days: days, today: today, byDay: byDay, selection: $selection, labelYear: labelYear)
                .environment(\.odeonTheme, theme)
                .environment(\.strings, t)
                .environment(\.content, content)
                .environment(\.event, event)
                .environment(\.now, now)
                .presentationDetents([.medium, .large])
        }
    }

    private func step(_ day: String?, symbol: String, label: String) -> some View {
        Button { if let day { withAnimation(theme.animation()) { selection = day } } } label: {
            Image(systemName: symbol).foregroundStyle(day == nil ? theme.colors.muted : theme.colors.text)
        }
        .disabled(day == nil)
        .accessibilityLabel(label)
        .accessibilityValue(day.map { EventTime.dayLabel($0, locale: t.locale, year: labelYear) } ?? "")
    }
}

/// The months with sessions, each as its grid, opened on the picked day's month.
private struct DaySheet: View {
    let days: [String]
    let today: String
    let byDay: [String: [SessionUpsert]]
    @Binding var selection: String
    var labelYear: Int?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        let months = days.map(ScheduleDates.month).uniqued()
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: theme.spacing(24)) {
                        ForEach(months, id: \.self) { month in
                            VStack(alignment: .leading, spacing: 8) {
                                GroupHeading(text: EventTime.monthLabel(month, locale: t.locale, year: labelYear)).padding(.horizontal, 20)
                                MonthGrid(month: month, byDay: byDay, selected: selection, today: today, allDays: false) { day in
                                    selection = day
                                    dismiss()
                                }
                                .padding(.horizontal, 16)
                            }
                            .id(month)
                        }
                    }
                    .padding(.vertical, 16)
                }
                .onAppear { proxy.scrollTo(ScheduleDates.month(selection), anchor: .top) }
            }
            .background(theme.colors.background)
            .navigationTitle(t("app.schedule.pickDay"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel(t("app.form.close"))
                        .barItemFont()
                }
            }
        }
    }
}

extension Array where Element: Hashable {
    /// The elements in order, each once.
    func uniqued() -> [Element] {
        var seen = Set<Element>()
        return filter { seen.insert($0).inserted }
    }
}
