/**
 * The schedule's rules, with the app's measures (`ScheduleBlock.swift`, `ScheduleControls.swift`,
 * `ScheduleTimetable.swift`): the session row, the day picker, the round controls and the
 * timetable, whose hour is 240 points wide (4 a minute). A single line of text is as tall as the
 * app draws it (18 points at 15, 14 at 12), so a row is as tall as its heart, as in the app.
 */
import { alpha, SUBTLE_FILL } from "../css.ts";
import { sp, text } from "../tokens.ts";

const ellipsis = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
const noBar = (s: string) => `${s}{scrollbar-width:none}${s}::-webkit-scrollbar{display:none}`;

export const scheduleCss = `
.oa-schedule{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-schedule-header{display:flex;flex-direction:column;gap:8px}
.oa-schedule-header:empty{display:none}
.oa-schedule-header-row{display:flex;align-items:center;gap:4px}
.oa-schedule-header-fill{flex:1}
.oa-schedule-header-day{flex:1;min-inline-size:0;padding-inline-start:calc(var(--inset) + 4px)}
.oa-schedule-controls{flex:none;display:flex;gap:6px;padding-inline-end:var(--inset)}
.oa-schedule-control{display:grid;place-items:center;inline-size:44px;block-size:44px;color:var(--text)}
.oa-schedule-control>span{display:grid;place-items:center;inline-size:36px;block-size:36px;border-radius:50%;font-size:18px;background:${SUBTLE_FILL};box-shadow:inset 0 0 0 1px var(--border)}
.oa-schedule-control-on{color:var(--primary-icon)}

.oa-schedule-days{flex:1;min-inline-size:0;display:flex;gap:6px;overflow-x:auto;padding-inline:max(0px,calc(var(--inset) - 6px));padding-block-start:4px}
${noBar(".oa-schedule-days")}
.oa-schedule-days>a{position:relative;flex:none;display:grid;place-items:center;min-inline-size:56px;min-block-size:50px;padding-inline:6px;white-space:nowrap;color:var(--muted)}
.oa-schedule-days>a[aria-current]{color:var(--text)}
.oa-schedule-day{display:flex;flex-direction:column;align-items:center;gap:1px}
.oa-schedule-day-weekday{${text("headline", "regular")}}
.oa-schedule-day-date{${text("footnote")}}
.oa-schedule-days>a[aria-current] :is(.oa-schedule-day-weekday,.oa-schedule-day-date){font-weight:600}
.oa-schedule-day>i{align-self:stretch;block-size:2px;margin-block-start:3px;border-radius:1px}
.oa-schedule-days>a[aria-current] .oa-schedule-day>i{background:var(--primary-icon)}
.oa-schedule-days .oa-schedule-count{position:absolute;inset-block-start:-4px;inset-inline-end:-5px}

.oa-schedule-count{--s:20px;position:relative;flex:none;display:grid;place-items:center;inline-size:var(--s);block-size:var(--s);color:var(--primary)}
.oa-schedule-count-small{--s:18px}
.oa-schedule-count>svg{font-size:calc(var(--s)*1.05)}
.oa-schedule-count>b{position:absolute;inset:0;display:grid;place-items:center;padding-block-end:calc(var(--s)*.08);font-family:ui-rounded,'SF Pro Rounded',var(--font);font-size:calc(var(--s)*.48);line-height:1;font-weight:800;color:var(--on-primary)}
.oa-schedule-count>b.oa-schedule-count-many{font-size:calc(var(--s)*.4)}

.oa-schedule-body{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-schedule-groups{display:flex;flex-direction:column;gap:${sp(18)}}
.oa-schedule-group{display:flex;flex-direction:column;gap:8px}
.oa-schedule-group-head{display:flex;align-items:baseline;gap:8px;padding-inline:calc(var(--inset) + 4px)}
.oa-schedule-group-head>h3{flex:1;min-inline-size:0;line-height:18px}
.oa-schedule-group-head>span{flex:none;white-space:nowrap;${text("caption")};color:var(--muted)}
.oa-schedule-tba{${text("subheadline", "semibold")};line-height:18px;color:var(--muted);padding-inline:calc(var(--inset) + 4px)}
.oa-schedule-zone{${text("caption")};line-height:14px;color:var(--muted);padding-inline:calc(var(--inset) + 4px)}

.oa-schedule-card{margin-inline:var(--inset)}
.oa-schedule-divider{display:block;block-size:1px;margin-inline-start:16px;background:${alpha("var(--border)", 80)}}
.oa-schedule-row{display:flex;align-items:center;gap:12px;padding-block:10px;padding-inline:12px 4px}
.oa-schedule-over{opacity:.5}
.oa-schedule-cancelled{opacity:.5}
.oa-schedule-cancelled .oa-schedule-row-title,.oa-schedule-cancelled .oa-schedule-slot-title{text-decoration:line-through}
.oa-schedule-row-cancelled{display:flex;padding-block-start:2px}
.oa-schedule-row-time{flex:none;inline-size:68px;display:flex;flex-direction:column;align-items:flex-end;gap:2px;white-space:nowrap;font-variant-numeric:tabular-nums}
.oa-schedule-row-start{${text("subheadline", "bold")};color:var(--text)}
.oa-schedule-row-end{${text("caption")};color:var(--muted)}
.oa-schedule-row-none{${text("subheadline")};color:var(--muted)}
.oa-schedule-row-category{flex:none;align-self:stretch;inline-size:3px;min-block-size:36px;border-radius:2px;background:${alpha("var(--primary-icon)", 60)}}
.oa-schedule-row-texts{flex:0 1 auto;min-inline-size:0;display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.oa-schedule-row-title{${text("body", "semibold")};color:var(--text);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-schedule-row-meta{max-inline-size:100%;${text("subheadline")};line-height:19px;color:var(--muted);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-schedule-label-only .oa-schedule-row-title{${text("callout")}}
.oa-schedule-label-only .oa-schedule-row-start{font-weight:400}
.oa-schedule-label-only .oa-schedule-row-category{visibility:hidden}
.oa-schedule-row-live{display:none;padding-block-start:2px}
.oa-schedule-row[data-odeon-now] .oa-schedule-row-live{display:flex}
.oa-schedule-row-space{flex:1;min-inline-size:4px}

.oa-schedule-empty{display:flex;flex-direction:column;align-items:center;gap:6px;padding:24px calc(var(--inset) + 8px);text-align:center}
.oa-schedule-empty-icon{font-size:24px;color:var(--primary-icon)}
.oa-schedule-empty-title{${text("headline")};color:var(--text)}
.oa-schedule-empty-hint{${text("subheadline")};color:var(--muted)}
.oa-schedule-empty-all{display:grid;place-items:center;min-block-size:44px;${text("subheadline", "semibold")};color:var(--primary-text)}

.oa-schedule-grid{position:relative}
.oa-schedule-scroll{position:relative;block-size:100%;overflow-x:auto;overflow-y:hidden}
${noBar(".oa-schedule-scroll")}
.oa-schedule-canvas{position:relative}
.oa-schedule-line{position:absolute;inset-block:28px 0;inline-size:1px;background:${alpha("var(--border)", 60)}}
.oa-schedule-line-half{background:repeating-linear-gradient(to bottom,${alpha("var(--border)", 35)} 0 3px,transparent 3px 8px)}
.oa-schedule-hour{position:absolute;inset-block-start:0;display:grid;place-items:center;inline-size:80px;block-size:28px;white-space:nowrap;${text("caption", "semibold")};font-variant-numeric:tabular-nums;color:var(--muted)}
.oa-schedule-slot{position:absolute;overflow:clip;border-radius:max(4px,calc(var(--radius-small) - 1px));background:var(--surface)}
.oa-schedule-slot::before{content:"";position:absolute;inset-block:0;inset-inline-start:0;inline-size:3.5px;background:var(--category,var(--primary-icon))}
.oa-schedule-slot::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px var(--border);pointer-events:none}
.oa-schedule-slot[data-odeon-now]::after{box-shadow:inset 0 0 0 2px var(--primary-icon)}
.oa-schedule-slot-text{position:sticky;inset-inline-start:0;display:flex;flex-direction:column;justify-content:center;gap:2px;block-size:100%;inline-size:max-content;min-inline-size:min(140px,100%);max-inline-size:100%;padding-inline:12px 8px}
.oa-schedule-slot-favorite>.oa-schedule-slot-text{padding-inline-end:27px}
.oa-schedule-slot-title{${ellipsis};${text("subheadline", "semibold")};color:var(--text)}
.oa-schedule-slot-time{${ellipsis};${text("footnote")};color:var(--muted)}
.oa-schedule-slot.oa-schedule-label-only,.oa-schedule-label-only>.oa-schedule-slot-heart{background:var(--bg)}
.oa-schedule-slot.oa-schedule-label-only::before{content:none}
.oa-schedule-label-only .oa-schedule-slot-title{font-weight:400}
.oa-schedule-slot-heart{position:absolute;inset-block:0;inset-inline-end:0;display:grid;place-items:center;padding-inline:8px;font-size:12px;color:var(--primary-icon);background:var(--surface)}
.oa-schedule-scroll>.schedule-now{position:absolute;inset-block:28px 0;inset-inline-start:calc(var(--inset) + 13px + var(--m)*4px);inline-size:2px;background:var(--primary-icon);pointer-events:none}
.oa-schedule-now-time{position:absolute;inset-block-start:-28px;inset-inline-start:-49px;display:grid;place-items:center;inline-size:100px;block-size:28px}
.oa-schedule-now-time>b{padding:3px 6px;border-radius:999px;white-space:nowrap;${text("caption2", "bold")};font-variant-numeric:tabular-nums;color:var(--on-primary);background:var(--primary)}
.oa-schedule-lanes{position:absolute;inset:0;pointer-events:none}
.oa-schedule-lane{position:absolute;inset-inline:0;display:flex;align-items:center;gap:2px;block-size:30px;padding-inline:var(--inset)}
.oa-schedule-lane-name{min-inline-size:0;display:flex;align-items:center;gap:8px;block-size:100%;margin-inline-start:-6px;padding-inline:6px;background:var(--bg)}
.oa-schedule-lane-name>h4{${ellipsis};${text("subheadline", "semibold")};color:var(--text)}
.oa-schedule-lane>i{flex:1;block-size:1px;background:var(--border)}

.oa-flip:dir(rtl){transform:scaleX(-1)}
.oa-schedule-control-off{color:var(--muted);opacity:.4}
.oa-agenda-row{display:flex;align-items:center;gap:12px;padding-block:10px;padding-inline:12px 4px}
.oa-agenda-date{flex:none;inline-size:36px;align-self:flex-start;display:flex;flex-direction:column;align-items:center;gap:1px;padding-block-start:2px;font-variant-numeric:tabular-nums}
.oa-agenda-date>b{${text("title3", "bold")};color:var(--text)}
.oa-agenda-date>span{${text("caption", "semibold")};color:var(--muted);text-transform:uppercase}
.oa-agenda-when{display:flex;flex-wrap:wrap;column-gap:8px;${text("subheadline", "semibold")};line-height:19px;color:var(--text);font-variant-numeric:tabular-nums}
.oa-agenda-doors{font-weight:400;color:var(--muted)}
.oa-agenda-thumb{flex:none;inline-size:48px;block-size:48px;border-radius:calc(var(--radius) * .5)}
.oa-agenda-divider-day{margin-inline-start:0}
/* A row of the agenda is as tall as its texts, each line the font's own height as SwiftUI sets it. */
.oa-agenda-row .oa-schedule-row-title{margin-block:-.86px}
.oa-agenda-row .oa-schedule-row-meta,.oa-agenda-row .oa-agenda-when{line-height:18px}
.oa-agenda-month{gap:${sp(18)}}
.oa-agenda-month>.oa-schedule-group-head{padding-block:6px}
.oa-calendar{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-calendar-head{display:flex;align-items:center;gap:2px;padding-inline:calc(var(--inset) + 4px) var(--inset)}
.oa-calendar-month{flex:1;min-inline-size:0}
.oa-calendar-today{display:grid;place-items:center;min-block-size:44px;padding-inline:8px;${text("subheadline", "semibold")};color:var(--primary-text)}
.oa-month{display:flex;flex-direction:column;gap:4px;padding-inline:var(--inset)}
.oa-month-weekdays,.oa-month-days{display:grid;grid-template-columns:repeat(7,1fr)}
.oa-month-days{row-gap:2px}
.oa-month-weekdays>span{text-align:center;${text("caption", "semibold")};color:var(--muted)}
.oa-month-day{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-block-size:44px;color:var(--muted)}
.oa-month-day>b{display:grid;place-items:center;inline-size:32px;block-size:32px;border-radius:50%;${text("body")};font-variant-numeric:tabular-nums}
.oa-month-on{color:var(--text)}
.oa-month-on>b{font-weight:600}
span.oa-month-day{opacity:.45}
.oa-month-today>b{box-shadow:inset 0 0 0 1.5px var(--primary-text);color:var(--primary-text)}
.oa-month-day[aria-current]>b{background:var(--primary);color:var(--on-primary);box-shadow:none}
.oa-month-dots{display:flex;gap:3px;block-size:5px}
.oa-month-dots>i{inline-size:5px;block-size:5px;border-radius:50%}
.oa-daypick{flex:1;min-inline-size:0;display:flex;align-items:center;gap:2px;padding-inline:max(0px,calc(var(--inset) - 6px))}
.oa-daypick-menu{flex:1;min-inline-size:0}
.oa-daypick-menu>summary{display:flex;align-items:center;justify-content:center;gap:6px;min-block-size:44px;list-style:none;cursor:pointer;${text("headline")};color:var(--text)}
.oa-daypick-menu>summary::-webkit-details-marker{display:none}
.oa-daypick-menu>summary>span{${ellipsis}}
.oa-daypick-menu>summary>svg{flex:none;font-size:13px;color:var(--muted)}
.oa-daypick-sheet{position:absolute;inset-inline:0;z-index:3;display:flex;flex-direction:column;gap:${sp(18)};max-block-size:70vh;overflow-y:auto;padding-block:12px 16px;background:var(--surface);border-radius:var(--radius);box-shadow:0 12px 32px rgb(0 0 0/.2)}
.oa-daypick-month{display:flex;flex-direction:column;gap:8px}
.oa-daypick-month>.oa-group-heading{padding-inline:calc(var(--inset) + 4px)}

.oa-schedule-pinned{position:sticky;inset-block-start:var(--safe-top);z-index:2;padding-block:2px 8px;background:var(--bg)}
.oa-schedule-pinned:has(>.oa-schedule-header:empty){display:none}
.oa-schedule-whole{padding-block:8px 32px}
`;
