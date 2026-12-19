import SafariServices
import SwiftUI

/// A block's heading.
struct BlockHeading: View {
    let text: String?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset

    var body: some View {
        if let text, !text.isEmpty {
            Text(text)
                .font(theme.font(.title2, .bold))
                .foregroundStyle(theme.colors.text)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, inset)
                .accessibilityAddTraits(.isHeader)
        }
    }
}

/// A group's heading inside a block: a day, a place, a tier.
struct GroupHeading: View {
    let text: String
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Text(text)
            .font(theme.font(.subheadline, .heavy))
            .foregroundStyle(theme.colors.primaryText)
            .textCase(.uppercase)
            .tracking(0.4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The theme's surface, radius and a hairline. The shadow is the surface's own: what the card
/// holds (rows that come and go, pictures that fade in, a row pressed) is not drawn again for it.
struct CardBackground: ViewModifier {
    @Environment(\.odeonTheme) private var theme
    var elevated = true

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: theme.radius, style: .continuous)
        content
            .background {
                if elevated && theme.colorScheme == .light {
                    shape.fill(theme.colors.surface).shadow(color: .black.opacity(0.05), radius: 10, y: 4)
                } else {
                    shape.fill(theme.colors.surface)
                }
            }
            .overlay(shape.strokeBorder(theme.colors.border.opacity(0.7), lineWidth: 1))
    }
}

extension View {
    func odeonCard(elevated: Bool = true) -> some View { modifier(CardBackground(elevated: elevated)) }
}

/// Cards in columns, each as tall as the tallest of its row. A card fills its cell: a flexible
/// height (`maxHeight: .infinity`) inside its background.
struct CardGrid<Item, ID: Hashable, Cell: View>: View {
    let items: [Item]
    let id: KeyPath<Item, ID>
    var columns = 2
    var spacing: CGFloat = 12
    @ViewBuilder var cell: (Item) -> Cell

    var body: some View {
        let rows = stride(from: 0, to: items.count, by: max(1, columns)).map { Array(items[$0..<min($0 + max(1, columns), items.count)]) }
        LazyVStack(spacing: spacing) {
            ForEach(rows.indices, id: \.self) { r in
                HStack(alignment: .top, spacing: spacing) {
                    ForEach(rows[r], id: id) { cell($0).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top) }
                    // A last row that is short keeps the columns' width.
                    ForEach(0..<(max(1, columns) - rows[r].count), id: \.self) { _ in Color.clear.frame(maxWidth: .infinity).frame(height: 0) }
                }
                // The row is as tall as its tallest card, and proposes that height to the others.
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// Press feedback for tappable cards and rows; none when motion is off.
struct PressableStyle: ButtonStyle {
    @Environment(\.odeonTheme) private var theme

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(.rect)
            .scaleEffect(configuration.isPressed && theme.motion == .full ? 0.98 : 1)
            .opacity(configuration.isPressed ? 0.8 : 1)
            .animation(theme.animation(.spring(duration: 0.2)), value: configuration.isPressed)
    }
}

/// A separator between rows of a card.
struct RowDivider: View {
    var leading: CGFloat = 16
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Rectangle().fill(theme.colors.border.opacity(0.8)).frame(height: 1)
            .padding(.leading, leading)
    }
}

/// A heart bound to the favorites. Hidden without them in the environment.
struct FavoriteButton: View {
    let itemId: String
    var onImage = false
    @Environment(\.favorites) private var favorites
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        if let favorites {
            let on = favorites.contains(itemId)
            Button { favorites.toggle(itemId) } label: {
                Image(systemName: on ? "heart.fill" : "heart")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(on ? theme.colors.primaryIcon : (onImage ? .white : theme.colors.muted))
                    .contentTransition(.symbolEffect(.replace))
                    .frame(width: 36, height: 36)
                    .background { if onImage { Circle().fill(.black.opacity(0.3)) } }
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .sensoryFeedback(.selection, trigger: on)
            .accessibilityLabel(on ? t("app.favorite.remove") : t("app.favorite.add"))
            .accessibilityIdentifier("favorite.\(itemId)")
        }
    }
}

/// For a row that is one button to VoiceOver: its heart as a custom action on the row.
struct FavoriteAccessibilityAction: ViewModifier {
    let itemId: String
    @Environment(\.favorites) private var favorites
    @Environment(\.strings) private var t

    func body(content: Content) -> some View {
        if let favorites {
            let on = favorites.contains(itemId)
            content.accessibilityAction(named: on ? t("app.favorite.remove") : t("app.favorite.add")) { favorites.toggle(itemId) }
        } else {
            content
        }
    }
}

extension View {
    func favoriteAccessibilityAction(_ itemId: String) -> some View { modifier(FavoriteAccessibilityAction(itemId: itemId)) }
}

/// Chips of a choice of one at a time (the map's browse sheet, a schedule's seasons): one clears
/// it. Fewer than two options render none. A list's visitor filters are `FilterControls`.
struct FilterChips: View {
    struct Option: Hashable {
        var value: String
        var label: String
    }

    let options: [Option]
    @Binding var picked: String?
    var accessibilityLabel: String
    /// A first chip that clears the pick.
    var showsAll = true
    /// Its label; nil is "All" of the filters.
    var allLabel: String?
    /// Drawn with one option: a season beside sessions in none.
    var showsOne = false
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.blockInset) private var inset

    var body: some View {
        if options.count > (showsOne ? 0 : 1) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    if showsAll { chip(nil, allLabel ?? t("app.filter.all")) }
                    ForEach(options, id: \.self) { chip($0.value, $0.label) }
                }
                .padding(.horizontal, inset)
            }
            .scrollClipDisabled()
            .flatScrollEdge()
            .accessibilityElement(children: .contain)
            .accessibilityLabel(accessibilityLabel)
        }
    }

    private func chip(_ value: String?, _ label: String) -> some View {
        let on = picked == value
        return Button {
            withAnimation(theme.animation()) { picked = value }
        } label: {
            Text(label)
                .font(theme.font(.subheadline, .semibold))
                .lineLimit(1)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .foregroundStyle(on ? theme.colors.onPrimary : theme.colors.text)
                .background(on ? theme.colors.primary : theme.colors.subtleFill, in: .capsule)
                .overlay(Capsule().strokeBorder(on ? .clear : theme.colors.border, lineWidth: 1))
                .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A block's search box: a magnifying glass, the field, and a button that clears it.
struct SearchField: View {
    let placeholder: String
    @Binding var text: String
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.blockInset) private var inset

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(theme.colors.muted).accessibilityHidden(true)
            TextField(placeholder, text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(theme.colors.muted) }
                    .buttonStyle(.plain)
                    .accessibilityLabel(t("app.search.clear"))
                    .accessibilityIdentifier("search.clear")
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .background(theme.colors.subtleFill, in: .rect(cornerRadius: theme.smallRadius, style: .continuous))
        .padding(.horizontal, inset)
    }
}

/// The system's prominent button filled with the theme's primary colour, its label in `onPrimary`:
/// a fill keeps the colour, where the inherited tint is the primary text foreground.
struct PrimaryProminentButton: ViewModifier {
    @Environment(\.odeonTheme) private var theme

    func body(content: Content) -> some View {
        content
            .buttonStyle(.borderedProminent)
            .tint(theme.colors.primary)
            .foregroundStyle(theme.colors.onPrimary)
    }
}

extension View {
    func primaryProminentButton() -> some View { modifier(PrimaryProminentButton()) }
}

/// A small capsule label: "Live now", "Pinned", a category. Tinted, its text in `color` over a tint
/// of it, so `color` is a foreground (`primaryText`, `accentText`); filled in the theme's primary
/// colour with `onPrimary` text; or outlined, in `muted` with no fill, for what is over, as "Sold
/// out" (`muted` over a tint of itself is under 4.5:1 on some surfaces).
struct Badge: View {
    private enum Style { case tinted(Color), filled, outlined }
    let text: String
    private let style: Style
    @Environment(\.odeonTheme) private var theme

    /// A tinted badge in `color`.
    init(text: String, color: Color) {
        self.text = text
        style = .tinted(color)
    }

    /// A badge filled in the primary colour.
    init(filled text: String) {
        self.text = text
        style = .filled
    }

    /// A badge in `muted`, outlined.
    init(outlined text: String) {
        self.text = text
        style = .outlined
    }

    var body: some View {
        let label = Text(text)
            .font(theme.font(.caption, .bold))
            .lineLimit(1)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
        switch style {
        case .tinted(let color):
            label.foregroundStyle(color).background(color.opacity(0.14), in: .capsule)
        case .filled:
            label.foregroundStyle(theme.colors.onPrimary).background(theme.colors.primary, in: .capsule)
        case .outlined:
            label.foregroundStyle(theme.colors.muted).overlay(Capsule().strokeBorder(theme.colors.border, lineWidth: 1))
        }
    }
}

/// Nothing to show, on a screen or in a block: an icon, a headline, what to do about it and, when
/// there is one, a button that does it. Every empty state of the app uses it.
struct EmptyStateView<Actions: View>: View {
    let systemImage: String
    let title: String
    var message: String?
    @ViewBuilder var actions: () -> Actions
    @Environment(\.odeonTheme) private var theme

    init(systemImage: String, title: String, message: String? = nil, @ViewBuilder actions: @escaping () -> Actions) {
        self.systemImage = systemImage
        self.title = title
        self.message = message
        self.actions = actions
    }

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: systemImage).font(.title2).foregroundStyle(theme.colors.primaryIcon)
                .padding(.bottom, 2)
                .accessibilityHidden(true)
            Text(title).font(theme.font(.headline)).foregroundStyle(theme.colors.text)
                .accessibilityAddTraits(.isHeader)
            if let message, !message.isEmpty {
                Text(message).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            }
            actions()
                .font(theme.font(.subheadline, .semibold))
                .foregroundStyle(theme.colors.primaryText)
                .frame(minHeight: 44)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.vertical, 24)
    }
}

extension EmptyStateView where Actions == EmptyView {
    init(systemImage: String, title: String, message: String? = nil) {
        self.init(systemImage: systemImage, title: title, message: message) { EmptyView() }
    }
}

// MARK: Grouped rows

extension EnvironmentValues {
    /// Inside a `groupedPage`: a `RowGroup` is drawn on the raised surface.
    @Entry var isGroupedPage = false
}

/// The background of a list of settings, as the system's own: the theme's surface, with each
/// `RowGroup` on the raised surface.
private struct GroupedPage: ViewModifier {
    @Environment(\.odeonTheme) private var theme

    func body(content: Content) -> some View {
        content
            .background(theme.colors.surface.ignoresSafeArea())
            .environment(\.isGroupedPage, true)
    }
}

extension View {
    func groupedPage() -> some View { modifier(GroupedPage()) }
}

/// The card of a `RowGroup`. On a `groupedPage` it stands out from the theme's surface behind it: on
/// the raised surface, else (a theme whose raised surface is its surface) on the background, with
/// a hairline only where that is the surface too. Elsewhere a card on the theme's surface.
private struct RowGroupBackground: ViewModifier {
    @Environment(\.odeonTheme) private var theme
    @Environment(\.isGroupedPage) private var grouped

    func body(content: Content) -> some View {
        if grouped {
            let colors = theme.colors
            let fill = colors.surfaceRaised != colors.surface ? colors.surfaceRaised : colors.background
            content
                .background(fill, in: .rect(cornerRadius: theme.radius, style: .continuous))
                .overlay {
                    if fill == colors.surface {
                        RoundedRectangle(cornerRadius: theme.radius, style: .continuous).strokeBorder(colors.border.opacity(0.7), lineWidth: 1)
                    }
                }
        } else {
            content.odeonCard(elevated: false)
        }
    }
}

/// A group of rows, like the More tab's and the settings': a header above the card and a footer
/// below it, outside, and a separator between rows. On a `groupedPage` the card is on the raised
/// surface, elsewhere on the theme's surface.
struct RowGroup<Content: View>: View {
    var header: String?
    var footer: String?
    /// Where separators start: past a row's icon when its rows have one.
    var dividerInset: CGFloat = 16
    @ViewBuilder var content: Content
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            if let header, !header.isEmpty {
                Text(header)
                    .font(theme.font(.footnote, .semibold))
                    .foregroundStyle(theme.colors.muted)
                    .textCase(.uppercase)
                    .tracking(0.3)
                    .padding(.horizontal, theme.margin + 16)
                    .accessibilityAddTraits(.isHeader)
            }
            VStack(spacing: 0) {
                Group(subviews: content) { rows in
                    ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                        row
                        if i < rows.count - 1 { RowDivider(leading: dividerInset) }
                    }
                }
            }
            // A pressed row's highlight keeps to the card's corners.
            .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
            .modifier(RowGroupBackground())
            .padding(.horizontal, theme.margin)
            if let footer, !footer.isEmpty {
                Text(footer)
                    .font(theme.font(.footnote))
                    .foregroundStyle(theme.colors.muted)
                    .padding(.horizontal, theme.margin + 16)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Press feedback for a row of a `RowGroup`: the row highlights, as a list's does.
struct RowButtonStyle: ButtonStyle {
    @Environment(\.odeonTheme) private var theme

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(.rect)
            .background(configuration.isPressed ? theme.colors.text.opacity(0.08) : .clear)
    }
}

/// A row's leading icon: the glyph alone in the text color, centered in a column of one width so
/// titles line up. It takes no color from the brand, so it reads the same on every theme.
struct RowIcon: View {
    let systemImage: String
    @Environment(\.odeonTheme) private var theme
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = RowIcon.width

    var body: some View {
        Image(systemName: systemImage)
            .font(.title3)
            .foregroundStyle(theme.colors.text)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }

    private static let width: CGFloat = 28

    /// The separator inset of rows with an icon: the title's leading edge.
    static let dividerInset: CGFloat = 16 + width + 14
}

/// A row of a `RowGroup`: an optional icon, a title (and a line under it), and what is on the
/// trailing side (a value, a menu, a checkmark, a chevron). Title and trailing side share one
/// line when both fit whole, measured; otherwise the trailing side goes under the title, on its
/// leading edge, and the row grows with it. A chevron never goes under: the texts wrap beside it.
struct GroupRow<Trailing: View>: View {
    let title: String
    var subtitle: String?
    var systemImage: String?
    var titleColor: Color?
    @ViewBuilder var trailing: () -> Trailing
    @Environment(\.odeonTheme) private var theme

    init(_ title: String, subtitle: String? = nil, systemImage: String? = nil, titleColor: Color? = nil, @ViewBuilder trailing: @escaping () -> Trailing) {
        self.title = title
        self.subtitle = subtitle
        self.systemImage = systemImage
        self.titleColor = titleColor
        self.trailing = trailing
    }

    var body: some View {
        HStack(spacing: 14) {
            if let systemImage { RowIcon(systemImage: systemImage) }
            if Trailing.self == RowChevron.self {
                // A chevron stays on the row's trailing edge; the texts wrap beside it.
                HStack(spacing: 12) {
                    texts.frame(maxWidth: .infinity, alignment: .leading)
                    trailing()
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    // One line: both at their full single-line width.
                    HStack(spacing: 12) {
                        texts.fixedSize(horizontal: true, vertical: false)
                        Spacer(minLength: 8)
                        trailing().fixedSize()
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        texts
                        trailing().fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .frame(minHeight: 48)
        .contentShape(.rect)
    }

    private var texts: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(theme.font(.body)).foregroundStyle(titleColor ?? theme.colors.text)
            if let subtitle, !subtitle.isEmpty {
                Text(subtitle).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
    }
}

extension GroupRow where Trailing == EmptyView {
    init(_ title: String, subtitle: String? = nil, systemImage: String? = nil, titleColor: Color? = nil) {
        self.init(title, subtitle: subtitle, systemImage: systemImage, titleColor: titleColor) { EmptyView() }
    }
}

/// A `GroupRow`'s value on the trailing side.
struct RowValue: View {
    let text: String
    @Environment(\.odeonTheme) private var theme

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(theme.font(.body)).foregroundStyle(theme.colors.muted)
    }
}

/// A `GroupRow`'s chevron: the row opens a screen.
struct RowChevron: View {
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(theme.colors.muted)
            .accessibilityHidden(true)
    }
}

/// The in-app browser, in the app's colours: its bars on the app's ground, its buttons in the
/// primary colour as text, light or dark as the app's palette is whatever the phone's setting.
/// Shown in a sheet (`.sheet`), as a form's page is.
struct SafariView: UIViewControllerRepresentable {
    let url: URL
    var tint: UIColor?
    var bar: UIColor?
    var style: UIUserInterfaceStyle = .unspecified

    init(url: URL, tint: UIColor? = nil, bar: UIColor? = nil, style: UIUserInterfaceStyle = .unspecified) {
        self.url = url
        self.tint = tint
        self.bar = bar
        self.style = style
    }

    init(url: URL, theme: ThemeTokens) {
        self.init(url: url, tint: UIColor(theme.colors.primaryText), bar: UIColor(theme.colors.background),
                  style: theme.colorScheme == .dark ? .dark : .light)
    }

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let c = SFSafariViewController(url: url)
        c.preferredControlTintColor = tint
        c.preferredBarTintColor = bar
        c.overrideUserInterfaceStyle = style
        c.dismissButtonStyle = .close
        return c
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
