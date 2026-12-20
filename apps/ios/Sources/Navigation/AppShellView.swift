import SwiftUI

/// The app once started: the gates, then the tabs from `app.navigation`, with everything blocks
/// read put in the environment.
struct RootView: View {
    @Bindable var model: AppModel
    /// The build's launch screen stays up, whatever is ready under it.
    var launchHeld = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        let strings = model.strings
        let theme = model.theme
        Group {
            switch model.phase {
            case .ready where launchHeld:
                if let launchScreen = BuiltLaunchScreen.view() { launchScreen }
            case .starting:
                if let launchScreen = BuiltLaunchScreen.view() {
                    launchScreen
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            case .failed:
                StartFailedView { await model.retryStart() }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            case .ready:
                switch model.gate {
                case .forceUpdate: GateScreen(kind: .forceUpdate)
                case .maintenance(let message): GateScreen(kind: .maintenance(message)) { await model.sync() }
                case .open, .recommendUpdate: AppShellView(model: model)
                }
            }
        }
        .sheet(isPresented: Binding(get: { if case .recommendUpdate = model.gate, model.phase == .ready, !launchHeld { true } else { false } },
                                    set: { if !$0 { model.dismissRecommendedUpdate() } })) {
            RecommendUpdateSheet { model.dismissRecommendedUpdate() }
                .odeonTheme(theme)
                .environment(\.strings, strings)
        }
        .odeonTheme(theme)
        .preferredColorScheme(ThemeEngine.colorScheme(background: theme.colors.background ?? ThemeEngine.shell.background))
        .environment(\.strings, strings)
        .environment(\.locale, strings.locale)
        // The app is laid out left to right in every language.
        .environment(\.layoutDirection, .leftToRight)
    }
}

/// The store could not be opened or seeded (a lock held, a full disk): nothing was deleted, and
/// trying again may work.
struct StartFailedView: View {
    let retry: () async -> Void
    @Environment(\.strings) private var t
    @State private var retrying = false

    var body: some View {
        EmptyStateView(systemImage: "exclamationmark.triangle", title: t("app.error.generic")) {
            Button {
                retrying = true
                Task { await retry(); retrying = false }
            } label: {
                if retrying { ProgressView() } else { Text(t("app.retry")) }
            }
            .disabled(retrying)
            .accessibilityIdentifier("start.retry")
        }
    }
}

/// Tabs from `navigation.tabs` and a More tab from `navigation.more`, a navigation stack per tab.
struct AppShellView: View {
    @Bindable var model: AppModel
    @Bindable var router: Router
    @Environment(\.openURL) private var openURL
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    init(model: AppModel) {
        self.model = model
        router = model.router
    }

    /// The form of `router.form`, read and shown in its sheet; nil when it is not there any more.
    private struct OpenForm: Identifiable {
        var id: UUID
        var form: FormUpsert?
    }

    @State private var openForm: OpenForm?
    @State private var prefetch = DetailPrefetch()

    private var navigation: SnapshotAppNavigation? { model.app?.navigation }

    var body: some View {
        let tabs = navigation?.tabs ?? []
        let more = navigation?.more ?? []
        Group {
            if tabs.isEmpty {
                // A snapshot without an app section: its home screen, else its first.
                NavigationStack(path: pathBinding(for: "")) {
                    rootScreen(model.app?.homeScreenId ?? model.snapshot?.screens.first?.id ?? "", tabId: "")
                }
            } else {
                TabView(selection: $router.selectedTab) {
                    ForEach(tabs, id: \.id) { tab in
                        Tab(tab.label, systemImage: tab.icon.systemImage, value: tab.id) {
                            NavigationStack(path: pathBinding(for: tab.id)) {
                                rootScreen(tab.screenId, tabId: tab.id)
                            }
                        }
                        .accessibilityIdentifier("tab.\(tab.id)")
                    }
                    if !more.isEmpty {
                        Tab(t("app.tab.more"), systemImage: AppIcon.more.systemImage, value: Router.moreTab) {
                            NavigationStack(path: pathBinding(for: Router.moreTab)) {
                                MoreView(entries: more, model: model)
                                    .navigationDestination(for: Route.self) { destination($0) }
                            }
                        }
                        .accessibilityIdentifier("tab.more")
                    }
                }
            }
        }
        .tint(theme.colors.primaryText)
        // Inside the environment below, which the sheet reads as a screen does.
        .sheet(item: $openForm, onDismiss: { router.form = nil }) { open in
            FormSheet(form: open.form)
        }
        .task(id: router.form?.id) {
            guard let opening = router.form else { openForm = nil; return }
            let form = await FormSheet.load(opening.formId, content: model.content,
                                            killed: model.killSwitches.blocks.contains(FormBlock.type), reader: model.reader)
            guard router.form?.id == opening.id else { return }
            openForm = OpenForm(id: opening.id, form: form)
        }
        .fetchesPicturesAhead(model.content.media, wide: heroPictures, when: model.syncer != nil)
        .environment(\.content, model.content)
        .environment(\.contentRevision, model.contentRevision)
        .environment(\.event, model.event)
        .environment(\.displayTimeZone, model.event.timeZone)
        .environment(\.now, model.now)
        .environment(\.moment, model.moment)
        .environment(\.favorites, model.favorites)
        .environment(\.reader, model.reader)
        .environment(\.mapServices, model.mapServices)
        .environment(\.actions, actions)
        .environment(\.detailPrefetch, prefetch)
        .environment(\.stats, model.stats)
        .environment(\.promoService, model.promoService)
        .environment(\.wallet, model.wallet)
        .environment(\.ticketSale, model.sale)
        .environment(\.isOffline, model.isOffline)
        .sheet(item: $router.browser, onDismiss: { model.browserClosed() }) { page in
            SafariView(url: page.url, theme: theme).ignoresSafeArea()
        }
        .environment(\.notificationsOff, model.notificationsOff
            ? NotificationsOff(blocked: model.notificationPermission == .blocked) { Task { await model.requestNotifications() } }
            : nil)
        // A ticket reached the phone: a moment to offer notifications at.
        .onChange(of: model.wallet?.notice) { _, notice in
            switch notice {
            case .claimed, .emailFound: model.offerNotifications(at: .ticket)
            default: break
            }
        }
        .sheet(item: $model.pushSheet) { sheet in
            PushPromptSheet(sheet: sheet, allow: { Task { await model.requestNotifications() } }, later: { model.declineNotifications() })
                .odeonTheme(model.theme)
                .environment(\.strings, t)
        }
        .sheet(isPresented: Binding(get: { model.showsMeasurementAsk }, set: { _ in })) {
            MeasurementAskSheet { on in Task { await model.setMeasurement(on) } }
                .odeonTheme(model.theme)
                .environment(\.strings, t)
        }
    }

    /// The pictures of the screens' heroes: what a screen shows first, at its full width.
    private var heroPictures: [String] {
        (model.snapshot?.screens ?? []).flatMap(\.blocks).compactMap {
            if case .hero(let hero) = $0 { hero.props.imageId } else { nil }
        }
    }

    private var actions: AppActions {
        let router = self.router, open = openURL, model = self.model, prefetch = self.prefetch
        let tabs = navigation?.tabs ?? []
        return AppActions(
            navigate: { route in
                if case .screen(let id) = route {
                    router.open(screenId: id, tabs: tabs)
                } else if DetailData.load(route) != nil {
                    // An item's screen is pushed once it is read, or after a moment without it.
                    let tab = router.selectedTab
                    Task {
                        await prefetch.begin(route, reader: model.reader, revision: model.contentRevision)
                        if router.selectedTab == tab { router.push(route) }
                    }
                } else {
                    router.push(route)
                }
            },
            browse: { model.browse($0) },
            openExternal: { open($0) }
        )
    }

    /// The screen whose bar shows the event: the app's home when a tab opens on it, else the first
    /// tab's (the one tab's, without tabs).
    private var homeScreenId: String? {
        let tabs = navigation?.tabs ?? []
        let home = model.app?.homeScreenId
        if tabs.isEmpty { return home ?? model.snapshot?.screens.first?.id }
        return tabs.contains { $0.screenId == home } ? home : tabs.first?.screenId
    }

    private func pathBinding(for tab: String) -> Binding<[Route]> {
        Binding(get: { router.path(for: tab) }, set: { router.setPath($0, for: tab) })
    }

    private func rootScreen(_ screenId: String, tabId: String) -> some View {
        ScreenView(model: model, screenId: screenId, isRoot: true, isHome: screenId == homeScreenId)
            .navigationDestination(for: Route.self) { destination($0) }
    }

    @ViewBuilder private func destination(_ route: Route) -> some View {
        switch route {
        case .screen(let id): ScreenView(model: model, screenId: id, isRoot: false)
        case .session(let id): SessionDetailView(sessionId: id)
        case .participant(let id): ParticipantDetailView(participantId: id)
        case .activity(let id): ActivityDetailView(activityId: id)
        case .place(let id): PlaceDetailView(placeId: id)
        case .article(let id): ArticleDetailView(articleId: id)
        case .partner(let id): PartnerDetailView(partnerId: id)
        case .collectionItem(let key, let id): CollectionItemDetailView(key: key, itemId: id)
        // Presented in a sheet (`Router.push`).
        case .form: EmptyView()
        case .map(let mapId, let feature): MapScreen(mapId: mapId, feature: feature)
        case .search: SearchView()
        case .settings: SettingsView(model: model)
        case .favorites: FavoritesView()
        case .tickets: MyTicketsView()
        case .ticket(let id): TicketScreen(ticketId: id)
        }
    }
}

/// The More tab, a list as the system's settings: My tickets first while the install can hold
/// tickets (`MoreTicketsGroup`, with today's ticket), then the `more` entries in a group, then the
/// person's favorites and settings in another. Its promo slot (`more`) shows one promo or none,
/// above the `more` entries.
struct MoreView: View {
    let entries: [SnapshotTab]
    let model: AppModel
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.now) private var now
    @State private var promos = PromoBoard()

    /// The key of the screen's one promo slot on its board.
    static let promoKey = "more"

    var body: some View {
        ScrollView {
            VStack(spacing: theme.spacing(24)) {
                if model.offersMyTickets {
                    let tickets = model.wallet?.tickets ?? []
                    MoreTicketsGroup(today: TodayTickets.usable(tickets, types: model.sale.types, event: model.event, now: now),
                                     count: TicketGroups(tickets, now: now).current)
                }
                if let card = promos.cards(Self.promoKey).first {
                    PromoView(card: card, slot: .more, inset: theme.margin)
                }
                RowGroup(dividerInset: RowIcon.dividerInset) {
                    ForEach(entries, id: \.id) { entry in
                        row(entry.label, icon: entry.icon.systemImage, id: "more.\(entry.id)") { actions.navigate(.screen(entry.screenId)) }
                    }
                }
                RowGroup(dividerInset: RowIcon.dividerInset) {
                    row(t("app.favorites.title"), icon: "heart", id: "more.favorites") { actions.navigate(.favorites) }
                    row(t("app.settings"), icon: "gearshape", id: "more.settings") { actions.navigate(.settings) }
                }
            }
            // The same space under the bar as a screen of blocks.
            .padding(.top, 8)
            .padding(.bottom, 32)
            .readableWidth()
        }
        .scrollIndicators(.hidden)
        .groupedPage()
        .impressionScope()
        .promoScreen(promos, order: [Self.promoKey], fixed: [Self.promoKey: .screen(slot: .more)])
        .leadingNavigationTitle(t("app.tab.more"), color: theme.colors.text)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { actions.navigate(.search) } label: { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel(t("app.search"))
                    .accessibilityIdentifier("open.search")
                    .barItemFont()
            }
        }
    }

    private func row(_ title: String, icon: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            GroupRow(title, systemImage: icon) { RowChevron() }
        }
        .buttonStyle(RowButtonStyle())
        .accessibilityIdentifier(id)
    }
}

/// A tab's root has its title at the leading edge of the bar, and the home tab's has the event
/// there (`home`); a pushed screen, and any other root that opens on a hero, has it centered, as
/// the system draws it. Over a hero's picture (`overHero`: true while the picture is under the
/// bar, nil on a screen without one there) the bar is clear: the home's lines are white on the
/// picture's shade, and a centered title waits until the picture has scrolled away.
private struct ScreenTitle: ViewModifier {
    let title: String
    let leading: Bool
    var home: Home?
    var overHero: Bool?
    @Environment(\.odeonTheme) private var theme

    struct Home {
        var name: String
        var status: String?
        var offline: Bool
        /// The width the bar has for the title, beside its buttons.
        var room: CGFloat
    }

    func body(content: Content) -> some View {
        if let home {
            content.homeNavigationTitle(title, name: home.name, status: home.status, offline: home.offline,
                                        color: overHero == true ? .white : theme.colors.text,
                                        muted: overHero == true ? .white.opacity(0.88) : theme.colors.muted,
                                        room: home.room)
                .heroBar(clear: overHero)
        } else if leading {
            content.leadingNavigationTitle(title, color: theme.colors.text)
        } else {
            content.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    if let overHero {
                        // In place of the system's centered title, which would show over the picture.
                        ToolbarItem(placement: .principal) {
                            BarTheme { bar in
                                Text(title).font(bar.font(.headline)).foregroundStyle(theme.colors.text).lineLimit(1)
                                    .opacity(overHero ? 0 : 1)
                                    .animation(theme.animation(.easeOut(duration: 0.2)), value: overHero)
                                    .accessibilityHidden(true)
                            }
                        }
                        .hidingSharedBackground()
                    }
                }
                .heroBar(clear: overHero)
        }
    }
}

/// The room the home's bar has for the event beside its buttons. The bar tells a leading item
/// nothing about that room, and where its buttons are on screen changes while it moves, so the
/// room is worked out from the bar's width and how many buttons it has.
private enum HomeBar {
    /// The bar's margin before the title.
    private static let margin: CGFloat = 16
    /// What one button takes of the bar, on iOS 26+ glass, where it takes the most.
    private static let button: CGFloat = 62
    /// Between the title and the buttons.
    private static let gap: CGFloat = 12

    static func room(width: CGFloat, buttons: Int) -> CGFloat {
        max(width - margin - button * CGFloat(buttons) - gap, 60)
    }
}

/// One snapshot screen: its blocks in a scroll view (or the schedule, when that is all it shows),
/// search, favorites and settings in the bar of a tab's root, and a state of its
/// own when nothing shows (loading, offline, empty). The home tab's root (`isHome`) names the event
/// in its bar. A screen that opens on a hero with a picture has the picture under the bar, which is
/// clear until the picture has scrolled away.
struct ScreenView: View {
    let model: AppModel
    let screenId: String
    var isRoot = false
    var isHome = false
    @State private var pageWidth: CGFloat = 0
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.content) private var content
    @Environment(\.moment) private var moment
    @Environment(\.now) private var now
    @Environment(\.stats) private var stats
    @Environment(\.promoService) private var promoService
    @State private var promos = PromoBoard()
    /// Its blocks' filter picks and searches: they last while the screen is in its stack, an item
    /// opened from it and closed again.
    @State private var filters = VisitorFilterStore()
    /// The height of the bars over the top of the screen.
    @State private var topInset: CGFloat = 0
    /// The top of the scroll view's content is still near the bar: a leading hero's picture is under it.
    @State private var atTop = true

    var body: some View {
        let screen = model.snapshot?.screens.first { $0.id == screenId }
        // Its promo slots, in reading order: its promo@1 blocks and its lists.
        let promoOrder = PromoSlots.order(screen?.blocks ?? [], content: content, moment: moment)
        let promoRequests = PromoSlots.requests(screen?.blocks ?? [], service: promoService)
        let visible = screen.map { s in s.blocks.contains { BlockRegistry.hasContent($0, content: content, moment: moment, now: now, promos: promos) } } ?? false
        let heroFirst: Bool = { if case .hero(let h)? = screen?.blocks.first, h.variant != "minimal", h.variant != "poster", moment.shows(h.moments) { return true } else { return false } }()
        // A screen that shows one block, a schedule, is that schedule: its day picker pins under the bar.
        // A promo@1 block counts whatever its draw gives, so the screen does not change form with it.
        let shown = screen?.blocks.filter { b in
            if case .promo = b { return promoRequests[b.id] != nil && moment.shows(b.moments) }
            return BlockRegistry.hasContent(b, content: content, moment: moment, now: now)
        } ?? []
        let schedule: ScheduleBlock? = {
            if shown.count == 1, case .schedule(let b) = shown[0] { return b } else { return nil }
        }()
        // A screen whose only block is `map@1` in its `full` variant is the map screen.
        let map: MapBlock? = {
            if shown.count == 1, case .map(let b) = shown[0], b.variant == "full" { return b } else { return nil }
        }()
        let home = isHome && map == nil
        // The bar's buttons after search. A schedule has its own heart instead, and a timetable's switch.
        let favoritesButton = isRoot && schedule == nil
        let ticketsButton = isRoot && model.app?.navigation.more.isEmpty ?? true && model.offersMyTickets
        let settingsButton = isRoot && model.app?.navigation.more.isEmpty ?? true
        let buttons = 1 + (schedule == nil ? (favoritesButton ? 1 : 0) : 2) + (ticketsButton ? 1 : 0) + (settingsButton ? 1 : 0)
        let sells = shown.contains { if case .tickets(let b) = $0, b.variant == "sale" { true } else { false } }
        // The hero's picture runs up under the bar.
        let underBar = heroFirst && visible && map == nil && schedule == nil
        let overHero: Bool? = underBar ? atTop : nil
        Group {
            if let map {
                MapScreen(mapId: map.props.mapId, title: screen?.title, isRoot: isRoot).id(map.id)
            } else if let schedule {
                // In the edition its query names, as a block in a list is (`BlockView`).
                EditionScoped(edition: Block.schedule(schedule).otherEdition(current: content.currentEdition)) {
                    ScheduleScreen(block: schedule)
                }
                .id(schedule.id)
            } else {
                ScrollView {
                    if let screen, visible {
                        BlockList(blocks: screen.blocks, leadingTopInset: underBar ? topInset : 0)
                            .padding(.top, heroFirst ? 0 : 8)
                            .padding(.bottom, 32)
                            .readableWidth()
                    } else {
                        emptyState(screen)
                            .frame(maxWidth: .infinity)
                            .containerRelativeFrame(.vertical)
                    }
                }
                .scrollIndicators(.hidden)
                // A screen with the `sale` block has the bar of its choice under it.
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if sells { PassSaleBar() }
                }
                .animation(theme.animation(.snappy(duration: 0.3)), value: model.sale.passChoice.isEmpty)
                // The keyboard of a block's search box follows a drag down, as in the system's own apps.
                .scrollDismissesKeyboard(.interactively)
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top < Self.heroScrolledAway } action: { _, top in atTop = top }
                .ignoresSafeArea(.container, edges: underBar ? .top : [])
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topInset = $0 }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
        .background(theme.colors.background.ignoresSafeArea())
        .modifier(ScreenTitle(
            title: screen?.title ?? "", leading: isRoot && !heroFirst,
            home: home ? .init(name: model.event.name.flatMap { $0.isEmpty ? nil : $0 } ?? screen?.title ?? "",
                               status: model.isOffline ? t("app.bar.offline")
                                   : model.snapshot?.event.editionName.flatMap { $0.isEmpty ? nil : $0 }
                                   ?? model.event.status(moment: moment.moment, now: now, strings: t),
                               offline: model.isOffline, room: HomeBar.room(width: pageWidth, buttons: buttons)) : nil,
            overHero: overHero
        ))
        .toolbar {
            if isRoot {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { actions.navigate(.search) } label: { Image(systemName: "magnifyingglass") }
                        .accessibilityLabel(t("app.search"))
                        .accessibilityIdentifier("open.search")
                        .heroBarItem(clear: overHero == true)
                        .barItemFont()
                }
            }
            // Not on a schedule: its own heart filters it, and two hearts would read as one thing.
            if favoritesButton {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { actions.navigate(.favorites) } label: { Image(systemName: "heart") }
                        .accessibilityLabel(t("app.favorites.title"))
                        .accessibilityIdentifier("open.favorites")
                        .heroBarItem(clear: overHero == true)
                        .barItemFont()
                }
            }
            // Without a More tab, My tickets is a button of the bar wherever More would offer it.
            if ticketsButton {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { actions.navigate(.tickets) } label: { Image(systemName: "ticket") }
                        .accessibilityLabel(t("app.tickets.title"))
                        .accessibilityIdentifier("open.tickets")
                        .heroBarItem(clear: overHero == true)
                        .barItemFont()
                }
            }
            if settingsButton {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { actions.navigate(.settings) } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel(t("app.settings"))
                        .accessibilityIdentifier("open.settings")
                        .heroBarItem(clear: overHero == true)
                        .barItemFont()
                }
            }
        }
        .environment(\.visitorFilters, filters)
        .impressionScope()
        .promoScreen(promos, order: promoOrder, fixed: promoRequests)
        .onAppear { stats?.screen(screenId) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("screen.\(screenId)")
    }

    /// How far a screen scrolls before the bar over its hero turns solid: most of the shortest hero.
    private static let heroScrolledAway: CGFloat = 240

    @ViewBuilder private func emptyState(_ screen: Screen?) -> some View {
        if model.isSyncing && model.lastSync == nil {
            VStack(spacing: 12) {
                ProgressView()
                Text(t("app.loading")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            }
        } else if model.isOffline {
            EmptyStateView(systemImage: "wifi.slash", title: t("app.noContent"), message: t("app.noContentHint"))
        } else if screen?.blocks.contains(where: { if case .schedule = $0 { true } else { false } }) ?? false {
            EmptyStateView(systemImage: "calendar", title: t("app.schedule.empty"), message: t("app.screen.emptyHint"))
        } else {
            EmptyStateView(systemImage: "square.dashed", title: t("app.screen.empty"), message: t("app.screen.emptyHint"))
        }
    }
}
