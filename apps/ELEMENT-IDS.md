# Element ids of the iOS and Android apps

An element has the same id in both apps (iOS `accessibilityIdentifier`, Android `testTag`), so a
Maestro flow that names elements by `id:` drives either. One id a line: grep this file
(`grep -n 'sale' apps/ELEMENT-IDS.md`). How to drive the apps is in [`DEVELOPING.md`](DEVELOPING.md).

## The shell and content

- `tab.<tab id>`
- `screen.<screen id>`
- `session.<id>`
- `participant.<id>`
- `place.<id>`
- `schedule.day.<yyyy-mm-dd>`
- `detail.favorite`
- `open.search`
- `search.clear`: the button that empties a search field, there while it has text; the system draws its own in iOS's search screen and filter sheet
- `more.favorites`
- `filter.<id>`
- `map.row.<id>`
- `picture.close`

## openodeon Go

- `go.start`: the start screen; `go.error.<expired|invalid|offline|unsupported>` when a link did not open
- `go.scan`, `go.paste`: the start screen's two buttons; `go.retry` when the server was not reached
- `go.notice`: the note under them (the clipboard held no link)
- `go.cancel`: while a link is being opened
- `go.button`: the preview button (hidden until the person shows it; `run.sh --go` shows it)
- `go.menu`
- `go.reload`
- `go.launch.show`: the menu's Show launch screen
- `go.launch`: the draft's launch screen over the shell; a tap ends it
- `go.close`

## Forms

- `form.open.<form key>`
- `form.sheet`
- `form.close`
- `form.retry`
- `form.discard.confirm`, `form.discard.keep`: Android only (the question is the system's dialog on iOS)

## Tickets

- `more.tickets`: first under More
- `more.tickets.today`: its Show ticket while a ticket is usable today
- `open.tickets`: the bar's button without a More tab
- `tickets.list`
- `tickets.claimed`
- `ticket.<ticketId>`
- `ticket.qr`
- `ticket.share`
- `ticket.remove`
- `ticket.remove.confirm`
- `ticket.byEmail`: on a ticket the address brought
- `session.buy`: opens the session's sheet
- `session.sale.sheet`
- `session.sale.close`
- `session.ticket.<ticketId>`
- `session.book`
- `session.book.pass.<ticketId>`
- `booking.cancel.<bookingId>`

## Choosing tickets

- `sale.type.<ticketTypeId>`: a card; a tap chooses one, a tap on a chosen one leaves it out
- `sale.type.<id>.minus`
- `sale.type.<id>.plus`
- `sale.type.<id>.count`
- `sale.bar`
- `sale.total`
- `sale.clear`: drops the whole choice
- `sale.undo`: puts it back, for a few seconds
- `sale.buy`: the bar's Continue; also My tickets' empty state's button
- `sale.owned`: the `sale` block's "You have N tickets · View"

## Finding tickets by email

- `tickets.email.open`
- `tickets.email.field`
- `tickets.email.send`
- `tickets.email.code`
- `tickets.email.verify`
- `tickets.email.resend`
- `tickets.email.close`
- `tickets.email.error`
- `tickets.email.linked`: the address in My tickets
- `tickets.email.change`
- `tickets.email.remove`
- `tickets.email.remove.confirm`
- `tickets.email.lapsed`

## Notifications

- `push.prompt.allow`: the sheet's button, which leads to the system's prompt or, once that cannot show, to the system's settings
- `push.prompt.later`
- `push.off`: the row at the top of the favorites and of My tickets while notifications are off
- `push.off.turnOn`
- `settings.push`, `settings.push.turnOn`, `settings.push.openSettings`

## Settings

- `settings.language`, `settings.timeFormat`, `settings.reminders`: a menu button on iOS, a group of rows on Android, where the option is tapped by its text

## openodeon Scan

- `scan.pair.camera`
- `scan.pair.paste`
- `scan.pair.submit`
- `scan.lists`
- `scan.list.<listId>`
- `scan.sync`
- `scan.status`
- `scan.scanner`
- `scan.result`
- `scan.result.dismiss`
- `scan.torch`
- `scan.offline`
- `scan.undo`
- `scan.counts`
- `scan.search.open`
- `scan.search.field`
- `scan.search.clear`
- `scan.search.row.<ticketId>`
- `scan.checkin`
- `scan.device.open`
- `scan.sourceCode`
- `scan.unpair`
- `scan.unpair.confirm`
- `scan.link.paired.ok`: Android, the dialog of an invite link on a paired scanner
- `scan.debug.code`: a Debug build's field that takes a ticket's secret as if the camera had read it
- `scan.recent`, `scan.undo.<nonce>`: iOS only, the recent scans to undo
- `scan.notice`, `scan.queued`, `scan.pair.notice`, `scan.pair.error`: iOS only
