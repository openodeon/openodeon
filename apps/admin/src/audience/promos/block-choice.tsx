/**
 * The banners a Banner block (`promo@1`) rotates (`promoIds`). The block draws among the promos
 * placed where a block is placed (the `block` slot), so it offers those of the edition open only:
 * one placed elsewhere alone would show nowhere. A banner chosen earlier that has lost that place,
 * or the edition, stays in the list, marked, until someone takes it out.
 */
import { msg } from "@openodeon/i18n";
import { useMemo } from "react";
import { pickText, useLookup, useOptionalEventCtx } from "../../content/context.tsx";
import type { WidgetProps } from "../../forms/widget.ts";
import { OrderedRelation, type Narrowing } from "../../forms/widgets/relations.tsx";
import { useI18n, useT } from "../../i18n/i18n.tsx";
import { placementsOf } from "./model.ts";

const PB = {
  notPlaced: msg(
    "admin.promos.block.not_placed",
    "Not placed where a block is placed in {edition}: this block does not show it. Place it there on the banner's page, or remove it here.",
  ),
};

export function PromoChoiceWidget(props: WidgetProps) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useOptionalEventCtx();
  const entries = useLookup("promo-entries");
  const edition = ctx?.edition;
  const placed = useMemo(
    () =>
      new Set(
        entries.items
          .filter((e) => placementsOf(e.placements).some((p) => p.slot === "block"))
          .map((e) => String(e.promoId)),
      ),
    [entries.items],
  );
  const narrowing = useMemo((): Narrowing | undefined => {
    // No edition open, or its entries not read yet: nothing to narrow by.
    if (!edition || entries.isLoading) return undefined;
    const name =
      pickText(edition.name, [ui, ...ctx!.locales]) ?? edition.startsOn?.slice(0, 4) ?? "";
    return {
      offers: (id) => placed.has(id),
      note: (id) => (placed.has(id) ? undefined : t(PB.notPlaced, { edition: name })),
    };
  }, [edition, entries.isLoading, placed, t, ui, ctx]);
  return <OrderedRelation {...props} narrowing={narrowing} />;
}
