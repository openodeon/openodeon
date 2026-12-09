# The client runtime

The scripts, built by `scripts/build-client.ts` into `dist/client/`:

| Entry | File | Loaded by |
|---|---|---|
| `index.ts` | `site.{hash}.js` | every page of the site, as `<script type="module">` |
| `preview-entry.ts` | `preview.{hash}.js` | `preview.html` of the admin's editor. It holds the runtime too, so the frame loads this one script |
| `trackers-entry.ts` | `trackers.{hash}.js` | a page of a site with trackers, after the runtime. See "Trackers and consent" |
| `insights-entry.ts` | `insights.{hash}.js` | a page of a site whose `measurement` is on, after the runtime. See "Page counters" |
| `map/index.ts` | `map.{hash}.js`, with `map-worker.{hash}.js` and `map.{hash}.css` | a page with a map, imported by the runtime. See "The map" |
| `tickets/checkout-entry.ts` | `checkout.{hash}.js` | the checkout page, alone (no runtime). See "Ticket pages" |
| `tickets/entry.ts` | `tickets.{hash}.js` | the order and ticket pages, alone (no runtime). See "Ticket pages" |

A page works without the script, form posts excepted. The runtime holds no text. Every label comes from the markup or from the alternates JSON.

## Rules for a feature

- One file, one `enhance(root)`. `enhance.ts` lists them.
- `enhance` may run any number of times. Bind listeners on the document, once (`once(name, doc)` in `dom.ts`), and look elements up when the event fires. An element the preview morph swapped in then works without a new binding.
- What a feature writes into the page, it writes again on every run from the stored state. The morph resets the banner to what the server rendered, and the `odeon:enhance` that follows puts it back.
- Read and write storage through `storage.ts` only. `localStorage` and `sessionStorage` throw in the editor's sandboxed frame. A value that cannot be stored is kept in memory until the page goes away.
- Every selector, attribute, class, storage key and event name is in `hooks.ts`.
- State the runtime sets on rendered elements goes in `RUNTIME_STATE` of `hooks.ts`, so the morph carries it over.

`odeon:enhance` on the document runs `enhance` again. `detail.root` may name the element that changed.

## Storage

| Key | Where | Value |
|---|---|---|
| `odeon.language` | `localStorage` | `{ choice?: locale, dismissed?: true }` |
| `odeon.page` | `sessionStorage` | `{ url, title }` of the last page, for the back link |
| `odeon.form.{id}` | `sessionStorage` | the answers of a form and the step shown, from a submit until the page shows the form sent or closed |
| `odeon.basket.{eventId}` | `localStorage` | the buyer's basket and held order of an event (`tickets/basket.ts`), shared by every tab; forgotten after 7 days untouched |
| `odeon.consent` | `localStorage` | `{ v: 1, at, analytics?, marketing? }`: the visitor's choice and when it was made. Written by `trackers.js` only, read for six months |

No cookie is set.

## Features

The markup is the renderer's: the tables of the package README name every hook, `hooks.ts` holds them, and nothing here assumes markup the renderer does not emit.

| Feature | File | Behaviour |
|---|---|---|
| Menu | `menu.ts` | The button toggles `aria-expanded`, `.is-open` on the menu and `.nav-open` on `<html>`. The rest of the page is `inert` while it is open. Escape, a click outside the header, a link in the menu and a resize that hides the button close it. One submenu is open at a time. The header's height is `--header-h` on `<html>`. An Escape the menu used is `preventDefault`ed |
| Languages | `languages.ts` | See below |
| Back link | `back.ts` | A visitor who came from another page of the site gets a link named after that page, and a plain click steps back in history. The name is the page's link in the header, else its remembered `<h1>` |
| Countdown | `countdown.ts` | See below |
| Carousel | `carousel.ts` | See below |
| Picture viewer | `viewer.ts` | See below |
| Forms | `forms.ts`, `pow.ts` | See below |
| Visitor filters | `filter.ts` | See below |
| Quick view | `quick.ts` | See below |
| Now | `now.ts` | See below |
| Ticket shop | `shop.ts` | See below |
| Hero video | `video.ts` | See below |
| Map | `map.ts`, `map/` | See below |
| Basket link | `basket-link.ts` | `[data-odeon-basket]`, rendered hidden, shows the stored basket's ticket count (`data-{category}` plural forms) or a live hold's time left (`data-odeon-basket-held`, every second), and follows other tabs' changes, this tab's `sale` block (`odeon-basket`) and a page the history brings back; Empty basket (`data-odeon-basket-empty`, while nothing is held) then the note and Undo for 10 seconds |
| Quantity steppers | `stepper.ts` | The `sale` style's − and + (`button[data-odeon-step]`, `aria-controls` naming its `input[data-odeon-stepper]`), shown by CSS only with the `js` class: a click steps the number input (`nextQuantity`: from 0 to `data-odeon-min`, down from it to 0, never above `max`), fires its `input` and `change`, and writes the input's label and the number into the form's `[data-odeon-stepper-status]`. A button that would do nothing is disabled. The input stays the form's control. In the block's form (`form[data-odeon-sale]`, naming the event) the quantities follow the stored basket both ways, a chosen row is marked (`data-chosen`), and the total (`data-odeon-price` per input) and Clear (`data-odeon-sale-clear`) show while something is chosen |
| Link logos | `logos.ts` | A logo of a link's site that failed to load (logo.dev has none, or is not reachable) is removed, so no gap stays before the label |
| Cards | none | `[data-card]` is one link in CSS alone. The runtime adds nothing |
| Schedule days | none | The timetable renders one day per request and its day links are plain links to `?day=`. The runtime adds nothing, and leaves `day` filters to the server while such tabs are on the page |
| Agenda and calendar | none | The server renders by `?page=`, `?month=`, `?day=`, `?season=` and `?tag=`: their links are plain links, and the runtime leaves them alone. Swapping a month in place is not built |

### Language banner

The runtime reads `script#odeon-alternates` and takes the visitor's languages in order: `navigator.languages`, or the one language the visitor picked earlier. For each it looks for the exact tag among the page's locale and the alternates, then for the same base language. The page's own locale wins a tie. If the first match is an alternate, the banner shows in that language with that alternate's `text`, `action` and `dismiss`.

- A click on a link of the switcher or on the banner's link stores the choice. The link is followed as usual. Nothing redirects.
- The dismiss button stores `dismissed` and the banner never shows again.
- An alternate without its three texts is not offered.
- A framed page never shows the banner.

### Countdown (`countdown.ts`)

```html
<section data-odeon-countdown="2027-07-08T22:00:00Z">
  <div role="timer" data-odeon-countdown-clock hidden>
    <span data-odeon-countdown-unit="days">
      <b data-odeon-countdown-value></b> <small data-odeon-countdown-label data-one="day" data-other="days"></small>
    </span>
    <span data-odeon-countdown-unit="hours">…</span>
    <span data-odeon-countdown-unit="minutes">…</span>
  </div>
</section>
```

- The server writes no figure, so a cached page is never wrong. The runtime writes the days, hours and minutes left, a started minute counting as one, then removes `hidden` from the clock.
- Each label is the `data-{category}` of its number's `Intl.PluralRules` category in the page's locale, `data-other` when that form is missing.
- One timer per document. It fires when a minute of the nearest target is used up, which is also when a target passes.
- Once the target has passed the block's root gets `hidden`. The server renders no countdown from then on.
- A target that does not parse leaves the block as rendered.

### Carousel (`carousel.ts`)

```html
<div data-odeon-carousel>
  <div data-odeon-carousel-track role="region" aria-label="…" tabindex="0"><figure>…</figure><figure>…</figure></div>
  <button type="button" data-odeon-carousel-previous aria-label="…" hidden>‹</button>
  <button type="button" data-odeon-carousel-next aria-label="…" hidden>›</button>
</div>
```

- The track scrolls sideways with scroll snap, by touch, wheel and keyboard, with or without the runtime. Its children are the slides.
- The buttons are rendered `hidden`. The runtime shows them while the track has something to scroll, on load, on resize and after a morph.
- A click moves the track to the next place it can rest at, around at both ends. Slides near the end share the last resting place, so every click moves.
- The move is smooth unless motion is off (`data-motion="off"` or reduced motion). Nothing plays by itself.

### Picture viewer (`viewer.ts`)

```html
<section data-block-id="…">
  <figure><a href="{the image, up to 1920 wide}" title="View full screen" data-odeon-picture><img alt="…"></a></figure> …
  <dialog aria-label="…" data-odeon-viewer>
    <div><p aria-live="polite" data-odeon-viewer-position="{index} of {count}" hidden></p><form method="dialog"><button aria-label="Close">×</button></form></div>
    <div data-odeon-viewer-track></div>
    <button type="button" data-odeon-viewer-previous aria-label="…" hidden>‹</button>
    <button type="button" data-odeon-viewer-next aria-label="…" hidden>›</button>
  </dialog>
</section>
```

- A plain click on `a[data-odeon-picture]` fills the track of its block's `dialog[data-odeon-viewer]` with one slide per such link of the block, in order (a `<div>` holding an `<img>` of the link's address with the alt text of the link's image, fetched once it is the picture shown or one beside it), calls `showModal` and puts the row on the picture clicked. This is what the apps do on a tap: the picture full screen on black, among the block's pictures.
- The track scrolls sideways with scroll snap, one picture a page, so a finger swipes between them. The buttons, and the left and right arrow keys while a viewer is open, move one picture, around at both ends, smoothly unless motion is off. The stylesheet shows the buttons only where a pointer hovers.
- With several pictures the runtime shows the buttons and the position line, written from the attribute's text with the numbers in the page's locale, again whenever the row scrolls.
- The close button (a `<form method="dialog">`), Escape and a click anywhere but on the picture (fitted to the screen, so the black beside it is not the picture) or a button close it. Closing empties the track.
- A modified click, a browser without `showModal` and every click in a frame follow the link, which is the image itself. No history entry is made: Back leaves the page.
- Zooming is the browser's own (a pinch). The viewer has no zoom of its own.

### Visitor filters (`filter.ts`)

```html
<section data-odeon-filtered>
  <div data-odeon-filters>
    <div data-odeon-filter-search hidden><input type="search"></div>
    <!-- layout `chips`: one filter of at most six options -->
    <div class="chips" role="group" aria-label="Genre" data-odeon-filter="tag">
      <a href="/lineup?tag={id}" role="checkbox" aria-checked="false" data-odeon-filter-value="{id}">Rock</a>
    </div>
    <!-- layout `bar`: a control per filter -->
    <details data-odeon-filter="day" data-odeon-filter-name="Day">
      <summary aria-label="Day" data-one="Day, # selected" data-other="Day, # selected">
        <span data-odeon-filter-label>Day</span><span data-odeon-filter-badge hidden>0</span>
      </summary>
      <div>
        <a data-odeon-filter-clear aria-disabled="true">Clear</a>
        <div data-odeon-filter-find hidden><input type="search"></div>
        <a href="/lineup?day=2027-07-09" role="checkbox" aria-checked="false" data-odeon-filter-value="2027-07-09">
          <span data-odeon-filter-text>Friday, July 9</span><span data-odeon-filter-count>12</span>
        </a>
        <div data-odeon-filter-foot hidden><button type="button" data-odeon-filter-show data-one="Show # result" data-other="Show # results">Show 30 results</button></div>
      </div>
    </details>
    <div role="status" data-odeon-filter-status>
      <p hidden><span data-odeon-filter-results data-one="# result" data-other="# results">30 results</span> <a href="/lineup" data-odeon-filter-clear-all>Clear all</a></p>
    </div>
  </div>
  <div data-odeon-filter-group>
    <li data-odeon-item data-odeon-tags="{id} {id}" data-odeon-days="2027-07-09" data-odeon-types="{id}" data-odeon-places="{id} {id}" data-odeon-name="Les Étoiles">…</li>
  </div>
  <div role="status" data-odeon-filter-empty hidden><p>Nothing matches these filters.</p><a href="/lineup" data-odeon-filter-clear-all>Clear all</a></div>
</section>
```

- The picks are the page's: `type`, `tag.<kind>` (one per tag kind an activities block filters by), `tag`, `day`, `place`, each any number of values, and `q`. `tag` and every `tag.<kind>` read `data-odeon-tags`, `day` reads `data-odeon-days`, `type` `data-odeon-types` and `place` `data-odeon-places`. They start as what the server rendered (the options with `aria-checked="true"`) and the address's `q`, and are kept per document, so `enhance` after a morph puts them back.
- A plain click on an option toggles its value. "Clear" drops its filter's pick, "Clear all" the block's picks and its search. The picks go into the address with `replaceState` (no history entry, `page` dropped), each written `a,b` in the options' order (`writeFilterPick`), and every block is applied: `hidden` on items (`filterKeeps` of the schema's `filters.ts`, and the search), on groups left empty and on the empty state; each option's `aria-checked`, count (`filterCounts`, over what the search keeps) and address; `aria-disabled` without `href` on an option of the bar that would keep nothing and is not picked (a click on it does nothing), unless the filters are `[data-odeon-filter-undimmed]` (a timetable's: it counts the day shown, but a pick holds across days); each control's label (the name, the one option picked, or the name and the badge), its `aria-label` and its "Clear"; the status line, shown while a pick or the search narrows the list and something is kept (when nothing is, the empty state, also `role="status"`, takes its place); "Show N results"; the addresses of "Clear all". The control is highlighted in CSS (a tint of the primary colour) while one of its options is checked.
- Space on an option toggles it, as on a checkbox.
- A block follows a pick only for the values it offers. A block without the search box ignores `q`.
- The search box, each panel's own search field (past ten options) and the panels' footers are shown here. The search matches `data-odeon-name` with `fold`: no case, no accents; a panel's field hides the options whose text it does not hold.
- A text with a count is written from the element's `data-{category}` form for the count's `Intl.PluralRules` category in the page's locale (`data-other` when that form is missing), `#` replaced by the number.
- A filter of the bar is a `<details>`. Opening one closes the others. Where the panel is a bottom sheet (`FILTER_SHEET_MEDIA`, the stylesheet's `max-width: 40rem`) the first option takes the focus; the page does not scroll under it (CSS). A popover that would leave the screen gets `data-odeon-filter-end` and opens towards the other side. Escape and "Show N results" close it and give the focus back to its `summary`; a click outside lands on the control's backdrop (`summary::before`) and closes it, with or without the runtime.
- A promo (`[data-odeon-promo]`) in the block stays only while it is the first and a pick leaves an item out; none stays when nothing matches.
- While the page holds `[data-odeon-param="day"]` (a timetable's day tabs), the options, "Clear" and "Clear all" of a block with a `day` filter are followed as links, since the server renders by the day.
- The agenda and the calendar draw their tag filter the same way, without `data-odeon-filtered`: the runtime follows their links, and only opens and closes their panels.

### Quick view (`quick.ts`)

- A plain click on `a[data-odeon-quick]` fetches the page, takes its `[data-odeon-detail]`, imports it into the `[data-odeon-quick-body]` of the block's `dialog[data-odeon-quick-dialog]`, points `a[data-odeon-quick-open]` at the page and calls `showModal`. It then fires `odeon:enhance` on the dialog, so what it holds is enhanced like the page.
- The link has `aria-busy` while the page loads. A page is fetched once per visit. A second click meanwhile wins.
- A response that is not 200, a redirect, a page without a detail and a failed fetch follow the link. So do a modified click, a browser without `showModal` and every click in a frame.
- A click on the dialog itself, which is its backdrop, closes it. The close button is a `<form method="dialog">`.
- The detail's `<h1>` becomes an `<h2>` with the same classes in the panel, so the document keeps one `<h1>`.
- Opening pushes one history entry with the detail page's address and the state `{ odeonQuick: 1 }` (it replaces the entry when the current one is already the panel's). A reload or a shared link then shows the page itself. `popstate` to an entry that is not the panel's closes every open panel; `popstate` to the panel's entry (Forward) opens it again without a new entry, or follows the address when no link on the page leads there. The dialog's `close` (button, Escape, backdrop), caught in the capture phase since it does not bubble, calls `history.back()` while the current entry is the panel's, so opening and closing leaves the history as it was.
- The page does not scroll under the panel: the stylesheet has `html:has(.quick[open]){overflow:hidden}`.

### Now (`now.ts`)

- A `[data-session-id]` whose `<time>` has a start and `data-odeon-time-end` gets `data-odeon-now` while now is from its start to before its end, unless it is cancelled (`data-cancelled`).
- In a `.schedule-scroll[data-odeon-axis]` the runtime keeps one `.schedule-now` line (marked `data-odeon-runtime`, `aria-hidden`) at `--m` whole minutes from the ruler's start, while now is on the ruler, and removes it otherwise. The first time it draws one it scrolls the timetable sideways to centre it. The page does not scroll.
- One clock per document, on the minute.

### Ticket shop (`shop.ts`)

The `shop` variant of the tickets block frames a provider's checkout and loads none of its scripts, so the runtime does what that script would for the frame.

- One `message` listener per window. A message is read only when its `source` is the window of a `[data-odeon-shop] iframe` and its origin is that provider's: `https://checkout.notikumi.com`, or `weezevent.com` and its subdomains over https.
- Notikumi runs the iframe-resizer child. The runtime sends it the init message when the frame loads, and again after one and three seconds until a size arrives, then sets the frame's `block-size` from each size message (300 to 20,000 pixels). `___scroll_to_ntk_iframe` scrolls the frame into view.
- Weezevent posts `{ type, payload }`: `resize`, `scroll`, `redirect` (followed only to an `https://` address), and `parent-url` and `piglet-info`, which get an answer. The parent address given is the page's origin and path, without its query. The older module's `weezuniq{id}-{height}`, `SCROLLIFRAME` and `SCROLLFORM-{offset}` strings are read too.
- A page address with `#weez_…` fragments, which is how a buyer comes back from payment, passes them to the Weezevent frame once.

### Hero video (`video.ts`)

- `video[data-odeon-video]` is rendered muted, looping, without `autoplay` and with `preload="none"`. Nothing is fetched until the runtime plays it.
- `videoWelcome(doc)`: motion is allowed (`motionAllowed`), `navigator.connection.saveData` is not set and the connection is not `2g` or `slow-2g`. Otherwise the runtime leaves the video alone and the photo stays.
- An `IntersectionObserver` plays the video while it is in view and pauses it out of view. Without the observer it plays at once.
- `playing`, `pause` and `ended` set or remove `data-odeon-playing` on the video's `<section>`, show the toggle button on the first play, and set its `aria-pressed` and its label from `data-pause-label` or `data-play-label`. The attribute is in `RUNTIME_STATE`, so an edit in the preview does not fade the video out.
- A click on the button pauses or resumes. A visitor's pause holds when the hero comes back into view.

### The map (`map.ts`, `map/`)

The runtime holds only the hook (`map.ts`). The map is `map.{hash}.js` (`map/index.ts`): MapLibre GL JS, the PMTiles protocol and the selection filters of `@openodeon/map-style/runtime`, outside the runtime's 20 KB (its own budget is in `scripts/client-size.ts`).

- The hook imports the module named by `data-odeon-map-module` when a `[data-odeon-map]` comes within a screen of the viewport, or at once when the address has `?feature=`. Without WebGL, without the attribute, or when the import fails, it sets `hidden` on every frame: the list is the page.
- The module links `map.{hash}.css` once, starts MapLibre's worker from `map-worker.{hash}.js` beside it (a module worker of this origin: no `blob:`, no `eval`), and registers `pmtiles://` and `odeon-glyphs://` (a glyph range that is not there draws nothing).
- It reads the frame's `MapConfig`: the server's style by URL, or the style the page holds (`fallback`); every URL of the style is read through `rewrite` and made absolute. It limits the camera to `bounds`, fills the `features` source, adds the uploaded icons as 64 × 64 images at pixel ratio 2, frames the features when `fit`, adds zoom, compass, locate (the position is asked for only when pressed) and the compact attribution. An `inline` map takes zoom with a modifier or two fingers (cooperative gestures) and does not rotate; a `full` one takes every gesture. With reduced motion nothing animates.
- A click hit-tests the feature layers and selects with `mapSelectionFilters`: the row gets `data-odeon-map-selected`, the address `?feature=<id>` (`replaceState`), and the row's `a[data-odeon-quick]` is clicked, which opens the quick view; a feature without one shows its name in a popup. A click on nothing clears the selection. A row's `button[data-odeon-map-show]` flies to its feature and selects it. On load, `?feature=` selects.
- A frame whose config changed (the preview's morph) is drawn again; MapLibre's container is marked `data-odeon-runtime`, so the morph keeps it otherwise.

### Forms (`forms.ts`, `pow.ts`)

```html
<div id="form-{key}-error" role="alert" tabindex="-1" data-odeon-form-error>…</div>
<form method="post" action="/_/forms/{formId}" data-odeon-form="{formId}" data-odeon-form-challenge="/_/forms/{formId}/challenge" data-odeon-form-messages='{"required":"…"}'>
  <div data-odeon-form-progress hidden><p data-odeon-form-progress-text="Step {step} of {total}" tabindex="-1"></p><div data-odeon-form-progress-bar></div></div>
  <div data-odeon-form-step>
    <div data-odeon-field="{field key}" data-odeon-field-type="text" data-odeon-required><input name="{field key}"></div> …
  </div>
  <div data-odeon-form-step data-odeon-field="{step key}" data-odeon-field-type="step" data-odeon-show-if="{field key}" data-odeon-show-in='["yes"]'>
    <h3 tabindex="-1">…</h3> …
  </div>
  <div data-odeon-field="_consent" data-odeon-field-type="consent"><input type="checkbox" name="_consent" value="yes" required></div>
  <input type="text" name="_hp" tabindex="-1" autocomplete="off">
  <input type="hidden" name="_next" value="/contact">
  <input type="hidden" name="_pow" value="">
  <input type="hidden" name="_locale" value="en">
  <button type="button" data-odeon-form-back hidden>Back</button>
  <button type="button" data-odeon-form-continue hidden>Continue</button>
  <button type="submit" data-odeon-busy-text="Sending…">Send</button>
</form>
<!-- after ?sent={key}, in place of the two above -->
<div role="status" tabindex="-1" data-odeon-form-sent="{formId}">…</div>
<!-- a closed form, in place of the two above -->
<div data-odeon-form-closed="{formId}">…</div>
```

- The challenge comes from `data-odeon-form-challenge`, which the block writes as the action with `/challenge` appended (under the preview base in a preview): `GET /_/forms/{formId}/challenge` answers `{ challenge, bits }`. A form without the attribute gets the same address from its action.
- The runtime fetches and solves it on the first focus inside the form. On submit it waits for the answer, writes `{challenge}:{n}` into `_pow` and posts. Without an answer it posts an empty `_pow` and the handler says `reason=verify`. A solution older than 15 minutes is replaced.
- The solver is its own SHA-256, run in slices of 10 ms on the main thread. A worker would need a second script file under `script-src 'self'`, and `crypto.subtle` is slow over many short messages and missing outside a secure context. 16 bits take a few tens of milliseconds.
- While the post is on its way the form has `aria-busy="true"`, its submit and Back buttons `aria-disabled="true"`, a button with `data-odeon-busy-text` shows that text, and a second submit, Back and Continue do nothing. The answer is another page. When none comes (no answer, a `204`), the form is given back after `SEND_TIMEOUT_MS` (30 s), and also when the page returns from the back/forward cache.
- Dirty. The runtime sets `data-odeon-form-dirty=""` on a form at the first `input` or `change` inside it, and when it puts parked values back. An app that shows the form's page in a sheet reads `document.querySelector("[data-odeon-form-dirty]") !== null` before closing. The sent and the closed outcome hold no form, so nothing is dirty there.
- On submit the runtime stores the controls whose name does not start with `_` under `odeon.form.{formId}` in `sessionStorage`, by `name` (the form's field keys), password and file inputs left out: a text, a lone checkbox's state, the chosen value of a radio group (empty for none), the chosen values of a group of checkboxes, and under `_step` the step shown. The consent box is `_consent`, so consent is given anew with each post. Whenever a page shows the form again, with `?error=` or without (a reload after a post that never answered, as an app's web view does to retry), the values go back into every block that shows it, and the form is `data-odeon-form-dirty`. The entry stays until the form shows sent or closed. The form then opens on the step of the first control the server refused that shows with those answers, else on the step parked.
- Conditions. An element whose wrapper has `data-odeon-show-if` shows while `formVisibleKeys` (`src/form-rules.ts`, the one file of the renderer the runtime bundles; the server's one rule) says so, checked again on every `input` and `change`. One that does not show is `hidden` and its controls are `disabled`: not posted, not checked.
- Steps. A form with `[data-odeon-form-step]` shows one at a time: `data-odeon-form-stepped` on the form, `hidden` on the other steps, the progress line ("Step 2 of 3", and one segment of the bar per step) shown while two steps or more count, Back and Continue, and the submit button and the consent box on the last step. A step its condition hides is skipped and not counted. Moving puts the focus on the step's title, which the progress line describes, else on the progress line, and scrolls the top of the form into view when it is out of it. Enter in a field of an earlier step continues.
- Checks. A form with `data-odeon-form-messages` is `novalidate`: the browser's own checks would stop on a control of a hidden step. Continue checks the answers of the step and a submit all of them with `formFieldError`, the server's rules. A refused element gets the server's message for its code (a number out of its bounds, the wrapper's `data-odeon-range-text`) in `p.form-field-error#{id}-error`, `aria-invalid` on its controls and the message's id added to `aria-describedby`; the first takes the focus, and its step opens. An answer being changed loses its error, the server's too.
- A link of the error summary to a field of another step opens that step, then focuses the field. A field that hides (its condition, or its step's) loses its error and its line of the summary; a summary left without a line says the general sentence of its `data-odeon-form-error-text`.
- With `?error=` the runtime focuses `[data-odeon-form-error]` (the summary, or the closed notice after `reason=closed`), and with `?sent=` the `[data-odeon-form-sent]` message. Where the message or a closed notice (`[data-odeon-form-closed]`) stands, the form's entry is deleted. A browser that already focused the summary as the fragment's target is left alone.
- A form without a `_pow` input posts natively.
- In a frame a form posts nothing and fetches nothing. Steps, conditions and checks work there, and so does everything else when `sessionStorage` throws (a sandboxed frame without an origin): the parked values are then kept in memory.

## Ticket pages (`checkout.{hash}.js`, `tickets.{hash}.js`)

The checkout (`tickets/checkout.ts`) loads `checkout.{hash}.js` alone, and the order and ticket pages (`tickets/order.ts`) `tickets.{hash}.js`: each under its own 20 KiB budget. Each page has its data block, `script#odeon-checkout`, `#odeon-order` or `#odeon-ticket`, with its strings (each `{name}` filled here), its addresses and what the page knows of the catalog. The basket and its rules are `tickets/basket.ts`; what a code makes of prices before holding is `tickets/code.ts`; the QR code of a ticket is `tickets/qr.ts` (`lean-qr`, black on white with a quiet zone of 4 modules); the proof of work is `pow.ts` and the form rules `form-rules.ts` of the schema. CONTRACT.md ("On the website" under Ticketing) says what the pages do.

## Trackers and consent (`trackers.{hash}.js`)

A page of a site with trackers carries `script#odeon-trackers` (`{ trackers: [{ kind, value, host? }], categories, tickets }`), the banner and this module. Nothing here is part of `site.js`.

| File | Holds |
|---|---|
| `trackers.ts` | `startTrackers(doc)`: reads the data block, starts what needs no consent, sets Google's consent mode, wires the banner, starts a category's trackers when it is turned on |
| `consent.ts` | The stored choice, Global Privacy Control, and the banner |
| `vendors.ts` | One function per kind: the stub its vendor's script expects, the script's address, the first calls |
| `ticket-click.ts` | The `ticket_click` event |

- Every category is off until the visitor turns it on. Under Global Privacy Control advertising is never asked about and never on.
- The banner (`[data-odeon-consent]`) is shown while a category asked about has no answer. `[data-odeon-consent-action]` is `accept`, `refuse`, `choose` or `save`. `choose` shows `[data-odeon-consent-choices]`, a checkbox per `data-odeon-consent-category`. `button[data-odeon-consent-open]` in the footer reopens it with the current choice.
- A kind starts once per page, with every id of that kind. Its script is a `<script async>` appended to the head, from the vendor's address. No inline script is used, so the hosts are all the page's policy has to allow.
- `gtag` pushes the `arguments` object, as Google's snippet does: the library tells a command from data by it. Consent mode's `default` is pushed before any script of Google's loads, and `update` on every choice.
- A category turned off after one of its trackers ran reloads the page.
- A framed page starts nothing.
- A click or a middle click on a link to one of `tickets` (same host, and under the shop's path when the shop is on the page's own host) is reported to what is loaded: the data layer, gtag when Analytics or Ads was configured, `fbq`, `ttq`, `plausible`, `umami` and `_paq`.

Adding a kind: a row in `TRACKER_KINDS` of `packages/schema/src/trackers.ts` with its hosts, a function in `VENDORS` and its consent in `VENDOR_CONSENT`. `client/test/vendors.test.ts` fails when the three disagree, or when a loader asks for a host its kind does not list.

## Page counters (`insights.{hash}.js`)

A page of a site whose `measurement` is on carries `script#odeon-insights` (`{ page, path, view?, tickets }`) and this module, `insights.ts`. Nothing here is part of `site.js`. It posts `{ v: 1, m, k?, id?, view?, ref?, path? }`, the page view's `path` taken from the data block, never from the address bar, to `/_/hit` on the page's own origin with `navigator.sendBeacon`, else `fetch` with `keepalive`, and reads no answer.

- One `page_view` per page load, with the page's id, the path the data block names, the entity of a detail page as `view`, and as `ref` the page's `utm_source`, else the referring host when it is not the page's own. Never the referrer's path.
- An `impression` when a `[data-odeon-partner]` element is at least half visible for one second without a break (an `IntersectionObserver` at 0.5 and a timer; a hidden tab breaks it), once per partner and page view.
- An `impression` when a promo (`[data-odeon-promo]`) is half visible for one second without a break, once per page view and slot, sent twice: `k: "promo"` with its id and `k: "promo_slot"` with `{id}:{slot}` (`data-odeon-promo-slot`), the id in lowercase.
- A `click` on a link inside a `[data-odeon-partner]` element or a promo (a promo's under both kinds), and a `ticket_click` on a link to one of `tickets` (as `ticket-click.ts` decides, whether or not the site has trackers). Middle clicks count.
- A `map_open` when a `[data-odeon-map]` frame is first at least half visible, once per page view.
- No cookie and no storage: nothing ties one page view to the next. Nothing is sent when `navigator.webdriver` is set.

## The preview frame

`preview.html` of the admin loads `preview.{hash}.js` and has an empty body. The messages are in `src/preview-messages.ts`, exported as `@openodeon/renderer-web/preview-messages`.

| File | Holds |
|---|---|
| `bridge.ts` | Takes `odeon:render` and `odeon:reveal`, answers `odeon:ready`, `odeon:rendered` and `odeon:render-error` |
| `morph.ts` | `morphDocument`: `<html>` attributes, `<head>` children matched by `outerHTML`, `<body>` through idiomorph with `RUNTIME_STATE` carried over |
| `preview.ts` | Clicks and keys: `odeon:select`, `odeon:open`, `odeon:escape` |

- On start the bridge marks what `preview.html` has in its head with `data-odeon-runtime`, adds one `<style>` for the outline, and posts `odeon:ready`.
- `odeon:render` morphs the document, fires `odeon:enhance` and answers with the same `id`. The morph never takes over a script that would run. JSON data blocks pass.
- `odeon:reveal` sets `data-odeon-revealed` on the block or region and scrolls it into view. A reveal with no target clears it.
- A click posts `odeon:select` with the innermost `[data-block-id]`, else the region. A link to a path of the same origin posts `odeon:open` with `path` and `query` as the renderer wrote them. The editor strips its own base and locale prefix. Other links do nothing, `#anchors` scroll, forms post nothing.
- Origin. `preview.html` is served with `frame-ancestors 'self'`, so its parent can only be a page of the origin its own address has. The bridge accepts a message when `event.source` is `window.parent` and `event.origin` is that origin, and posts to that origin. A document without an http address falls back to the source check and `*`.

## Tests

`client/test/`, vitest with jsdom. The markup is the renderer's own: the golden documents of `test/golden/`, and the home page in the states of `test/documents.ts`, rendered when a test asks for one. So a change of the shell or of a block that breaks the runtime fails here: `blocks.test.ts`, `countdown.test.ts` and the `forms-*.test.ts` files run over the home page of the fixture site, which holds every block, as its goldens hold it and in those states (`home-before`, `home-carousel`, `home-error`, `home-sent`). `time.test.ts` and `blocks.test.ts` run with the device in `America/New_York`.
