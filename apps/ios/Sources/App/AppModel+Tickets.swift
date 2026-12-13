import Foundation

/// My tickets and the event's own sale, wired to the model once its content shows.
extension AppModel {
    func startTickets() {
        if let wallet {
            wallet.inputs = { [weak self] in
                guard let self else { return nil }
                return (eventId, deviceState, locale)
            }
            // A new registration: favorites and settings go to the server again.
            wallet.onRegistered = { [weak self] in self?.devices?.kick() }
            Task {
                await wallet.load()
                wallet.wakeCheckouts()
                await wallet.retryPending()
                await wallet.refresh()
            }
        }
        Task { await refreshSale() }
    }

    /// Back in the foreground: links kept offline are claimed, and the tickets brought up to date.
    func ticketsCameForward() {
        guard phase == .ready, let wallet else { return }
        wallet.wakeCheckouts()
        Task {
            await wallet.retryPending()
            await wallet.refresh()
        }
    }

    /// While the event sells: the states of the moment. The types are the store's, read again
    /// after a round that changed them.
    func refreshSale() async {
        guard event.ticketsUrl != nil else { return }
        await sale.refreshAvailability(eventId: event.id)
    }

    /// A buyer's link: the browser sheet that handed it over closes, the claim runs (kept for later
    /// when there is no answer), and My tickets shows what it came to. An order's link that brings
    /// tickets while a checkout the app opened waits is that checkout's ("Save to the app" on its
    /// order page): what was chosen is bought.
    func claimTickets(order: Bool, token: String) async {
        guard let wallet else { return }
        let fromCheckout = order && (router.browser?.checkout == true || wallet.awaitsCheckout)
        router.browser = nil
        showMyTickets()
        if case .claimed = await wallet.claim(order: order, token: token), fromCheckout { sale.choicesBought() }
    }

    /// How long the order page's confirmation stays up once the app holds the order's tickets: it
    /// says the app is coming ("Taking you back to the app…"), and a page gone at once reads as a
    /// fault.
    static let checkoutDwell: TimeInterval = 1.5

    /// A checkout's order was claimed by its code: the browser sheet closes by itself, after
    /// `dwell` while it shows the checkout, and My tickets shows what it came to. The tickets are
    /// on the phone already. A sheet the person closed meanwhile, or one a link replaced, is left
    /// as it is.
    func checkoutClaimed(after dwell: TimeInterval = AppModel.checkoutDwell) {
        guard dwell > 0, let page = router.browser, page.checkout else {
            router.browser = nil
            showMyTickets()
            return
        }
        Task {
            try? await Task.sleep(for: .seconds(dwell))
            guard router.browser == nil || router.browser == page else { return }
            router.browser = nil
            showMyTickets()
        }
    }

    /// A checkout's order is paid and its tickets are here: the `sale` block and the sessions'
    /// sheets start again empty.
    func checkoutPaid() {
        sale.choicesBought()
    }

    /// My tickets: under More when the app has a More tab, else over the tab shown.
    func showMyTickets() {
        router.browser = nil
        if !(app?.navigation.more.isEmpty ?? true) {
            router.selectedTab = Router.moreTab
            router.paths[Router.moreTab] = [.tickets]
        } else if router.path(for: router.selectedTab).last != .tickets {
            router.push(.tickets)
        }
    }

    /// My tickets is offered where the install can hold tickets: claimed ones, links waiting, or a
    /// sale of the event's own.
    var offersMyTickets: Bool {
        guard let wallet else { return false }
        return !wallet.tickets.isEmpty || wallet.pendingCount > 0 || event.ticketsUrl != nil
    }
}
