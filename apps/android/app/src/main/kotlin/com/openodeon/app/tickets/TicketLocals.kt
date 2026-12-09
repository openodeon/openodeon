package com.openodeon.app.tickets

import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf

/** What My tickets holds now; null in a build without tickets (openodeon Go) and in golden tests that draw none. */
val LocalTickets = compositionLocalOf<TicketsState?> { null }

/** What My tickets does (claims, refresh, removal, bookings, availability); null where nothing may be asked of the server. */
val LocalTicketActions = staticCompositionLocalOf<MyTickets?> { null }
