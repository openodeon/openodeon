import OpenodeonCore
import SwiftUI

// MARK: Shared pieces

/// The coordinate space of a detail screen's column, where its heading reports its bottom edge.
private let detailColumn = "detail.column"

private extension EnvironmentValues {
    /// Where a detail screen's heading ends, in its column; the heading writes it.
    @Entry var detailHeadingBottom: Binding<CGFloat>? = nil
    /// The height of the bars over the top of a detail screen's column, which a photo header fills.
    @Entry var detailTopInset: CGFloat = 0
}

private extension View {
    /// The screen's large heading: the bar shows the title once this has scrolled under it.
    func detailHeading() -> some View { modifier(DetailHeading()) }
}

private struct DetailHeading: ViewModifier {
    @Environment(\.detailHeadingBottom) private var bottom

    func body(content: Content) -> some View {
        content.onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(detailColumn)).maxY } action: { bottom?.wrappedValue = $0 }
    }
}

/// A detail screen's scrolling column on the theme's background. The bar is clear and its title
/// empty while the page's own heading is in view; the title and the bar's background fade in
/// together once that heading has scrolled under the bar, as a large title does. `share`: what the
/// item sends, from a button at the bar's trailing end. `promo`: the screen's promo slot, which
/// `DetailPromo` shows.
private struct DetailScroll<Content: View>: View {
    let title: String
    var share: DetailShare?
    var promo: PromoRequest?
    @ViewBuilder let content: () -> Content
    @Environment(\.odeonTheme) private var theme
    @State private var headingBottom: CGFloat = 0
    @State private var showsTitle = false
    @State private var promos = PromoBoard()
    @Environment(\.detailBarShown) private var barShown
    @Environment(\.strings) private var t

    var body: some View {
        let headingBottom = self.headingBottom
        GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: theme.spacing(20)) { content() }
                    .padding(.bottom, 32)
                    .coordinateSpace(.named(detailColumn))
                    .readableWidth()
            }
            .scrollIndicators(.hidden)
            .environment(\.detailTopInset, geo.safeAreaInsets.top)
        }
        .environment(\.detailHeadingBottom, $headingBottom)
        .impressionScope()
        .promoScreen(promos, order: promo == nil ? [] : [PromoBoard.detail], fixed: promo.map { [PromoBoard.detail: $0] } ?? [:])
        // How far the column has moved up under the bar, against where the heading ends.
        .onScrollGeometryChange(for: Bool.self) { g in
            headingBottom > 0 && g.contentOffset.y + g.contentInsets.top >= headingBottom
        } action: { _, past in
            withAnimation(theme.animation(.easeOut(duration: 0.2))) {
                showsTitle = past
                barShown?.wrappedValue = past
            }
        }
        .background(theme.colors.background.ignoresSafeArea())
        // The title stays set for the back button of what is pushed next; the principal item
        // draws it in the bar.
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                BarTheme { bar in
                    Text(title).font(bar.font(.headline)).foregroundStyle(theme.colors.text).lineLimit(1)
                        .opacity(showsTitle ? 1 : 0)
                        .accessibilityHidden(!showsTitle)
                        .accessibilityAddTraits(.isHeader)
                }
            }
            .hidingSharedBackground()
            if let share {
                ToolbarItem(placement: .topBarTrailing) {
                    Group {
                        if let link = share.appLink { ShareLink(item: link, subject: Text(share.text), message: Text(share.text)) { shareIcon } }
                        else if let url = share.url { ShareLink(item: url, subject: Text(share.text)) { shareIcon } }
                        else { ShareLink(item: share.text) { shareIcon } }
                    }
                    .accessibilityLabel(t("app.share"))
                    .accessibilityIdentifier("detail.share")
                    .barItemFont()
                }
            }
        }
    }

    private var shareIcon: some View { Image(systemName: "square.and.arrow.up") }
}

/// What a detail screen's share button sends: the item's app link when the build has link hosts
/// or the draft gives one, else `url`, else the text alone.
private struct DetailShare {
    var text: String
    var url: URL?
    /// The item's app link: `WebLinks.url` of the item's target (`ResolvedContent.shareLinks`).
    var appLink: URL?
}

private struct SectionTitle: View {
    let text: String
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Text(text).font(theme.font(.title3, .bold)).foregroundStyle(theme.colors.text)
            .padding(.horizontal, theme.margin)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The favorite toggle of a detail screen, across its whole width. Share is in the bar
/// (`DetailScroll`).
private struct FavoriteAction: View {
    let itemId: String
    @Environment(\.favorites) private var favorites
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        if let favorites {
            let on = favorites.contains(itemId)
            Button { favorites.toggle(itemId) } label: {
                Label(on ? t("app.favorite.remove") : t("app.favorite.add"), systemImage: on ? "heart.fill" : "heart")
                    .font(theme.font(.headline))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .foregroundStyle(on ? theme.colors.onPrimary : theme.colors.primaryText)
                    .background(on ? theme.colors.primary : theme.colors.primaryText.opacity(0.12), in: .rect(cornerRadius: theme.smallRadius + 4, style: .continuous))
            }
            .buttonStyle(PressableStyle())
            .sensoryFeedback(.selection, trigger: on)
            .accessibilityIdentifier("detail.favorite")
            .padding(.horizontal, theme.margin)
        }
    }
}

/// An item's links (website, tickets, socials) and details (label and value). A link starts with
/// the logo of its site, else with the icon of its kind.
private struct LinksAndDetails: View {
    let links: [Link]?
    let details: [Detail]?
    /// A link was tapped.
    var onOpen: () -> Void = {}
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t

    var body: some View {
        let links = (links ?? []).filter { URL(string: $0.url)?.scheme?.hasPrefix("http") ?? false }
        if let details, !details.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(details.enumerated()), id: \.offset) { i, d in
                    HStack(alignment: .firstTextBaseline) {
                        Text(d.label).foregroundStyle(theme.colors.muted)
                        Spacer(minLength: 12)
                        Text(d.value).foregroundStyle(theme.colors.text).multilineTextAlignment(.trailing)
                    }
                    .font(theme.font(.subheadline))
                    .padding(14)
                    .accessibilityElement(children: .combine)
                    if i < details.count - 1 { RowDivider() }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
        if !links.isEmpty {
            SectionTitle(text: t("app.detail.links"))
            VStack(spacing: 0) {
                ForEach(Array(links.enumerated()), id: \.offset) { i, l in
                    Button {
                        guard let u = URL(string: l.url) else { return }
                        onOpen()
                        actions.browse(u)
                    } label: {
                        HStack(spacing: 12) {
                            LinkLogo(url: l.url) {
                                Image(systemName: icon(l.kind)).foregroundStyle(theme.colors.primaryIcon)
                            }
                            Text(l.label.flatMap { $0.isEmpty ? nil : $0 } ?? URL(string: l.url)?.host() ?? l.url)
                                .foregroundStyle(theme.colors.text).multilineTextAlignment(.leading)
                            Spacer()
                            Image(systemName: "arrow.up.forward").font(.footnote.weight(.semibold)).foregroundStyle(theme.colors.muted)
                                .accessibilityHidden(true)
                        }
                        .padding(14)
                    }
                    .buttonStyle(PressableStyle())
                    if i < links.count - 1 { RowDivider(leading: 50) }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
    }

    private func icon(_ k: LinkKind) -> String {
        switch k {
        case .tickets: "ticket"
        case .video: "play.rectangle"
        case .music: "music.note"
        case .social: "at"
        default: "globe"
        }
    }
}

/// A full-bleed picture with a title over it, at the top of a detail screen: it reaches up behind
/// the navigation bar and the status bar to the top of the screen. Pulled down past the top, the
/// picture grows from its bottom edge to fill what the pull opens, so the page's background never
/// shows above it.
private struct PhotoHeader: View {
    let mediaId: String?
    let seed: String
    let title: String
    var placeholder: String = ""
    var eyebrow: String?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.detailTopInset) private var topInset

    var body: some View {
        Color.clear
            .frame(maxWidth: .infinity)
            .frame(height: 300 + topInset)
            .background {
                MediaImage(mediaId: mediaId, seed: seed) {
                    Text(placeholder).font(theme.font(size: 64, weight: .heavy, design: .rounded, .display)).foregroundStyle(.white.opacity(0.95))
                        .padding(.top, topInset)
                }
                .overlay {
                    LinearGradient(stops: [.init(color: .clear, location: 0.45), .init(color: .black.opacity(0.7), location: 1)], startPoint: .top, endPoint: .bottom)
                        .allowsHitTesting(false)
                }
                .clipped()
                .visualEffect { [topInset] picture, geo in
                    // How far the header's top has been pulled below the top of the screen: at
                    // rest it sits the bars' height above the scroll view's own top.
                    let pulled = max(0, geo.frame(in: .scrollView(axis: .vertical)).minY + topInset)
                    return picture.scaleEffect(geo.size.height > 0 ? (geo.size.height + pulled) / geo.size.height : 1, anchor: .bottom)
                }
            }
            .overlay(alignment: .bottomLeading) {
                VStack(alignment: .leading, spacing: 6) {
                    if let eyebrow, !eyebrow.isEmpty {
                        Text(eyebrow).font(theme.font(.caption, .heavy)).textCase(.uppercase).tracking(0.8)
                            .padding(.horizontal, 10).padding(.vertical, 4)
                            .background(theme.colors.primary, in: .capsule)
                            .foregroundStyle(theme.colors.onPrimary)
                    }
                    Text(title).font(theme.font(.largeTitle, .heavy)).foregroundStyle(.white)
                        .lineLimit(3).minimumScaleFactor(0.6)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("detail.title")
                        .detailHeading()
                }
                .padding(20)
            }
            .padding(.top, -topInset)
    }
}

// MARK: Session

struct SessionDetailView: View {
    let sessionId: String
    @Environment(\.stats) private var stats

    var body: some View {
        DetailLoader(route: .session(sessionId)) { (d: DetailData.Session) in
            // Reached by its id alone (a link, a notification) while its participant's screen
            // stands for it: that screen is the one drawn.
            if let id = d.session.standInParticipantId, d.headliners.count == 1 {
                ParticipantDetailView(participantId: id)
            } else {
                // A session of another edition the snapshot lists is drawn in it: its place, its
                // participants and its times are that edition's.
                EditionScoped(edition: d.edition, orShown: true) { SessionDetailBody(d: d) }
                    .onAppear { stats?.view(.session, sessionId) }
            }
        }
    }
}

/// A session's screen: what is on (its first activity's picture, title, type, length and
/// description; else the session's derived title and picture), then this session's slot (its
/// time, place, label, state, minimum age, category and tags, admission and tickets), its
/// activities when it has several, its participants (headliners, then support; naming nobody, its
/// first activity's by role), and the other times of its first activity.
struct SessionDetailBody: View {
    let d: DetailData.Session
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.strings) private var t

    var body: some View {
        let s = d.session
        // What is on names the screen: its first activity, else the session's derived title.
        let title = d.activity?.title ?? s.title
        let facts = self.facts
        DetailScroll(title: title, share: DetailShare(text: "\(title) · \(when(s))", appLink: content.shareLinks?.url(.entity(entity: "session", id: s.id))), promo: d.promo) {
                if s.imageId != nil { PhotoHeader(mediaId: s.imageId, seed: s.id, title: title, eyebrow: d.type?.name) }
                VStack(alignment: .leading, spacing: 10) {
                    if s.imageId == nil {
                        if let type = d.type?.name {
                            Text(type).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.primaryText)
                        }
                        Text(title).font(theme.font(.title, .heavy)).foregroundStyle(theme.colors.text)
                            .strikethrough(EventTime.isCancelled(s))
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("detail.title")
                            .detailHeading()
                    }
                    if !facts.isEmpty {
                        Text(facts.joined(separator: " · ")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                    }
                }
                .padding(.horizontal, theme.margin)
                .padding(.top, s.imageId == nil ? 8 : 0)
                slot(s)
                SessionTickets(session: s)
                SessionTicketsSection(sessionId: s.id)
                FavoriteAction(itemId: FavoriteKey.session(s.id))
                DetailPromo(slot: .session)
                if let place = s.placeId.flatMap({ content.places[$0] }) {
                    VStack(spacing: 0) { PlaceRow(place: place) }.odeonCard().padding(.horizontal, theme.margin)
                }
                if let desc = d.activity?.description, !desc.isEmpty {
                    MarkdownText(markdown: desc).padding(.horizontal, theme.margin)
                }
                if d.activities.count > 1 {
                    SectionTitle(text: event.activityNamePlural ?? t("app.activity.plural"))
                    VStack(spacing: 0) {
                        ForEach(Array(d.activities.enumerated()), id: \.element.id) { i, a in
                            ActivityRow(activity: a, subtitle: activityLine(a))
                            if i < d.activities.count - 1 { RowDivider(leading: 76) }
                        }
                    }
                    .odeonCard()
                    .padding(.horizontal, theme.margin)
                }
                people(t("app.session.with"), d.headliners)
                people(t("app.session.support"), d.support)
                // Naming nobody itself: who its activity names, by role.
                if d.headliners.isEmpty { CreditedSections(credited: d.credited) }
                if !d.otherTimes.isEmpty {
                    SectionTitle(text: t("app.session.otherTimes"))
                    VStack(spacing: 0) {
                        ForEach(Array(d.otherTimes.enumerated()), id: \.element.id) { i, other in
                            SessionTimeRow(session: other)
                            if i < d.otherTimes.count - 1 { RowDivider() }
                        }
                    }
                    .odeonCard()
                    .padding(.horizontal, theme.margin)
                }
                LinksAndDetails(links: (d.activity?.links ?? []) + (s.links ?? []), details: nil)
            }
            .environment(\.content, content.merging(media: d.media))
    }

    /// The first activity's type is the eyebrow; under the title its length (else the session's)
    /// and, for a session of several activities, how many.
    private var facts: [String] {
        var out: [String] = []
        if let minutes = d.activity?.durationMinutes, let length = EventTime.length(minutes: minutes, locale: t.locale) {
            out.append(length)
        } else if let length = EventTime.length(d.session, locale: t.locale) {
            out.append(length)
        }
        return out
    }

    /// This session's time, then its place, label and "with …", then its state, on now, minimum
    /// age, category and tags.
    @ViewBuilder private func slot(_ s: SessionUpsert) -> some View {
        let line = [SessionMeta.place(s, content: content, showPlace: true), s.label.flatMap { $0.isEmpty || $0 == d.activity?.title ? nil : $0 },
                    SessionMeta.with(s, content: content, strings: t)].compactMap { $0 }
        VStack(alignment: .leading, spacing: 6) {
            Text(when(s)).font(theme.font(.subheadline, .bold))
                .foregroundStyle(EventTime.parse(s.startsAt) == nil ? theme.colors.muted : theme.colors.primaryText).monospacedDigit()
            if !line.isEmpty {
                Text(line.joined(separator: " · ")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            }
            WrapLayout(spacing: 6) {
                // Sold out is said by the ticket button.
                if let status = EventTime.status(s), status != .soldOut { SessionStatusBadge(status: status) }
                if EventTime.isOn(s, at: now) { Badge(filled: t("app.schedule.live")) }
                if let age = d.minimumAge {
                    Badge(text: t("app.session.minimumAge", ("age", age.formatted(.number.locale(t.locale)))), color: theme.colors.text)
                }
                if let category = s.categoryId.flatMap({ content.categories[$0] }) {
                    Badge(text: category.name, color: category.color.flatMap(Color.init(hex:)) ?? theme.colors.accentText)
                }
                ForEach(s.tagIds?.compactMap { content.tags[$0] } ?? [], id: \.id) { Badge(text: $0.name, color: theme.colors.muted) }
            }
        }
        .padding(.horizontal, theme.margin)
    }

    @ViewBuilder private func people(_ title: String, _ list: [ParticipantUpsert]) -> some View {
        if !list.isEmpty {
            SectionTitle(text: title)
            VStack(spacing: 0) {
                ForEach(Array(list.enumerated()), id: \.element.id) { i, p in
                    ParticipantRow(participant: p)
                    if i < list.count - 1 { RowDivider(leading: 76) }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
    }

    /// An activity's row in the session: its type and length.
    private func activityLine(_ a: ActivityUpsert) -> String {
        [a.activityTypeId.flatMap { d.types[$0]?.name }, a.durationMinutes.flatMap { EventTime.length(minutes: $0, locale: t.locale) }]
            .compactMap { $0 }.joined(separator: " · ")
    }

    /// `Saturday 30 April · 21:00 – 22:30`; without a start, the day if known and that the time is
    /// to be announced.
    private func when(_ s: SessionUpsert) -> String {
        let day = event.festivalDay(of: s).map { EventTime.dayLabel($0, locale: t.locale, year: event.labelYear(at: now)) }
        let time = EventTime.parse(s.startsAt).map { AgendaRow.range($0, EventTime.parse(s.endsAt), timeZone: timeZone, locale: t.locale) }
        return [day, time ?? t("app.schedule.timeTba")].compactMap { $0 }.joined(separator: " · ")
    }
}

// MARK: Activity

struct ActivityDetailView: View {
    let activityId: String
    @Environment(\.stats) private var stats

    var body: some View {
        DetailLoader(route: .activity(activityId)) { (d: DetailData.Activity) in
            EditionScoped(edition: d.edition, orShown: true) { ActivityDetailBody(d: d) }
        }
        .onAppear { stats?.view(.activity, activityId) }
    }
}

/// An activity's screen: its type, title and picture, its length, minimum age and tags, its
/// description, its type's fields (credits among them), its participants by role, and its
/// sessions under its type's name for them, each with what else it presents, then its sessions in
/// the other editions the snapshot lists.
struct ActivityDetailBody: View {
    let d: DetailData.Activity
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.strings) private var t

    var body: some View {
        let a = d.activity
        let facts = [a.durationMinutes.flatMap { EventTime.length(minutes: $0, locale: t.locale) },
                     a.minimumAge.map { t("app.session.minimumAge", ("age", $0.formatted(.number.locale(t.locale)))) }].compactMap { $0 }
        let tags = a.tagIds?.compactMap { content.tags[$0] } ?? []
        DetailScroll(title: a.title, share: DetailShare(text: a.title, appLink: content.shareLinks?.url(.entity(entity: "activity", id: a.id))), promo: d.promo) {
            if a.imageId != nil {
                PhotoHeader(mediaId: a.imageId, seed: a.id, title: a.title, eyebrow: d.type?.name)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    if let type = d.type?.name {
                        Text(type).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.primaryText)
                    }
                    Text(a.title).font(theme.font(.title, .heavy)).foregroundStyle(theme.colors.text)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("detail.title")
                        .detailHeading()
                }
                .padding(.horizontal, theme.margin)
                .padding(.top, 8)
            }
            if !facts.isEmpty || !tags.isEmpty {
                WrapLayout(spacing: 6) {
                    if !facts.isEmpty {
                        Text(facts.joined(separator: " · ")).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.muted)
                            .padding(.trailing, 4)
                    }
                    ForEach(tags, id: \.id) { Badge(text: $0.name, color: theme.colors.muted) }
                }
                .padding(.horizontal, theme.margin)
            }
            FavoriteAction(itemId: FavoriteKey.activity(a.id))
            DetailPromo(slot: .activity)
            if let desc = a.description, !desc.isEmpty {
                MarkdownText(markdown: desc).padding(.horizontal, theme.margin)
            }
            CollectionFieldList(card: d.fields)
            CreditedSections(credited: d.participants)
            let heading = d.type?.sessionsName.flatMap { $0.isEmpty ? nil : $0 } ?? t("app.activity.sessions")
            ActivitySessionList(title: heading, sessions: d.sessions)
            ForEach(d.elsewhere) { other in
                EditionScoped(edition: other.id) { ActivitySessionList(title: heading, sessions: other.sessions) }
            }
            LinksAndDetails(links: a.links, details: nil)
        }
        .environment(\.content, content.merging(media: d.media))
    }
}

/// An activity's participants, ordered by role (`DetailData.credits`), under a heading per role
/// (its label in the type: "Director", "Speakers"), those without one under "With".
private struct CreditedSections: View {
    let credited: [DetailData.Credited]
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        let groups = Self.groups(credited)
        ForEach(groups.indices, id: \.self) { g in
            let list = groups[g].people
            SectionTitle(text: groups[g].role ?? t("app.session.with"))
            VStack(spacing: 0) {
                ForEach(Array(list.enumerated()), id: \.element.id) { i, c in
                    ParticipantRow(participant: c.participant)
                    if i < list.count - 1 { RowDivider(leading: 76) }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
    }

    /// Runs of the same role, in order.
    static func groups(_ credited: [DetailData.Credited]) -> [(role: String?, people: [DetailData.Credited])] {
        var out: [(role: String?, people: [DetailData.Credited])] = []
        for c in credited {
            if let last = out.last, last.role == c.role { out[out.count - 1].people.append(c) } else { out.append((c.role, [c])) }
        }
        return out
    }
}

/// An activity's sessions under a heading: `title` in the snapshot's edition, the edition's name in
/// another one.
private struct ActivitySessionList: View {
    let title: String
    let sessions: [DetailData.ActivitySession]
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.event) private var event

    var body: some View {
        if !sessions.isEmpty {
            SectionTitle(text: content.scopedEdition == nil ? title : (event.editionName ?? title))
            VStack(spacing: 0) {
                ForEach(Array(sessions.enumerated()), id: \.element.id) { i, s in
                    SessionTimeRow(session: s.session, presentedWith: s.presentedWith)
                    if i < sessions.count - 1 { RowDivider() }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
    }
}

/// A session's doors, price and ticket sales, then its ticket button. A session the event sells
/// itself (`sellsNatively`, with the snapshot's `ticketsUrl`) opens its sheet to choose tickets
/// (`SessionSaleSheet`, whose Continue opens the checkout holding them) until its `saleUntil`, its state of the moment from the availability endpoint
/// (else the feed's): "On sale …" before `onSaleAt`, few left, in checkouts, sold out. Any other
/// session opens its tickets link: "Sold out" in its place when sold out. Nothing once cancelled.
struct SessionTickets: View {
    let session: SessionUpsert
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.strings) private var t
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.ticketSale) private var sale
    @State private var choosing = false
    /// The checkout to open once the sheet is gone.
    @State private var opening: URL?

    var body: some View {
        let rows = facts
        if !rows.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                    HStack(spacing: 12) {
                        Image(systemName: row.icon).foregroundStyle(theme.colors.primaryIcon).frame(width: 24)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(row.text).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.text)
                            if let detail = row.detail { Text(detail).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted) }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(14)
                    .accessibilityElement(children: .combine)
                    if i < rows.count - 1 { RowDivider(leading: 50) }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
        if let button = buttonState {
            Button {
                if case .open(let url) = button { actions.browse(url) }
                if case .buy = button { choosing = true }
            } label: {
                Label(button.title(t), systemImage: "ticket")
                    .font(theme.font(.headline))
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .foregroundStyle(button.enabled ? theme.colors.onPrimary : theme.colors.muted)
                    .background(button.enabled ? theme.colors.primary : theme.colors.muted.opacity(0.14),
                                in: .rect(cornerRadius: theme.smallRadius + 4, style: .continuous))
            }
            .buttonStyle(PressableStyle())
            .disabled(!button.enabled)
            .padding(.horizontal, theme.margin)
            .accessibilityIdentifier(button.native ? "session.buy" : "detail.tickets")
            .task(id: session.id) { if native { await sale?.refreshAvailability(eventId: event.id) } }
            .sheet(isPresented: $choosing, onDismiss: {
                if let url = opening { opening = nil; actions.browse(url) }
            }) {
                SessionSaleSheet(session: session) { url in
                    opening = url
                    choosing = false
                }
                // One height, the full one, as on Android: a sheet that grew once something was
                // chosen moved the card under the finger.
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
            }
            if button.native && event.ticketsTest {
                TestModeNote().padding(.horizontal, theme.margin)
            }
        }
    }

    private struct Fact { let icon: String; let text: String; let detail: String? }

    /// The event sells it here: the checkout is known and the session sells natively, or sells in
    /// openodeon Go's test checkout (`testOnly`).
    private var native: Bool { (session.sellsNatively == true || testOnly) && Checkout.url(event.ticketsUrl) != nil }

    /// openodeon Go before sales open: the session sells in the test checkout, and its feed item
    /// still shows what it showed before (its own link, its stored state), which does not apply.
    private var testOnly: Bool { session.sellsNatively != true && event.ticketsTestSessions.contains(session.id) }

    /// Its state: the one of the moment when known, else the feed's; "coming soon" before
    /// `onSaleAt`, computed here.
    private var availability: SessionAvailability? {
        let s = session
        if testOnly { return .onSale }
        if native, let start = EventTime.parse(s.onSaleAt), start > now { return .comingSoon }
        if native, let live = sale?.state(session: s.id) { return SessionAvailability(rawValue: live) }
        if native, s.availability == .comingSoon { return .onSale }
        return s.availability
    }

    private var facts: [Fact] {
        let s = session
        var out: [Fact] = []
        if let doors = EventTime.parse(s.doorsAt) {
            out.append(Fact(icon: "door.left.hand.open", text: t("app.session.doors", ("time", EventTime.time(doors, timeZone: timeZone, locale: t.locale))), detail: nil))
        }
        var sale: String? = availability == .comingSoon
            ? EventTime.parse(s.onSaleAt).map { t("app.session.onSale", ("date", EventTime.date($0, timeZone: timeZone, locale: t.locale))) } ?? t("app.session.comingSoon")
            : nil
        if native, !EventTime.isCancelled(s) {
            switch availability {
            case .fewLeft: sale = t("app.session.fewLeft")
            case .inCheckout: sale = t("app.tickets.inCheckout")
            default: break
            }
        }
        if let price = EventTime.price(s, locale: t.locale, free: t("app.tickets.free")) {
            out.append(Fact(icon: "ticket", text: price, detail: sale))
        } else if let sale {
            out.append(Fact(icon: "ticket", text: sale, detail: nil))
        }
        return out
    }

    private enum ButtonState {
        case open(URL), buy(URL), soldOut, inCheckout, comingSoon
        var enabled: Bool {
            switch self {
            case .open, .buy: true
            case .soldOut, .inCheckout, .comingSoon: false
            }
        }
        var native: Bool { if case .open = self { false } else { true } }
        func title(_ t: Strings) -> String {
            switch self {
            case .open, .buy: t("app.tickets.buy")
            case .soldOut: t("app.tickets.soldOut")
            case .inCheckout: t("app.tickets.inCheckoutShort")
            case .comingSoon: t("app.tickets.comingSoon")
            }
        }
    }

    /// A state this build does not know shows no button: it is never sold.
    private var buttonState: ButtonState? {
        let s = session
        if EventTime.isCancelled(s) { return nil }
        if native {
            if !testOnly, let until = EventTime.parse(s.saleUntil), until <= now { return nil }
            switch availability {
            case .onSale, .fewLeft, nil: return Checkout.url(event.ticketsUrl, session: s.id).map(ButtonState.buy)
            case .soldOut: return .soldOut
            case .ended, .unknown: return nil
            case .inCheckout: return .inCheckout
            case .comingSoon: return .comingSoon
            }
        }
        switch s.availability {
        case .soldOut: return .soldOut
        case .unknown: return nil
        case .onSale, .comingSoon, .fewLeft, .inCheckout, .ended, nil: return EventTime.ticketURL(s).map(ButtonState.open)
        }
    }
}

// MARK: Participant

struct ParticipantDetailView: View {
    let participantId: String
    @Environment(\.stats) private var stats

    var body: some View {
        DetailLoader(route: .participant(participantId)) { (d: DetailData.Participant) in
            EditionScoped(edition: d.edition, orShown: true) { ParticipantDetailBody(d: d) }
        }
        .onAppear { stats?.view(.participant, participantId) }
    }
}

/// An item's sessions under a heading: `title` in the snapshot's edition, the edition's name in
/// another one, so the person is told which year the times are of.
private struct EditionSessionList: View {
    let title: String
    let sessions: [SessionUpsert]
    var showPlace = true
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.event) private var event

    var body: some View {
        if !sessions.isEmpty {
            SectionTitle(text: content.scopedEdition == nil ? title : (event.editionName ?? title))
            VStack(spacing: 0) {
                ForEach(Array(sessions.enumerated()), id: \.element.id) { i, s in
                    SessionRow(session: s, showPlace: showPlace, showDay: true)
                    if i < sessions.count - 1 { RowDivider() }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
    }
}

/// An item's sessions in the edition its screen is drawn in, then in each other edition the
/// snapshot lists that has some, the latest first, each drawn in its own edition.
private struct SessionsByEdition: View {
    let title: String
    let sessions: [SessionUpsert]
    let elsewhere: [DetailData.EditionSessions]
    var showPlace = true

    var body: some View {
        EditionSessionList(title: title, sessions: sessions, showPlace: showPlace)
        ForEach(elsewhere) { other in
            EditionScoped(edition: other.id) {
                EditionSessionList(title: title, sessions: other.sessions, showPlace: showPlace)
            }
        }
    }
}

/// A participant's screen once read: drawn inside `EditionScoped` for the edition it was found in.
struct ParticipantDetailBody: View {
    let d: DetailData.Participant
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.strings) private var t

    var body: some View {
            let p = d.participant
            DetailScroll(title: p.name, share: DetailShare(text: p.name, url: p.links?.first.flatMap { URL(string: $0.url) },
                                                           appLink: content.shareLinks?.url(.entity(entity: "participant", id: p.id))), promo: d.promo) {
                PhotoHeader(mediaId: p.imageId, seed: p.id, title: p.name, placeholder: initials(p.name),
                            eyebrow: p.tagIds?.compactMap { content.tags[$0]?.name }.first)
                FavoriteAction(itemId: FavoriteKey.participant(p.id))
                DetailPromo(slot: .participant)
                if let bio = p.bio, !bio.isEmpty {
                    MarkdownText(markdown: bio).padding(.horizontal, theme.margin)
                }
                if !d.activities.isEmpty {
                    SectionTitle(text: event.activityNamePlural ?? t("app.activity.plural"))
                    VStack(spacing: 0) {
                        ForEach(Array(d.activities.enumerated()), id: \.element.id) { i, a in
                            ActivityRow(activity: a.activity, subtitle: (a.roles.isEmpty ? [a.type?.name].compactMap { $0 } : a.roles)
                                .formatted(.list(type: .and).locale(t.locale)))
                            if i < d.activities.count - 1 { RowDivider(leading: 76) }
                        }
                    }
                    .odeonCard()
                    .padding(.horizontal, theme.margin)
                }
                SessionsByEdition(title: t("app.person.sessions"), sessions: d.sessions, elsewhere: d.elsewhere)
                LinksAndDetails(links: p.links, details: p.details)
            }
            .environment(\.content, content.merging(media: d.media))
            .environment(\.shownParticipantId, p.id)
    }
}

// MARK: Place

struct PlaceDetailView: View {
    let placeId: String
    @Environment(\.stats) private var stats

    var body: some View {
        DetailLoader(route: .place(placeId)) { (d: DetailData.Place) in
            EditionScoped(edition: d.edition, orShown: true) { PlaceDetailBody(d: d) }
        }
        .onAppear { stats?.view(.place, placeId) }
    }
}

private struct PlaceDetailBody: View {
    let d: DetailData.Place
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.strings) private var t

    var body: some View {
            let p = d.place
            DetailScroll(title: p.name, promo: d.promo) {
                PhotoHeader(mediaId: p.imageId, seed: p.id, title: p.name)
                DetailPromo(slot: .place)
                if let desc = p.description, !desc.isEmpty {
                    MarkdownText(markdown: desc).padding(.horizontal, theme.margin)
                }
                PlaceMapSection(place: p)
                SessionsByEdition(title: t("app.place.sessions"), sessions: d.sessions, elsewhere: d.elsewhere, showPlace: false)
                LinksAndDetails(links: p.links, details: nil)
            }
            .environment(\.content, content.merging(media: d.media))
    }
}

// MARK: Article

/// An article's screen: its cover with the title over it (the title alone without one), its date,
/// its body and its links.
struct ArticleDetailView: View {
    let articleId: String
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.strings) private var t
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.stats) private var stats

    var body: some View {
        DetailLoader(route: .article(articleId)) { (d: DetailData.Article) in
            let a = d.article
            DetailScroll(title: a.title) {
                let date = a.date.map { EventTime.date($0, timeZone: timeZone, locale: t.locale) }
                if a.coverId != nil {
                    PhotoHeader(mediaId: a.coverId, seed: a.id, title: a.title)
                    if let date {
                        Text(date).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.muted)
                            .padding(.horizontal, theme.margin)
                    }
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        if let date {
                            Text(date).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.muted)
                        }
                        Text(a.title).font(theme.font(.title, .heavy)).foregroundStyle(theme.colors.text)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("detail.title")
                            .detailHeading()
                    }
                    .padding(.horizontal, theme.margin)
                    .padding(.top, 8)
                }
                if let body = a.body, !body.isEmpty {
                    MarkdownText(markdown: body).padding(.horizontal, theme.margin)
                }
                LinksAndDetails(links: a.links, details: nil)
            }
            .environment(\.content, content.merging(media: d.media))
        }
        .onAppear { stats?.view(.article, articleId) }
    }
}

// MARK: Partner

/// A partner's page: its view is counted, its logo earns impressions and every link of it is a
/// click of the partner's.
struct PartnerDetailView: View {
    let partnerId: String
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.stats) private var stats

    var body: some View {
        DetailLoader(route: .partner(partnerId)) { (d: DetailData.Partner) in
            let p = d.partner
            let website = (p.links?.first { $0.kind == .website } ?? p.links?.first).flatMap { URL(string: $0.url) }
            DetailScroll(title: p.name) {
                MediaImage(mediaId: p.logoId, seed: p.id, fit: .fit) {
                    Text(p.name).font(theme.font(.title, .heavy)).foregroundStyle(theme.colors.text.opacity(0.8)).multilineTextAlignment(.center)
                }
                .padding(28)
                .frame(maxWidth: .infinity)
                .frame(height: 200)
                .odeonCard()
                .partnerImpression(p.id)
                .padding(.horizontal, theme.margin)
                .padding(.top, 12)
                Text(p.name).font(theme.font(.title, .heavy)).foregroundStyle(theme.colors.text)
                    .padding(.horizontal, theme.margin)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("detail.title")
                    .detailHeading()
                if let website {
                    Button {
                        stats?.click(partner: p.id)
                        actions.browse(website)
                    } label: { ActionLabel(title: t("app.sponsor.website")) }
                        .buttonStyle(PressableStyle())
                        .padding(.horizontal, theme.margin)
                }
                LinksAndDetails(links: p.links, details: nil) { stats?.click(partner: p.id) }
            }
            .environment(\.content, content.merging(media: d.media))
        }
        .onAppear { stats?.view(.partner, partnerId) }
    }
}

// MARK: Custom item

/// An item of a custom collection, read from `collection:<key>` with its collection's
/// definition.
struct CollectionItemDetailView: View {
    let key: String
    let itemId: String

    var body: some View {
        DetailLoader(route: .collectionItem(key, itemId)) { (d: DetailData.CollectionItem) in
            CollectionItemScreen(item: d)
        }
    }
}

/// What the core presents of an item, whole: its picture with the title over it (the
/// collection's name when it has no title), the subtitle, its true booleans as badges, the text
/// as paragraphs, the link out, the map when a feature of the edition's map stands for it, and
/// its other fields, label and value, in the schema's order. No favorite and no share: an item
/// has neither a favorite key nor a known web address.
struct CollectionItemScreen: View {
    let item: DetailData.CollectionItem
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.actions) private var actions
    @Environment(\.reader) private var reader
    @Environment(\.mapServices) private var services
    @Environment(\.appTheme) private var appTheme
    @Environment(\.contentRevision) private var revision
    @Environment(\.remoteMediaEnabled) private var live
    @State private var edition = MapState()

    private var card: CollectionCard { item.card }
    private var p: CollectionItemPresentation { item.card.presentation }

    var body: some View {
        let title = card.title
        // The collection's name over the title, unless it is the title.
        let eyebrow = p.title.isEmpty ? nil : card.collectionName
        let feature = edition.content.feature(targeting: "collection:\(card.key)", id: card.id)
        DetailScroll(title: title) {
            if p.imageId != nil {
                PhotoHeader(mediaId: p.imageId, seed: card.id, title: title, eyebrow: eyebrow)
                if let subtitle = p.subtitle {
                    Text(subtitle).font(theme.font(.title3, .semibold)).foregroundStyle(theme.colors.muted)
                        .padding(.horizontal, theme.margin)
                }
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    if let eyebrow, !eyebrow.isEmpty {
                        Text(eyebrow).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.primaryText)
                    }
                    Text(title).font(theme.font(.title, .heavy)).foregroundStyle(theme.colors.text)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("detail.title")
                        .detailHeading()
                    if let subtitle = p.subtitle {
                        Text(subtitle).font(theme.font(.title3, .semibold)).foregroundStyle(theme.colors.muted)
                    }
                }
                .padding(.horizontal, theme.margin)
                .padding(.top, 8)
            }
            let flags = CollectionFormat.flags(card)
            if !flags.isEmpty {
                WrapLayout(spacing: 6) {
                    ForEach(flags, id: \.self) { Badge(text: $0, color: theme.colors.primaryText) }
                }
                .padding(.horizontal, theme.margin)
            }
            if let text = p.text {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(CollectionFormat.paragraphs(text).enumerated()), id: \.offset) { _, paragraph in
                        Text(paragraph).font(theme.font(.body)).foregroundStyle(theme.colors.text)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, theme.margin)
            }
            if let link = CollectionFormat.link(p.link) {
                Button { actions.perform(link) } label: { ActionLabel(title: link.title, opensPage: true) }
                    .buttonStyle(PressableStyle())
                    .accessibilityAddTraits(.isLink)
                    .accessibilityIdentifier("collection.link")
                    .padding(.horizontal, theme.margin)
            }
            if let feature {
                FeatureMapSection(mapId: edition.content.mapId, feature: feature)
            }
            CollectionFieldList(card: card)
        }
        .environment(\.content, content.merging(media: item.media))
        .task(id: revision) {
            guard live else { return }
            await edition.load(reader: reader, services: services, mapId: nil, places: nil, theme: appTheme)
        }
    }
}

/// An item's fields as rows of a card, label and value: values as the cards format them, a web
/// address and a ref the app has the item of as links, media refs as pictures. A boolean is a
/// badge under the title when true and says nothing when false, as on a card; a field with
/// nothing to show is left out.
private struct CollectionFieldList: View {
    let card: CollectionCard
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let rows = CollectionFormat.rows(card, timeZone: timeZone, locale: t.locale)
        if !rows.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.element.name) { i, row in
                    self.row(row)
                    if i < rows.count - 1 { RowDivider() }
                }
            }
            .odeonCard()
            .padding(.horizontal, theme.margin)
        }
    }

    @ViewBuilder private func row(_ row: CollectionFormat.Row) -> some View {
        let layout = typeSize.isAccessibilitySize || !row.pictures.isEmpty
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        let interactive = row.values.contains { $0.destination != nil }
        layout {
            Text(row.label).foregroundStyle(theme.colors.muted)
                .accessibilityHidden(interactive)
            if row.pictures.isEmpty {
                if !typeSize.isAccessibilitySize { Spacer(minLength: 12) }
                VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 6) {
                    ForEach(Array(row.values.enumerated()), id: \.offset) { _, value in self.value(value, label: row.label) }
                }
            } else {
                WrapLayout(spacing: 8) {
                    ForEach(row.pictures, id: \.self) { id in
                        MediaImage(mediaId: id, seed: id)
                            .frame(width: 96, height: 96)
                            .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                            .opensPicture(id, among: row.pictures)
                    }
                }
            }
        }
        .font(theme.font(.subheadline))
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .accessibilityElement(children: interactive || !row.pictures.isEmpty ? .contain : .combine)
        .accessibilityIdentifier("collection.field.\(row.name)")
    }

    @ViewBuilder private func value(_ value: CollectionFormat.Value, label: String) -> some View {
        let alignment: TextAlignment = typeSize.isAccessibilitySize ? .leading : .trailing
        if let destination = value.destination {
            Button {
                switch destination {
                case .route(let r): actions.navigate(r)
                case .browser(let u): actions.browse(u)
                case .external(let u): actions.openExternal(u)
                }
            } label: {
                let opensScreen: Bool = { if case .route = destination { true } else { false } }()
                HStack(spacing: 4) {
                    Text(value.text).multilineTextAlignment(alignment)
                    Image(systemName: opensScreen ? "chevron.forward" : "arrow.up.forward")
                        .font(.footnote.weight(.semibold))
                        .accessibilityHidden(true)
                }
                .foregroundStyle(theme.colors.primaryText)
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel("\(label), \(value.text)")
        } else {
            Text(value.text).foregroundStyle(theme.colors.text).multilineTextAlignment(alignment)
        }
    }
}
