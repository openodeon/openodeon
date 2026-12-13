import SwiftUI

/// The days of a schedule, side by side: the weekday over the date ("Today" on the current day),
/// a line under the picked one, and the number of favorites on each day.
struct ScheduleDayPicker: View {
    let days: [String]
    let today: String
    let favoriteCounts: [String: Int]
    @Binding var selection: String
    /// The year day labels leave out (`EventInfo.labelYear`).
    var labelYear: Int?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(days, id: \.self) { dayButton($0) }
                }
                .padding(.horizontal, max(0, inset - 6))
                // Room inside the scroll view's clip for the favorite counts, which sit above the days.
                .padding(.top, 4)
            }
            .flatScrollEdge()
            .onAppear { proxy.scrollTo(selection, anchor: .center) }
            .onChange(of: selection) { _, day in
                withAnimation(theme.animation()) { proxy.scrollTo(day, anchor: .center) }
            }
        }
        .sensoryFeedback(.selection, trigger: selection)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(t("app.schedule.days"))
    }

    private func dayButton(_ day: String) -> some View {
        let on = day == selection
        let count = favoriteCounts[day] ?? 0
        return Button {
            selection = day
        } label: {
            VStack(spacing: 1) {
                Text(EventTime.weekday(day, locale: t.locale))
                    .font(theme.font(.headline, on ? .semibold : .regular))
                Text(day == today ? t("app.schedule.today") : EventTime.monthDay(day, locale: t.locale))
                    .font(theme.font(.footnote, on ? .semibold : .regular))
                Capsule()
                    .fill(on ? theme.colors.primaryIcon : .clear)
                    .frame(height: 2)
                    .padding(.top, 3)
            }
            .lineLimit(1)
            .foregroundStyle(on ? theme.colors.text : theme.colors.muted)
            .padding(.horizontal, 6)
            .frame(minWidth: 56, minHeight: 50)
            .overlay(alignment: .topTrailing) {
                if count > 0 { FavoriteCountBadge(count: count, size: 18).offset(x: 7, y: -4) }
            }
            .contentShape(.rect)
            .animation(theme.animation(), value: on)
        }
        .buttonStyle(.plain)
        .id(day)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(EventTime.dayLabel(day, locale: t.locale, year: labelYear))
        .accessibilityValue(count > 0 ? t.plural("app.schedule.favorites.count", count) : "")
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("schedule.day.\(day)")
    }
}

/// A heart with a number in it: the favorites on a day or in a place.
struct FavoriteCountBadge: View {
    let count: Int
    var size: CGFloat = 20
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        let label = count > 9 ? "9+" : String(count)
        let fontSize = size * (count > 9 ? 0.4 : 0.48)
        let text = Text(verbatim: label)
            .font(.system(size: fontSize, weight: .heavy, design: .rounded))
            .foregroundStyle(theme.colors.onPrimary)
        Image(systemName: "heart.fill")
            .font(.system(size: size))
            .foregroundStyle(theme.colors.primary)
            .overlay {
                // Placed by the ink of its glyphs, not by their line box: a "1" and a "9+" would
                // otherwise sit off the middle, each by its own amount. A little above the middle
                // of the heart, where it is widest.
                Canvas { context, area in
                    let resolved = context.resolve(text)
                    let ink = Self.ink(label, fontSize)
                    let origin = CGPoint(
                        x: area.width / 2 - ink.midX,
                        y: area.height / 2 - size * 0.05 + ink.midY - resolved.firstBaseline(in: area)
                    )
                    context.draw(resolved, at: origin, anchor: .topLeading)
                }
            }
            .accessibilityHidden(true)
    }

    /// What the glyphs of a label cover, from the start of its baseline, y upward.
    private static func ink(_ label: String, _ fontSize: CGFloat) -> CGRect {
        let system = UIFont.systemFont(ofSize: fontSize, weight: .heavy)
        let font = system.fontDescriptor.withDesign(.rounded).map { UIFont(descriptor: $0, size: fontSize) } ?? system
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: label, attributes: [.font: font]))
        return CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
    }
}

/// Shows only the favorites. Hidden without them in the environment.
struct FavoritesOnlyButton: View {
    let filters: ScheduleFilters
    @Environment(\.favorites) private var favorites
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        if favorites != nil {
            let on = filters.favoritesOnly
            Button {
                withAnimation(theme.animation()) { filters.favoritesOnly.toggle() }
            } label: {
                Image(systemName: on ? "heart.fill" : "heart")
                    .foregroundStyle(on ? theme.colors.primaryIcon : theme.colors.text)
                    .contentTransition(.symbolEffect(.replace))
            }
            .sensoryFeedback(.selection, trigger: on)
            .accessibilityLabel(t("app.schedule.favorites.only"))
            .accessibilityAddTraits(on ? .isSelected : [])
            .accessibilityIdentifier("schedule.favoritesOnly")
        }
    }
}

/// Switches a timetable between its grid and a list of the day. Shows the one a tap leads to.
struct ScheduleModeButton: View {
    let filters: ScheduleFilters
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        let next: ScheduleMode = filters.mode == .grid ? .list : .grid
        Button {
            withAnimation(theme.animation()) { filters.mode = next }
        } label: {
            // The same width for both symbols, so the buttons beside it do not move.
            Image(systemName: next == .grid ? "rectangle.split.3x1" : "list.bullet")
                .foregroundStyle(theme.colors.text)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 22)
        }
        .sensoryFeedback(.impact(weight: .light), trigger: filters.mode)
        .accessibilityLabel(next == .grid ? t("app.schedule.view.grid") : t("app.schedule.view.list"))
        .accessibilityIdentifier("schedule.mode")
    }
}

/// A round icon button inside a block, where no navigation bar draws it.
struct InlineIconButtonStyle: ButtonStyle {
    @Environment(\.odeonTheme) private var theme

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .semibold))
            .frame(width: 36, height: 36)
            .background(theme.colors.subtleFill, in: .circle)
            .overlay(Circle().strokeBorder(theme.colors.border, lineWidth: 1))
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}
