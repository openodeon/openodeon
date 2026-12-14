/**
 * `schedule@1`. The list: sessions under a heading per day or per place. The timetable: day tabs
 * (or the compact day picker), then a ruler and one lane per place inside one sideways scroller. A
 * minute is `--schedule-min` wide; a session sits at `--m` minutes from the ruler's start, `--d`
 * minutes long, on `--row`. The ruler has `--schedule-pad` of room before its first hour and after
 * its last, so no session touches the places' names or the scroller's end. The agenda: months, days as a date column beside their rows, each row
 * edged in its category's `--category`. The calendar: a table of weeks, a day's sessions as dots
 * and, from 600 pixels, titles.
 */
export const scheduleCss = `
.schedule-set+.schedule-set{margin-block-start:2rem}
.schedule-group{font-size:1.25rem;margin-block:0 .5rem}
.session[data-odeon-now]{background:color-mix(in srgb,var(--accent) 10%,transparent)}
.schedule-slot[data-odeon-now]>a,.schedule-slot[data-odeon-now]>span{background:color-mix(in srgb,var(--accent) 22%,var(--surface))}
.schedule-now{position:absolute;inset-block:0;inset-inline-start:calc(var(--schedule-lane) + var(--schedule-pad) + var(--m) * var(--schedule-min));z-index:2;inline-size:2px;background:var(--primary-icon);pointer-events:none}
.sessions{list-style:none;margin:0;padding:0;border-block-start:1px solid var(--line)}
.session{display:grid;grid-template-columns:minmax(7rem,9.5rem) 1fr;column-gap:1rem;padding-block:.85rem;border-block-end:1px solid var(--line)}
.session time{color:var(--accent-text);font-weight:700}
.session-tba{color:var(--muted)}
.session-title{grid-column:2;font-weight:700}
.session-title a{text-decoration:none}
.session-title a:hover{text-decoration:underline}
.session[data-label-only] .session-title,.session[data-label-only] time,.schedule-slot[data-label-only] .schedule-slot-name,.agenda-row[data-label-only] .agenda-title,.schedule-untimed [data-label-only] .schedule-untimed-name{font-weight:400}
.session[data-label-only] time{color:var(--text)}
.session-place{grid-column:2;margin:0;color:var(--muted)}
.session-cancelled,.schedule-slot-cancelled,.schedule-untimed-cancelled{font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text)}
.session-cancelled{grid-column:2;justify-self:start}
.session-cancelled[data-status="soldOut"],.session-cancelled[data-status="fewLeft"],.schedule-slot-cancelled[data-status="fewLeft"],.schedule-untimed-cancelled[data-status="fewLeft"]{color:var(--accent-text)}
.session-buy{grid-column:2;justify-self:start;font-size:.85rem;font-weight:700;padding-block:.25em;padding-inline:.8em;border:1px solid var(--primary-text);border-radius:var(--radius);color:var(--primary-text);text-decoration:none}
.session-buy:hover{background:var(--primary);color:var(--on-primary)}
.session-buy.is-sold-out{border-color:var(--line);color:var(--muted);background:none}
.session[data-cancelled] .session-title,.schedule-slot[data-cancelled] .schedule-slot-name,.schedule-untimed [data-cancelled] .schedule-untimed-name{text-decoration:line-through;color:var(--muted)}
.session[data-cancelled] time,.schedule-slot[data-cancelled] .schedule-slot-time{color:var(--muted)}
.schedule-slot[data-cancelled]>a,.schedule-slot[data-cancelled]>span{opacity:.75}
.schedule-slot[data-cancelled]>*::before{background:var(--muted)}
.schedule-timetable{--schedule-min:3.2px;--schedule-lane:9rem;--schedule-row:3.85rem;--schedule-pad:.75rem}
.schedule-days{display:flex;gap:.4rem;overflow:auto;padding-block:.2rem .8rem;font-family:var(--font-display);text-transform:uppercase;font-size:.85rem;letter-spacing:.06em}
.schedule-days a{white-space:nowrap;text-decoration:none;padding-block:.6em;padding-inline:1.1em;border-radius:var(--radius);background:var(--surface);color:var(--muted)}
.schedule-days a:hover{color:var(--text)}
.schedule-days a:focus-visible{outline-offset:-3px}
.schedule-days a[aria-current]{background:var(--primary);color:var(--on-primary)}
.schedule-scroll{position:relative;overflow:auto;overscroll-behavior-inline:contain;scrollbar-width:thin;scrollbar-color:var(--surface-2) transparent;padding-block-end:.6rem}
.schedule-scroll:focus-visible{outline-offset:-3px}
.schedule-axis,.schedule-lane{display:grid;grid-template-columns:var(--schedule-lane) calc(var(--minutes) * var(--schedule-min) + 2 * var(--schedule-pad));inline-size:max-content;min-inline-size:100%}
.schedule-axis{block-size:1.8rem}
.schedule-corner,.schedule-lane-name{position:sticky;inset-inline-start:0;z-index:3;background:var(--bg)}
.schedule-hours{position:relative;border-block-end:1px solid var(--line)}
.schedule-hour{position:absolute;inset-block-start:.25rem;inset-inline-start:calc(var(--schedule-pad) + var(--m) * var(--schedule-min));block-size:1.3rem;padding-inline-start:.35rem;border-inline-start:1px solid color-mix(in srgb,var(--accent-text) 35%,transparent);font-size:.75rem;font-weight:700;line-height:1.3rem;color:var(--accent-text);white-space:nowrap}
.schedule-lane{min-block-size:calc(var(--rows,1) * var(--schedule-row) + .35rem);border-block-end:1px solid var(--line)}
.schedule-lane-name{display:flex;align-items:center;margin:0;padding-block:.7rem;padding-inline:0 .6rem;border-inline-end:1px solid var(--line);font-family:var(--font-body);font-size:.85rem;font-weight:700;line-height:1.2;letter-spacing:0}
.schedule-lane-name a,.schedule-untimed a{text-decoration:none}
.schedule-lane-name a:hover,.schedule-untimed a:hover{color:var(--accent-text)}
.schedule-lane-track{position:relative;list-style:none;margin:0;padding:0;background:repeating-linear-gradient(90deg,color-mix(in srgb,var(--text) 6%,transparent) 0 1px,transparent 1px calc(60 * var(--schedule-min))) var(--schedule-pad) 0}
.schedule-slot{position:absolute;inset-block-start:calc(.35rem + var(--row,0) * var(--schedule-row));inset-inline-start:calc(var(--schedule-pad) + var(--m) * var(--schedule-min));inline-size:calc(var(--d) * var(--schedule-min) - 2px);block-size:3.5rem}
.schedule-slot>a,.schedule-slot>span{display:flex;flex-direction:column;justify-content:center;gap:.1rem;block-size:100%;position:relative;padding-block:.25rem;padding-inline:calc(.5rem + 3px) .5rem;background:var(--surface);border-radius:min(var(--radius),.6rem);text-decoration:none;overflow:hidden}
.schedule-slot>*::before{content:"";position:absolute;inset-block:0;inset-inline-start:0;inline-size:3px;background:var(--accent-icon)}
.schedule-slot[data-label-only]>*::before{content:none}
.schedule-slot[data-label-only]:not([data-odeon-now])>*{background:var(--bg);box-shadow:inset 0 0 0 1px var(--line)}
.section-surface .schedule-slot[data-label-only]:not([data-odeon-now])>*{background:var(--surface)}
.schedule-slot>a:hover{background:var(--surface-2)}
.schedule-slot>a:focus-visible{outline-offset:-3px}
.schedule-slot-name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:.85rem;font-weight:700;line-height:1.15;overflow-wrap:anywhere}
.schedule-slot-time{font-size:.72rem;color:var(--muted);white-space:nowrap}
.schedule-slot-cancelled{font-size:.65rem;line-height:1}
.schedule-untimed ul{list-style:none;margin:0;padding:0;display:grid;gap:.4rem}
.schedule-untimed-name{font-weight:700}
.schedule-untimed-place{color:var(--muted)}
.section-surface .schedule-corner,.section-surface .schedule-lane-name{background:var(--surface)}
.section-surface .schedule-slot>a,.section-surface .schedule-slot>span,.section-surface .schedule-days a:not([aria-current]){background:var(--surface-2)}
.section-accent .schedule-corner,.section-accent .schedule-lane-name{position:static;background:none}
.schedule-daynav{display:flex;align-items:center;gap:.4rem;padding-block:.2rem .8rem}
.schedule-daynav-step{display:grid;place-items:center;flex:none;inline-size:2.75rem;block-size:2.75rem;border-radius:var(--radius);background:var(--surface);color:var(--text);font-size:1.4rem;line-height:1;text-decoration:none}
a.schedule-daynav-step:hover{color:var(--accent-text)}
span.schedule-daynav-step{background:none}
.schedule-daymenu{position:relative;flex:1;min-inline-size:0}
.schedule-daymenu>summary{display:flex;align-items:center;justify-content:center;gap:.5em;min-block-size:2.75rem;padding-inline:1em;border-radius:var(--radius);background:var(--primary);color:var(--on-primary);font-family:var(--font-display);font-size:.85rem;text-transform:uppercase;letter-spacing:.06em;list-style:none;cursor:pointer;text-align:center}
.schedule-daymenu>summary::-webkit-details-marker{display:none}
.schedule-daymenu>summary::after{content:"";inline-size:.45em;block-size:.45em;border-inline-end:2px solid currentColor;border-block-end:2px solid currentColor;transform:translateY(-25%) rotate(45deg);flex:none}
.schedule-daymenu[open]>summary::after{transform:translateY(25%) rotate(-135deg)}
.schedule-daymenu-list{position:absolute;inset-inline:0;inset-block-start:calc(100% + .4rem);z-index:5;display:grid;gap:.25rem;max-block-size:min(24rem,70vh);overflow:auto;padding-block:.75rem 1rem;padding-inline:1rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--bg);box-shadow:0 12px 32px rgb(0 0 0/.18)}
.schedule-daymenu-list .small-heading{margin-block:.5rem .3rem}
.schedule-daymenu-list ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.3rem}
.schedule-daymenu-list a{display:inline-flex;align-items:center;gap:.3em;min-block-size:2.75rem;padding-inline:.8em;border-radius:var(--radius);background:var(--surface);color:var(--text);text-decoration:none;white-space:nowrap;font-weight:700}
.schedule-daymenu-list a:hover{color:var(--accent-text)}
.schedule-daymenu-list a[aria-current]{background:var(--primary);color:var(--on-primary)}
.agenda-month+.agenda-month{margin-block-start:2rem}
.agenda,.agenda-sessions{list-style:none;margin:0;padding:0;max-inline-size:60rem}
.agenda{border-block-start:1px solid var(--line)}
.agenda-day{display:grid;grid-template-columns:3.5rem 1fr;column-gap:1rem;padding-block:.75rem;border-block-end:1px solid var(--line)}
.agenda-date{display:flex;flex-direction:column;align-items:center;padding-block-start:.35rem;line-height:1}
.agenda-daynum{font-family:var(--font-display);font-size:1.6rem;font-weight:800;color:var(--accent-text)}
.agenda-weekday{margin-block-start:.3rem;font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.agenda-sessions{display:grid;gap:.5rem}
.agenda-row{display:grid;grid-template-columns:auto 1fr auto;align-items:center;column-gap:.9rem;padding-block:.6rem;padding-inline:.75rem;border-inline-start:3px solid var(--category,var(--line));border-radius:var(--radius);background:var(--surface)}
.agenda-row:not(:has(.agenda-thumb)){grid-template-columns:1fr auto}
.agenda-row:has([data-card-link]):hover{background:var(--surface-2)}
.agenda-row:has([data-card-link]):hover .agenda-title{color:var(--accent-text)}
.agenda-thumb{display:block;inline-size:4rem;block-size:4rem;border-radius:var(--radius);overflow:hidden;background:var(--surface-2)}
.agenda-thumb img{display:block;inline-size:100%;block-size:100%;object-fit:cover}
.agenda-text{min-inline-size:0;display:grid;gap:.15rem}
.agenda-text p{margin:0}
.agenda-when{display:flex;flex-wrap:wrap;column-gap:.75rem;font-size:.9rem}
.agenda-when time{color:var(--accent-text);font-weight:700}
.agenda-doors{color:var(--muted)}
.agenda-title{font-weight:700;overflow-wrap:anywhere}
.agenda-title a{text-decoration:none}
.agenda-place{color:var(--muted);font-size:.9rem}
.agenda-status{justify-self:start;font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text)}
.agenda-status[data-status="fewLeft"]{color:var(--accent-text)}
.agenda-buy{position:relative;z-index:2;grid-column:auto;justify-self:end;white-space:nowrap}
.agenda-row[data-cancelled] .agenda-title{text-decoration:line-through;color:var(--muted)}
.agenda-row[data-cancelled] time{color:var(--muted)}
.agenda-row[data-cancelled] .agenda-thumb{opacity:.6}
.section-surface .agenda-row{background:var(--surface-2)}
.agenda-row.agenda-row[data-label-only]{background:none;border-inline-start-color:var(--line);box-shadow:inset 0 0 0 1px var(--line)}
.calendar-bar{display:flex;align-items:center;justify-content:space-between;gap:1rem;margin-block-end:.75rem}
.calendar-month{margin:0;font-size:1.4rem}
.calendar-nav{display:flex;align-items:center;gap:.3rem}
.calendar-step,.calendar-today{display:grid;place-items:center;min-inline-size:2.75rem;block-size:2.75rem;border-radius:var(--radius);background:var(--surface);color:var(--text);text-decoration:none;font-weight:700}
.calendar-step{font-size:1.4rem;line-height:1}
.calendar-today{padding-inline:.9em;font-size:.9rem}
a.calendar-step:hover,.calendar-today:hover{color:var(--accent-text)}
span.calendar-step{background:none}
.calendar-grid{inline-size:100%;table-layout:fixed;border-collapse:separate;border-spacing:.25rem}
.calendar-grid th{padding-block:.25rem;font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);text-align:center}
.calendar-grid td{padding:0;vertical-align:top}
.calendar-grid td>a{display:flex;flex-direction:column;align-items:center;gap:.3rem;min-block-size:3.25rem;padding-block:.4rem;padding-inline:.2rem;border-radius:var(--radius);color:var(--muted);text-decoration:none;overflow:hidden}
.calendar-grid td>a:hover{background:var(--surface)}
.calendar-grid td>a:focus-visible{outline-offset:-3px}
.calendar-on>a{background:var(--surface);color:var(--text)}
.calendar-on>a:hover{background:var(--surface-2)}
.calendar-num{display:grid;place-items:center;flex:none;inline-size:1.75em;block-size:1.75em;border-radius:50%;font-weight:700;font-variant-numeric:tabular-nums;line-height:1}
.calendar-is-today .calendar-num{box-shadow:inset 0 0 0 2px var(--accent-text);color:var(--accent-text)}
.calendar-grid td>a[aria-current]{background:var(--primary);color:var(--on-primary)}
.calendar-grid td>a[aria-current] .calendar-num{color:inherit;box-shadow:inset 0 0 0 2px currentColor}
.calendar-marks{display:flex;flex:none;gap:.25rem;margin-block-start:.1rem}
.calendar-dot{inline-size:.45rem;block-size:.45rem;border-radius:50%;background:var(--category)}
[aria-current] .calendar-dot{box-shadow:0 0 0 1px var(--on-primary)}
.calendar-grid [aria-current] .calendar-title{border-inline-start-color:currentColor}
.calendar-titles{display:none}
.calendar-day{margin-block-start:1.5rem}
.calendar-day-name{font-size:1.25rem;margin-block:0 .75rem}
.calendar-none{color:var(--muted)}
.section-surface .calendar-on>a,.section-surface .calendar-step,.section-surface .calendar-today,.section-surface a.schedule-daynav-step,.section-surface .schedule-daymenu-list a:not([aria-current]){background:var(--surface-2)}
@media(min-width:600px){.calendar-grid td>a{align-items:stretch;min-block-size:6.5rem;padding:.4rem}.calendar-num{align-self:flex-start}.calendar-marks{display:none}.calendar-titles{display:grid;gap:.2rem;min-inline-size:0}.calendar-title{display:block;padding-inline-start:.35rem;border-inline-start:3px solid var(--category);font-size:.75rem;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.calendar-title[data-cancelled]{text-decoration:line-through}.calendar-more{font-size:.72rem;opacity:.75}}
@media(max-width:599px){.agenda-day{grid-template-columns:2.75rem 1fr;column-gap:.6rem}.agenda-row{grid-template-columns:auto 1fr;row-gap:.5rem}.agenda-row:not(:has(.agenda-thumb)){grid-template-columns:1fr}.agenda-thumb{inline-size:3rem;block-size:3rem}.agenda-buy{grid-column:1/-1;justify-self:start}}
@media(max-width:599px){.schedule-timetable{--schedule-min:2.4px;--schedule-lane:6.2rem}.schedule-lane-name{font-size:.78rem}.schedule-slot-name{font-size:.8rem}}
@media only print{.schedule-days,.schedule-daynav,.calendar-nav{display:none}.schedule-scroll{overflow:visible}.schedule-lane-track{background:none}}
`;
