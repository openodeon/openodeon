/**
 * Where an entry runs its banner (`placements`): one row per slot, ticked or not, so a slot is
 * placed once at most, in the admin's groups of slots (one place, through a list, an item's page).
 * A placed slot has its weight and, for a detail slot (a participant, an activity, a session, a
 * place), the
 * items it is limited to; the other slots take none.
 */
import { msg } from "@openodeon/i18n";
import { Checkbox, Field, Input, cn } from "@openodeon/ui";
import { useId } from "react";
import { FormEntity, useLabel, type WidgetProps } from "../../forms/widget.ts";
import { RelationWidget } from "../../forms/widgets/relations.tsx";
import { useT } from "../../i18n/i18n.tsx";
import {
  placementsOf,
  PROMO_SLOT_TARGETS,
  PROMO_SLOTS,
  SLOT_GROUPS,
  TARGETS_FIELD,
  useSlotLabel,
  WEIGHT_FIELD,
  type PromoPlacement,
  type PromoSlot,
} from "./model.ts";

export const PL = {
  weightOf: msg("admin.promos.placements.weight_of", "Weight {slot}"),
  none: msg(
    "admin.promos.placements.none",
    "Tick at least one place: a banner placed nowhere does not show, even published.",
  ),
  participants: msg(
    "admin.promos.placements.participants",
    "Leave empty to show it on every participant.",
  ),
  activities: msg(
    "admin.promos.placements.activities",
    "Leave empty to show it on every activity.",
  ),
  sessions: msg("admin.promos.placements.sessions", "Leave empty to show it on every session."),
  places: msg("admin.promos.placements.places", "Leave empty to show it on every place."),
};

const TARGET_HELP = {
  participant: PL.participants,
  activity: PL.activities,
  session: PL.sessions,
  place: PL.places,
} as const;

/** The default weight: what a placement weighs when it says nothing. */
const WEIGHT_DEFAULT = 1;

export function PlacementsWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const label = useLabel();
  const slotLabel = useSlotLabel();
  const id = useId();
  const placed = placementsOf(value);
  const bySlot = new Map(placed.map((p) => [p.slot, p]));
  const write = (next: Map<PromoSlot, PromoPlacement>) =>
    onChange(PROMO_SLOTS.flatMap((s) => (next.has(s) ? [next.get(s)!] : [])));
  const toggle = (slot: PromoSlot, on: boolean) => {
    const next = new Map(bySlot);
    if (on) next.set(slot, { slot, weight: WEIGHT_DEFAULT });
    else next.delete(slot);
    write(next);
  };
  const patch = (slot: PromoSlot, change: Partial<PromoPlacement>) => {
    const next = new Map(bySlot);
    const p = { ...next.get(slot)!, ...change };
    if (!p.targetIds?.length) delete p.targetIds;
    next.set(slot, p);
    write(next);
  };
  return (
    <FormEntity.Provider value="PromoEntry">
      <div className="flex flex-col gap-4" data-testid="promo-placements">
        {SLOT_GROUPS.map((group) => (
          <section
            key={group.id}
            aria-labelledby={`${id}-${group.id}`}
            className="flex flex-col gap-1.5"
            data-slot-group={group.id}
          >
            <div className="flex flex-col">
              <h4 id={`${id}-${group.id}`} className="text-xs font-medium text-muted-foreground">
                {t(group.label)}
              </h4>
              <p className="text-xs text-muted-foreground">{t(group.help)}</p>
            </div>
            <ul className="flex flex-col divide-y rounded-md border bg-surface">
              {group.slots.map((slot) => {
                const p = bySlot.get(slot);
                const target = PROMO_SLOT_TARGETS[slot];
                const name = slotLabel(slot);
                return (
                  <li
                    key={slot}
                    className={cn("flex flex-col gap-3 px-3 py-2.5", p && "bg-accent/30")}
                  >
                    <label className="flex min-h-7 cursor-pointer items-center gap-2.5 text-sm">
                      <Checkbox
                        checked={Boolean(p)}
                        disabled={disabled}
                        onChange={(e) => toggle(slot, e.target.checked)}
                        data-slot={slot}
                      />
                      <span className={cn(p && "font-medium")}>{name}</span>
                    </label>
                    {p ? (
                      <div className="grid gap-3 ps-7 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-start">
                        <Field label={label(WEIGHT_FIELD.label)} className="max-w-28">
                          <Input
                            type="number"
                            inputMode="numeric"
                            min={WEIGHT_FIELD.min}
                            max={WEIGHT_FIELD.max}
                            step={1}
                            value={p.weight ?? WEIGHT_DEFAULT}
                            disabled={disabled}
                            aria-label={t(PL.weightOf, { slot: name })}
                            onChange={(e) => {
                              const n = Math.round(Number(e.target.value));
                              if (Number.isFinite(n) && e.target.value !== "")
                                patch(slot, { weight: n });
                            }}
                          />
                        </Field>
                        {target ? (
                          <Field
                            group
                            label={label(TARGETS_FIELD.label)}
                            help={t(TARGET_HELP[target])}
                          >
                            <RelationWidget
                              field={{
                                ...TARGETS_FIELD,
                                name: `${id}-${slot}`,
                                kind: "relation",
                                ref: target,
                                multiple: true,
                              }}
                              value={p.targetIds ?? []}
                              onChange={(ids) => patch(slot, { targetIds: ids as string[] })}
                              disabled={disabled}
                              locale={null}
                            />
                          </Field>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {placed.length ? (
          WEIGHT_FIELD.help ? (
            <p className="text-xs text-muted-foreground">{label(WEIGHT_FIELD.help)}</p>
          ) : null
        ) : (
          <p className="text-xs text-warning" role="note">
            {t(PL.none)}
          </p>
        )}
      </div>
    </FormEntity.Provider>
  );
}
