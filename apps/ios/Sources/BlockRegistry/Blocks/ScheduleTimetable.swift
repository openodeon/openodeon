import OpenodeonCore
import SwiftUI

/// The timetable of one festival day: time runs sideways under an hour ruler, one band of rows per
/// place that has a session in it, the place with what opens the day, or what is on or next, at the
/// top (`TimetableLayout.lanes`). It opens at the ruler's start, or on the current day at the
/// current minute while it is on the ruler (`TimetableLayout.opensAt`). Quiet hour
/// and half-hour lines run down the grid, a place's name stays at the leading edge while the grid
/// scrolls sideways, and the ruler stays under the screen's header while it scrolls down
/// (`timetableRulerPin`). On the current day a line in the theme's primary color marks the minute,
/// over the cards and the places' names, with a button back to it once it is out of sight. A tap opens a session; pressing and holding
/// makes it a favorite.
///
/// A block among others scrolls sideways by itself, inside its screen's scroll. On a screen that is
/// one schedule the screen's scroll view goes both ways (`timetablePan`) and the grid is laid out
/// whole in it, so one drag moves through the day and the lanes at once.
struct TimetableGrid: View {
    /// The day's sessions that have a start, by start.
    let sessions: [SessionUpsert]
    let isToday: Bool
    @Environment(\.content) private var content
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.favorites) private var favorites
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.timetableRulerPin) private var pin
    @Environment(\.timetablePan) private var pan
    @ScaledMetric(relativeTo: .caption) private var rulerHeight: CGFloat = 28
    @ScaledMetric(relativeTo: .subheadline) private var headerHeight: CGFloat = 30
    @ScaledMetric(relativeTo: .subheadline) private var rowHeight: CGFloat = 62
    /// Where the current minute is: 0 in sight, -1 before what shows, 1 after it.
    @State private var nowSide = 0
    @State private var position = ScrollPosition()
    @State private var viewport: CGFloat = 0

    var body: some View {
        let plan = TimetableLayout(sessions: sessions, places: content.places, placeOrder: content.placeOrder,
                                   noPlace: t("app.schedule.noPlace"), favorites: favorites?.ids, now: isToday ? now : nil, timeZone: timeZone,
                                   metrics: .init(leading: inset + 14, trailing: inset + 14, ruler: rulerHeight, header: headerHeight, row: rowHeight))
        let nowX = isToday ? plan.x(of: now) : nil
        // How far the ruler can follow the screen down: to the grid's last row.
        let pinLimit = plan.size.height - rulerHeight
        Group {
            if let pan {
                let leading = pan.leading
                grid(plan, nowX: nowX, pinLimit: pinLimit)
                    .onGeometryChange(for: Int.self) { proxy in
                        guard let nowX else { return 0 }
                        // The grid's x at the leading edge of what shows.
                        let minX = leading - proxy.frame(in: .global).minX
                        return nowX < minX - 24 ? -1 : nowX > minX + viewport + 24 ? 1 : 0
                    } action: { nowSide = $0 }
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    grid(plan, nowX: nowX, pinLimit: pinLimit)
                }
                .scrollPosition($position)
                .onScrollGeometryChange(for: Int.self) { geometry in
                    guard let nowX else { return 0 }
                    return nowX < geometry.visibleRect.minX - 24 ? -1 : nowX > geometry.visibleRect.maxX + 24 ? 1 : 0
                } action: { _, side in nowSide = side }
            }
        }
        .task(id: viewport > 0) {
            // A grid is new for each day (`.id(day)`), so it starts at the ruler's start, where the
            // day's first session is, at the leading edge. When it opens on the current minute
            // instead (`opensAt`), it brings that minute to the middle once the grid has its
            // width; the first width reported can be a narrower one from before the layout settles.
            guard viewport > 0, plan.opensAt != plan.axisStart, let x = plan.x(of: plan.opensAt) else { return }
            try? await Task.sleep(for: .milliseconds(60))
            guard !Task.isCancelled else { return }
            scroll(to: centered(x, plan, in: viewport))
        }
        .overlay(alignment: .topLeading) {
            if nowSide != 0, let nowX {
                nowButton { withAnimation(theme.animation(.smooth)) { scroll(to: centered(nowX, plan, in: viewport)) } }
                    .pinned(below: pin, limit: pinLimit)
                    .frame(maxWidth: .infinity, alignment: nowSide < 0 ? .leading : .trailing)
                    .timetableHeld(pan)
                    .transition(.opacity.combined(with: .scale(scale: 0.9)))
            }
        }
        .animation(theme.animation(.easeOut(duration: 0.2)), value: nowSide)
    }

    /// The lines, the cards, the places' names, the current minute and the ruler, at the day's
    /// whole size, each over the ones before it.
    private func grid(_ plan: TimetableLayout, nowX: CGFloat?, pinLimit: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            lines(plan)
            ForEach(plan.cards) { card in
                TimetableCard(session: card.session, range: range(card.session))
                    .frame(width: card.frame.width, height: card.frame.height)
                    .padding(.leading, card.frame.minX)
                    .padding(.top, card.frame.minY)
            }
            laneLabels(plan)
                .timetableLeading(pan)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { viewport = $0 }
            if let nowX { nowLine(at: nowX, plan) }
            ruler(plan, nowX: nowX)
                .pinned(below: pin, limit: pinLimit)
        }
        .frame(width: plan.size.width, height: plan.size.height, alignment: .topLeading)
    }

    /// Scrolls sideways to `x`: the grid's own scroll view, or the screen's.
    private func scroll(to x: CGFloat) {
        if let pan { pan.position.wrappedValue.scrollTo(x: x) } else { position.scrollTo(x: x) }
    }

    // MARK: Pieces

    /// A line down every hour and a dashed one at the half hours: quiet separators in the theme's
    /// border color, so only the current minute's line stands out.
    private func lines(_ plan: TimetableLayout) -> some View {
        ForEach(0...plan.hours, id: \.self) { h in
            Rectangle().fill(theme.colors.border.opacity(0.6))
                .frame(width: 1, height: plan.size.height - rulerHeight)
                .padding(.leading, plan.x(hours: Double(h)))
                .padding(.top, rulerHeight)
            if h < plan.hours {
                VerticalLine().stroke(theme.colors.border.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [3, 5]))
                    .frame(width: 1, height: plan.size.height - rulerHeight)
                    .padding(.leading, plan.x(hours: Double(h) + 0.5))
                    .padding(.top, rulerHeight)
            }
        }
        .accessibilityHidden(true)
    }

    /// The hours, each centered on its line, and on the current day the minute in a pill over its
    /// line, on the screen's background so the rows pass under it.
    private func ruler(_ plan: TimetableLayout, nowX: CGFloat?) -> some View {
        ZStack(alignment: .topLeading) {
            theme.colors.background.frame(width: plan.size.width, height: rulerHeight)
            ForEach(0...plan.hours, id: \.self) { h in
                Text(EventTime.hour(plan.axisStart.addingTimeInterval(Double(h * 3600)), timeZone: timeZone, locale: t.locale))
                    .font(theme.font(.caption, .semibold).monospacedDigit())
                    .foregroundStyle(theme.colors.muted)
                    .lineLimit(1)
                    .frame(width: 80, height: rulerHeight)
                    .padding(.leading, plan.x(hours: Double(h)) - 40)
            }
            if let nowX {
                Text(EventTime.time(now, timeZone: timeZone, locale: t.locale))
                    .font(theme.font(.caption2, .bold).monospacedDigit())
                    .foregroundStyle(theme.colors.onPrimary)
                    .lineLimit(1)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(theme.colors.primary, in: .capsule)
                    .frame(width: 100, height: rulerHeight)
                    .padding(.leading, nowX - 50)
            }
        }
        .accessibilityHidden(true)
    }

    /// The current minute: a line down the grid, over the cards and the places' names, under its
    /// time in the ruler.
    private func nowLine(at nowX: CGFloat, _ plan: TimetableLayout) -> some View {
        Rectangle().fill(theme.colors.primaryIcon)
            .frame(width: 2, height: plan.size.height - rulerHeight)
            .padding(.leading, nowX - 1)
            .padding(.top, rulerHeight)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// Each place's name over its rows, as wide as what shows; `timetableLeading` keeps them at its
    /// leading edge.
    private func laneLabels(_ plan: TimetableLayout) -> some View {
        ZStack(alignment: .topLeading) {
            ForEach(plan.lanes) { lane in
                HStack(spacing: 2) {
                    // The grid's lines stop at the name instead of running through it.
                    HStack(spacing: 8) {
                        Text(lane.name)
                            .font(theme.font(.subheadline, .semibold))
                            .foregroundStyle(theme.colors.text)
                            .lineLimit(1)
                            .accessibilityAddTraits(.isHeader)
                        if lane.favorites > 0 { FavoriteCountBadge(count: lane.favorites) }
                    }
                    .padding(.horizontal, 6)
                    .frame(maxHeight: .infinity)
                    .background(theme.colors.background)
                    .padding(.leading, -6)
                    Rectangle().fill(theme.colors.border).frame(height: 1)
                }
                .padding(.horizontal, inset)
                .frame(height: headerHeight)
                .padding(.top, lane.y)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .allowsHitTesting(false)
    }

    /// In the ruler, at the side the current minute went out of sight.
    private func nowButton(_ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if nowSide < 0 { Image(systemName: "chevron.backward").imageScale(.small) }
                Circle().fill(theme.colors.primaryIcon).frame(width: 8, height: 8)
                Text(t("app.schedule.now")).font(theme.font(.footnote, .semibold))
                if nowSide > 0 { Image(systemName: "chevron.forward").imageScale(.small) }
            }
            .foregroundStyle(theme.colors.text)
            .padding(.horizontal, 12)
            .frame(minHeight: 32)
            .glassPanel(in: .capsule, interactive: true)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(PressableStyle())
        .padding(.horizontal, inset)
        .offset(y: (rulerHeight - 44) / 2)
        .accessibilityIdentifier("schedule.now")
    }

    // MARK: Geometry

    /// The scroll offset that puts `x` in the middle of what shows.
    private func centered(_ x: CGFloat, _ plan: TimetableLayout, in width: CGFloat) -> CGFloat {
        min(max(0, x - width / 2), max(0, plan.size.width - width))
    }

    private func range(_ s: SessionUpsert) -> String {
        EventTime.range(EventTime.parse(s.startsAt) ?? .distantPast, EventTime.parse(s.endsAt), timeZone: timeZone, locale: t.locale)
    }
}

extension EnvironmentValues {
    /// The line on screen, in global coordinates, that a timetable's ruler stays under while the
    /// grid scrolls up past it: the bottom of the schedule screen's header. Without it the ruler
    /// scrolls with the grid.
    @Entry var timetableRulerPin: CGFloat? = nil

    /// Set by a screen that is one schedule while its scroll view goes both ways: a timetable is
    /// laid out whole in it. Without it a timetable scrolls sideways by itself.
    @Entry var timetablePan: TimetablePan? = nil
}

/// A scroll view that goes both ways, as a timetable in it needs it.
struct TimetablePan {
    /// Where the scroll view is, to move it sideways.
    var position: Binding<ScrollPosition>
    /// The leading edge of what it shows, on screen (global).
    var leading: CGFloat
}

extension View {
    /// In a scroll view that goes both ways (`pan`): as wide as what it shows and drawn at its
    /// leading edge however far it is scrolled sideways, so only the timetable's grid moves that
    /// way. Without one, the view as it is.
    @ViewBuilder
    func timetableHeld(_ pan: TimetablePan?) -> some View {
        if let leading = pan?.leading {
            containerRelativeFrame(.horizontal, alignment: .leading)
                .visualEffect { content, proxy in content.offset(x: leading - proxy.frame(in: .global).minX) }
        } else {
            self
        }
    }
}

private extension View {
    /// As wide as what the timetable's sideways scroll shows and drawn at its leading edge however
    /// far it is scrolled: the screen's scroll view (`pan`), or the grid's own.
    @ViewBuilder
    func timetableLeading(_ pan: TimetablePan?) -> some View {
        if let pan {
            timetableHeld(pan)
        } else {
            containerRelativeFrame(.horizontal, alignment: .leading)
                .visualEffect { content, proxy in content.offset(x: -proxy.frame(in: .scrollView).minX) }
        }
    }

    /// Drawn lower by as much as the view's top has gone above `line` (global), at most `limit`, so
    /// it stays at the line. Only the drawing moves: the layout, and what is under it, stay.
    func pinned(below line: CGFloat?, limit: CGFloat) -> some View {
        visualEffect { content, proxy in
            let under = line.map { $0 - proxy.frame(in: .global).minY } ?? 0
            return content.offset(y: min(max(0, under), max(0, limit)))
        }
    }
}

/// Where everything of one day's timetable goes: its lanes, ruler and opening instant follow the
/// static functions below, the rule every client draws by (CONTRACT.md, `timetable`). Within a
/// lane, sessions take the first row free at their start.
struct TimetableLayout {
    struct Metrics {
        /// From the leading edge to the first hour line, which leaves room for half its label.
        var leading: CGFloat
        var trailing: CGFloat
        var ruler: CGFloat
        /// A lane's name.
        var header: CGFloat
        var row: CGFloat
        var hourWidth: CGFloat = 240
        var laneSpacing: CGFloat = 10
    }

    struct Lane: Identifiable, Equatable {
        /// The place, or empty for sessions at no known place.
        var id: String
        var name: String
        var y: CGFloat
        var favorites: Int
    }

    struct Card: Identifiable {
        var session: SessionUpsert
        var frame: CGRect
        var id: String { session.id }
    }

    var axisStart: Date
    var axisEnd: Date
    var hours: Int
    /// The instant at the timetable's leading edge when it opens.
    var opensAt: Date
    var size: CGSize
    var lanes: [Lane]
    var cards: [Card]
    private var metrics: Metrics

    /// `sessions`: one day's, as the filters leave them, by start; one without a start is left out.
    /// `now`: the current minute when the day is the current festival day, else nil. It changes
    /// with the environment's `now`, once a minute, so lanes move at most that often.
    ///
    /// Which lanes there are, their order, each session's lane, row and drawn length, the ruler and
    /// where the timetable opens are the Rust core's `timetable` (CONTRACT.md, "Timetables"),
    /// the rule the website and Android follow.
    init(sessions: [SessionUpsert], places: [String: PlaceUpsert], placeOrder: [String], noPlace: String,
         favorites: Set<String>?, now: Date?, timeZone: TimeZone, metrics: Metrics) {
        self.metrics = metrics
        let timed = sessions.compactMap { s in EventTime.parse(s.startsAt).map { (session: s, start: $0) } }
        let plan = Self.plan(timed, placeOrder: placeOrder, now: now, timeZone: timeZone)
        let zero = Date(timeIntervalSinceReferenceDate: 0)
        axisStart = plan.map { Self.date($0.axisStartMs) } ?? zero
        axisEnd = plan.map { Self.date($0.axisEndMs) } ?? zero.addingTimeInterval(3600)
        hours = Int((axisEnd.timeIntervalSince(axisStart) / 3600).rounded())
        opensAt = plan.map { Self.date($0.opensAtMs) } ?? axisStart

        var lanes: [Lane] = []
        var cards: [Card] = []
        var y = metrics.ruler + 6
        for (index, lane) in (plan?.lanes ?? []).enumerated() {
            let held = timed.indices.filter { plan?.laneOf[$0] == UInt32(index) }
            lanes.append(Lane(id: lane ?? "", name: lane.flatMap { places[$0]?.name } ?? noPlace, y: y,
                              favorites: held.count { favorites?.contains(FavoriteKey.session(timed[$0].session.id)) ?? false }))
            y += metrics.header
            for i in held {
                let a = timed[i].start
                let minutes = Double(plan?.drawnMinutes[i] ?? 45)
                let row = CGFloat(plan?.rowOf[i] ?? 0)
                let width = max(40, CGFloat(minutes) / 60 * metrics.hourWidth - 4)
                let x = metrics.leading + CGFloat(a.timeIntervalSince(axisStart) / 3600) * metrics.hourWidth
                cards.append(Card(session: timed[i].session, frame: CGRect(x: x, y: y + row * metrics.row + 4,
                                                                           width: width, height: metrics.row - 10)))
            }
            y += CGFloat(plan?.laneRows[index] ?? 1) * metrics.row + metrics.laneSpacing
        }
        self.lanes = lanes
        self.cards = cards
        size = CGSize(width: metrics.leading + CGFloat(hours) * metrics.hourWidth + metrics.trailing,
                      height: y - metrics.laneSpacing)
    }

    /// The core's timetable of the sessions; nil without one. A time zone the core does not know
    /// is read as UTC, which moves the ruler's hours at most.
    private static func plan(_ timed: [(session: SessionUpsert, start: Date)], placeOrder: [String], now: Date?, timeZone: TimeZone) -> Timetable? {
        let sessions = timed.map {
            TimetableSession(startsAtMs: ms($0.start), endsAtMs: EventTime.parse($0.session.endsAt).map(ms), placeId: $0.session.placeId)
        }
        do {
            return try timetable(sessions: sessions, placeIds: placeOrder, timeZone: timeZone.identifier, nowMs: now.map(ms))
        } catch {
            dataLog.error("timetable: \(String(describing: error), privacy: .public)")
            return try? timetable(sessions: sessions, placeIds: placeOrder, timeZone: "UTC", nowMs: now.map(ms))
        }
    }

    private static func ms(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded()) }

    private static func date(_ ms: Int64) -> Date { Date(timeIntervalSince1970: Double(ms) / 1000) }

    func x(hours: Double) -> CGFloat { metrics.leading + CGFloat(hours) * metrics.hourWidth }

    /// Where `date` is, or nil outside the day's hours.
    func x(of date: Date) -> CGFloat? {
        let h = date.timeIntervalSince(axisStart) / 3600
        return h >= 0 && h <= Double(hours) ? x(hours: h) : nil
    }

}

private struct VerticalLine: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.midX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        return p
    }
}

/// A session on the timetable: its title and times, its category's color at the leading edge, a heart
/// once it is a favorite. A cancelled one is dimmed, its title struck
/// through and its times led by "Cancelled". A label-only session's card opens nothing and is
/// drawn lighter: no fill, no category color, a regular title, and it does not grow under a finger.
private struct TimetableCard: View {
    let session: SessionUpsert
    let range: String
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.favorites) private var favorites
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @State private var pressing = false

    var body: some View {
        let key = FavoriteKey.session(session.id)
        let favorite = favorites?.contains(key) ?? false
        let on = EventTime.isOn(session, at: now)
        let over = EventTime.isOver(session, at: now) && event.festivalDay(of: session) == event.festivalDay(now)
        let cancelled = EventTime.isCancelled(session)
        let color = session.categoryId.flatMap { content.categories[$0]?.color }.flatMap(Color.init(hex:)) ?? theme.colors.primary
        let shape = RoundedRectangle(cornerRadius: max(4, theme.smallRadius - 1), style: .continuous)
        let marker = session.isLabelOnly
        // The page's color, not none: the hours' lines would cross the text.
        let fill = marker ? theme.colors.background : theme.colors.surface
        VStack(alignment: .leading, spacing: 2) {
            Text(session.title).font(theme.font(.subheadline, marker ? .regular : .semibold)).foregroundStyle(theme.colors.text).lineLimit(1)
                .strikethrough(cancelled)
            Text(EventTime.status(session).map { "\(t($0.rawValue)) · \(range)" } ?? range).font(theme.font(.footnote).monospacedDigit()).foregroundStyle(theme.colors.muted).lineLimit(1)
        }
        .padding(.leading, 12)
        .padding(.trailing, favorite ? 27 : 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        // The title slides inside the card, so it stays readable while the card is partly out of sight.
        .visualEffect { view, proxy in
            let hidden = -proxy.frame(in: .scrollView).minX
            return view.offset(x: min(max(hidden, 0), max(0, proxy.size.width - 140)))
        }
        .background(fill)
        .overlay(alignment: .trailing) {
            if favorite {
                Image(systemName: "heart.fill")
                    .font(.system(size: 11))
                    .foregroundStyle(theme.colors.primaryIcon)
                    .padding(.horizontal, 8)
                    .frame(maxHeight: .infinity)
                    .background(fill)
                    .transition(.opacity)
                    .accessibilityHidden(true)
            }
        }
        .overlay(alignment: .leading) { if !marker { Rectangle().fill(color).frame(width: 3.5) } }
        .clipShape(shape)
        .overlay { shape.strokeBorder(theme.colors.border, lineWidth: 1) }
        .opacity(over || cancelled ? 0.5 : 1)
        .scaleEffect(pressing && !marker && theme.motion == .full ? 1.03 : 1)
        .animation(theme.animation(.spring(duration: 0.25)), value: pressing)
        .animation(theme.animation(.spring(duration: 0.3)), value: favorite)
        .contentShape(.rect)
        .onTapGesture { if let route = Route.opening(session) { actions.navigate(route) } }
        .onLongPressGesture(minimumDuration: 0.3) {
            favorites?.toggle(key)
        } onPressingChanged: { pressing = $0 }
        .sensoryFeedback(.impact, trigger: favorite)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(SessionMeta.spoken(session, content: content, showPlace: true, timeZone: timeZone, strings: t, on: on))
        .accessibilityAddTraits(Route.opening(session) == nil ? [] : .isButton)
        .accessibilityAction { if let route = Route.opening(session) { actions.navigate(route) } }
        .favoriteAccessibilityAction(key)
        .accessibilityIdentifier("session.\(session.id)")
    }
}
