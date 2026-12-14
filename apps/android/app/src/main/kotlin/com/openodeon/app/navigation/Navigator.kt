package com.openodeon.app.navigation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.snapshots.SnapshotStateList
import com.openodeon.generated.AppIcon
import com.openodeon.generated.LayoutSnapshot

/**
 * Which entry of a back stack the composables below belong to ([Navigator.entry]): the same while
 * the route stays in its stack (another screen pushed over it, another tab selected, a rotation),
 * another when it is opened again after leaving the stack. Golden tests and previews leave 0.
 */
val LocalStackEntry = staticCompositionLocalOf { 0 }

/** A destination inside a tab's stack. */
sealed interface Route {
    val key: String

    /**
     * Shown in a sheet over the route under it, which stays drawn and is not shown again when the
     * sheet opens or closes: a form's page.
     */
    val isSheet: Boolean get() = this is Form

    data class Screen(val screenId: String) : Route {
        override val key get() = "screen:$screenId"
    }

    data class Session(val id: String) : Route {
        override val key get() = "session:$id"
    }

    data class Activity(val id: String) : Route {
        override val key get() = "activity:$id"
    }

    data class Participant(val id: String) : Route {
        override val key get() = "participant:$id"
    }

    data class Place(val id: String) : Route {
        override val key get() = "place:$id"
    }

    data class Article(val id: String) : Route {
        override val key get() = "article:$id"
    }

    data class Partner(val id: String) : Route {
        override val key get() = "partner:$id"
    }

    /** An item of the custom collection [collectionKey]. */
    data class CollectionItem(val collectionKey: String, val id: String) : Route {
        override val key get() = "collection:$collectionKey/$id"
    }

    /** The page of the form [id] on the event's website, in a sheet over the route under it ([isSheet]). */
    data class Form(val id: String) : Route {
        override val key get() = "form:$id"
    }

    /** The map screen outside the tab bar: a deep link, "See on map", an inline map opened. */
    data class Map(val mapId: String?, val featureId: String?) : Route {
        override val key get() = "map:${mapId.orEmpty()}/${featureId.orEmpty()}"
    }

    data object More : Route {
        override val key get() = "more"
    }

    data object Search : Route {
        override val key get() = "search"
    }

    data object Favorites : Route {
        override val key get() = "favorites"
    }

    data object Settings : Route {
        override val key get() = "settings"
    }

    /** My tickets: the tickets this install claimed. */
    data object Tickets : Route {
        override val key get() = "tickets"
    }

    /** One claimed ticket with its QR code. */
    data class Ticket(val id: String) : Route {
        override val key get() = "ticket:$id"
    }

    companion object {
        fun of(key: String): Route? {
            val (kind, id) = key.substringBefore(':') to key.substringAfter(':', "")
            return when (kind) {
                "screen" -> Screen(id)
                "session" -> Session(id)
                "activity" -> Activity(id)
                "participant" -> Participant(id)
                "place" -> Place(id)
                "article" -> Article(id)
                "partner" -> Partner(id)
                "collection" -> id.substringBefore('/').takeIf { Destination.CollectionItem.isKey(it) }
                    ?.let { k -> id.substringAfter('/', "").takeIf { it.isNotEmpty() }?.let { CollectionItem(k, it) } }
                "form" -> id.takeIf { it.isNotEmpty() }?.let(::Form)
                "map" -> Map(id.substringBefore('/').ifEmpty { null }, id.substringAfter('/', "").ifEmpty { null })
                "more" -> More
                "search" -> Search
                "favorites" -> Favorites
                "settings" -> Settings
                "tickets" -> Tickets
                "ticket" -> id.takeIf { it.isNotEmpty() }?.let(::Ticket)
                else -> null
            }
        }

        /** The screen a destination inside the app opens, or null for one outside it. */
        fun of(destination: Destination): Route? = when (destination) {
            is Destination.Session -> Session(destination.id)
            is Destination.Activity -> Activity(destination.id)
            is Destination.Participant -> Participant(destination.id)
            is Destination.Place -> Place(destination.id)
            is Destination.Article -> Article(destination.id)
            is Destination.Partner -> Partner(destination.id)
            is Destination.CollectionItem -> CollectionItem(destination.key, destination.id)
            is Destination.EventMap -> Map(destination.mapId, destination.featureId)
            is Destination.Form -> Form(destination.id)
            else -> null
        }
    }
}

/** An entry of the tab bar. [label] null: the interface string of the More tab. */
data class Tab(val id: String, val label: String?, val icon: AppIcon, val root: Route)

/** The `more` entries of the snapshot, listed by the More tab. */
data class MoreEntry(val id: String, val label: String, val icon: AppIcon, val screenId: String)

/**
 * The tab bar of an app snapshot: `navigation.tabs`, then a More tab when `more` is not
 * empty. A snapshot without an app section (or without tabs) opens its home screen, else its
 * first, as the one tab.
 */
object Tabs {
    const val MORE_ID = "__more"

    fun of(snapshot: LayoutSnapshot?): List<Tab> {
        val app = snapshot?.app
        val screens = snapshot?.screens.orEmpty().map { it.id }.toSet()
        val tabs = app?.navigation?.tabs.orEmpty().filter { it.screenId in screens }.map { Tab(it.id, it.label, it.icon, Route.Screen(it.screenId)) }
        val more = moreOf(snapshot)
        if (tabs.isEmpty()) {
            val home = app?.homeScreenId?.takeIf { it in screens } ?: snapshot?.screens?.firstOrNull()?.id ?: return emptyList()
            return listOf(Tab(home, snapshot?.screens?.first { it.id == home }?.title, AppIcon.Home, Route.Screen(home)))
        }
        return if (more.isEmpty()) tabs else tabs + Tab(MORE_ID, null, AppIcon.More, Route.More)
    }

    fun moreOf(snapshot: LayoutSnapshot?): List<MoreEntry> {
        val screens = snapshot?.screens.orEmpty().map { it.id }.toSet()
        return snapshot?.app?.navigation?.more.orEmpty().filter { it.screenId in screens }.map { MoreEntry(it.id, it.label, it.icon, it.screenId) }
    }

    /** The tab the app opens on: the one of the home screen, else the first. */
    fun homeIndex(snapshot: LayoutSnapshot?, tabs: List<Tab>): Int {
        val home = snapshot?.app?.homeScreenId ?: return 0
        return tabs.indexOfFirst { it.root == Route.Screen(home) }.coerceAtLeast(0)
    }
}

/**
 * Tabs with one back stack each. Selecting the current tab again pops it to its root, and with
 * the root in front sends it back to its top ([toTop]); back pops the current stack, then returns to the home tab, then leaves the app. Stacks are keyed by tab
 * id, so a new snapshot keeps the attendee where they are: tabs that still exist keep their stacks,
 * a removed tab falls back to the home tab, a tab whose root changed starts again at it.
 */
class Navigator(tabs: List<Tab>, home: Int = 0) {
    var tabs: List<Tab> by mutableStateOf(tabs)
        private set

    /** A route put on a stack, and the [id] it was put there with: another each time it is put there. */
    private class Entry(val route: Route, val id: Int)

    private var homeId by mutableStateOf(tabs.getOrNull(home)?.id ?: NO_TAB)
    private val stacks = mutableStateMapOf<String, SnapshotStateList<Entry>>()
    private var currentTabId by mutableStateOf(homeId)
    private var lastEntry = 0

    /**
     * Counts the routes shown: it moves each time another route comes to the front (pushed,
     * popped back to, its tab selected), and not when the Activity is recreated, since the
     * navigator is saved. A screen's promo seed is drawn per showing.
     */
    var showing by mutableIntStateOf(0)
        private set

    /**
     * Counts the taps on the selected tab while its root is in front: the root scrolls back to its
     * top at each. Not saved: a tap is acted on once.
     */
    var toTop by mutableIntStateOf(0)
        private set

    init {
        tabs.forEach { mutableStack(it.id) }
    }

    val currentTab: Int get() = tabs.indexOfFirst { it.id == currentTabId }.coerceAtLeast(0)
    val stack: List<Route> get() = stackOf(currentTab)
    val current: Route get() = stack.last()

    /**
     * The entry of the route in front: it stays while the route is in its stack and is another
     * when the route is opened again after a pop. What a screen holds for the person (what was
     * typed, a filter, the scroll) is kept under it.
     */
    val entry: Int get() = stacks[tabId(currentTab)]?.last()?.id ?: 0

    /** The route drawn full screen: the one in front, or the one under the sheets in front ([Route.isSheet]). */
    val base: Route get() = stack.last { !it.isSheet }

    /** The entry of [base]. */
    val baseEntry: Int get() = stacks[tabId(currentTab)]?.lastOrNull { !it.route.isSheet }?.id ?: 0

    /** How deep [base] is in its stack. */
    val baseDepth: Int get() = stack.indexOfLast { !it.isSheet } + 1

    /** The sheet in front and its entry, or null when the route in front is drawn full screen. */
    val sheet: Pair<Route, Int>? get() = stacks[tabId(currentTab)]?.last()?.takeIf { it.route.isSheet }?.let { it.route to it.id }

    /** The entries of every stack: what is saved for any other is left behind. */
    val entries: Set<Int> get() = stacks.values.flatMapTo(mutableSetOf()) { s -> s.map { it.id } }

    val canGoBack: Boolean get() = stack.size > 1 || (tabs.getOrNull(currentTab)?.id != homeId && tabs.any { it.id == homeId })

    /** The page drawn full screen once [pop] ran. */
    data class Page(val tab: Int, val depth: Int, val route: Route, val entry: Int)

    /**
     * What [pop] brings to the front, without popping: the route under the one in front, else the
     * home tab's. Null when [pop] changes no page: it closes a sheet, or there is nothing to go back to.
     */
    val afterBack: Page?
        get() {
            val s = stacks[tabId(currentTab)] ?: return null
            if (s.size > 1) {
                if (s.last().route.isSheet) return null
                return pageOf(currentTab, s.subList(0, s.lastIndex))
            }
            val home = tabs.indexOfFirst { it.id == homeId }
            if (home < 0 || tabs[home].id == currentTabId) return null
            return stacks[homeId]?.let { pageOf(home, it) }
        }

    private fun pageOf(tab: Int, stack: List<Entry>): Page? {
        val i = stack.indexOfLast { !it.route.isSheet }
        return if (i < 0) null else Page(tab, i + 1, stack[i].route, stack[i].id)
    }

    private fun tabId(index: Int): String = tabs.getOrNull(index)?.id ?: NO_TAB

    private fun rootOf(tabId: String): Route = tabs.firstOrNull { it.id == tabId }?.root ?: Route.Settings

    private fun mutableStack(tabId: String): SnapshotStateList<Entry> = stacks.getOrPut(tabId) { mutableStateListOf(Entry(rootOf(tabId), ++lastEntry)) }

    fun stackOf(tab: Int): List<Route> = stacks[tabId(tab)]?.map { it.route } ?: listOf(rootOf(tabId(tab)))

    fun selectTab(index: Int) {
        if (index !in tabs.indices) return
        if (index == currentTab) {
            if (stack.size > 1) popToRoot() else toTop++
        } else {
            currentTabId = tabs[index].id
            showing++
        }
    }

    fun push(route: Route) {
        val s = mutableStack(tabId(currentTab))
        if (s.last().route != route) {
            s.add(Entry(route, ++lastEntry))
            // A sheet leaves the route under it on screen: that route is not shown again.
            if (!route.isSheet) showing++
        }
    }

    /**
     * My tickets where it lives: under More when the app has a More tab (so the way back leads to
     * More, where today's ticket shows), else over the tab shown.
     */
    fun showMyTickets() {
        val more = tabs.indexOfFirst { it.root == Route.More }
        if (more >= 0) {
            if (tabs[more].id != currentTabId) showing++
            currentTabId = tabs[more].id
            val s = mutableStack(tabs[more].id)
            if (s.lastOrNull()?.route == Route.Tickets) return
            popToRoot()
        } else if (current == Route.Tickets) {
            return
        }
        push(Route.Tickets)
    }

    /** A screen of the tab bar switches to its tab at the root; any other screen is pushed. */
    fun openScreen(screenId: String) {
        val tab = tabs.indexOfFirst { it.root == Route.Screen(screenId) }
        if (tab >= 0) {
            if (tabs[tab].id != currentTabId) showing++
            currentTabId = tabs[tab].id
            popToRoot()
        } else {
            push(Route.Screen(screenId))
        }
    }

    fun pop(): Boolean {
        val s = mutableStack(tabId(currentTab))
        if (s.size > 1) {
            if (!s.removeAt(s.lastIndex).route.isSheet) showing++
            return true
        }
        if (currentTabId != homeId && tabs.any { it.id == homeId }) {
            currentTabId = homeId
            showing++
            return true
        }
        return false
    }

    fun popToRoot() {
        val s = mutableStack(tabId(currentTab))
        if (s.drop(1).any { !it.route.isSheet }) showing++
        while (s.size > 1) s.removeAt(s.lastIndex)
    }

    /** A new snapshot: adopt its tabs, drop stacks of tabs that went away, restart stacks whose root changed. */
    fun sync(newTabs: List<Tab>, home: Int) {
        if (newTabs != tabs) tabs = newTabs
        homeId = newTabs.getOrNull(home)?.id ?: NO_TAB
        val ids = newTabs.map { it.id }.toSet()
        stacks.keys.filter { it !in ids }.forEach { stacks.remove(it) }
        for (tab in newTabs) {
            val s = mutableStack(tab.id)
            if (s.first().route != tab.root) {
                s.clear()
                s.add(Entry(tab.root, ++lastEntry))
            }
        }
        if (currentTabId !in ids) currentTabId = homeId
    }

    /**
     * The selected tab id, [showing], the last entry given, then one `tabId<US>entry<RS>route<US>…`
     * line per stack.
     */
    fun save(): List<String> = listOf(currentTabId, showing.toString(), lastEntry.toString()) +
        stacks.map { (id, s) -> (listOf(id) + s.map { "${it.id}$ENTRY_SEP${it.route.key}" }).joinToString(SEP) }

    companion object {
        private const val NO_TAB = ""
        private const val SEP = "\u001F"
        private const val ENTRY_SEP = "\u001E"

        fun restore(tabs: List<Tab>, home: Int, saved: List<String>): Navigator {
            val n = Navigator(tabs, home)
            saved.getOrNull(1)?.toIntOrNull()?.let { n.showing = it }
            saved.getOrNull(2)?.toIntOrNull()?.let { last -> n.lastEntry = maxOf(n.lastEntry, last) }
            // A tab the saved state has no stack for starts one in sync, after every saved entry.
            n.stacks.clear()
            saved.drop(3).forEach { line ->
                val parts = line.split(SEP)
                val entries = parts.drop(1).mapNotNull { e ->
                    val id = e.substringBefore(ENTRY_SEP).toIntOrNull() ?: return@mapNotNull null
                    Route.of(e.substringAfter(ENTRY_SEP))?.let { Entry(it, id) }
                }
                if (parts.first().isNotEmpty() && entries.isNotEmpty()) n.stacks[parts.first()] = mutableStateListOf<Entry>().apply { addAll(entries) }
            }
            saved.firstOrNull()?.takeIf { id -> tabs.any { it.id == id } }?.let { n.currentTabId = it }
            n.sync(tabs, home)
            return n
        }

        fun saver(tabs: () -> List<Tab>, home: () -> Int): Saver<Navigator, List<String>> = Saver(
            save = { it.save() },
            restore = { restore(tabs(), home(), it) },
        )
    }
}
