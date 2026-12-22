/**
 * A map's plans (overlays): images of the media library drawn
 * under the shapes, each placed by its four corners. A new plan is put at the map's centre, north
 * up, at a width in metres. Then it is aligned on the canvas: its corners dragged, moved and
 * turned as a whole, or matched on two points (a point of the plan, where it is on the map,
 * twice), with its opacity lowered to see through it.
 */
import {
  fieldMeta,
  MAP_OVERLAYS_MAX,
  MAP_OVERLAY_OPACITY_DEFAULT,
  mapOverlaySchema,
  type MapOverlay,
} from "@openodeon/schema";
import { Alert, Button, Dialog, Field, Input, Tooltip, cn } from "@openodeon/ui";
import { ArrowDown, ArrowUp, Check, Move, Plus, Target, Trash2 } from "lucide-react";
import { useState } from "react";
import { itemLabel } from "../content/context.tsx";
import { W } from "../forms/widget.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { MediaThumb, useImageSizeText } from "../media/parts.tsx";
import { MediaPicker } from "../media/picker.tsx";
import type { MediaResource } from "@openodeon/sdk";
import { useMediaByIds } from "../media/by-id.ts";
import { aspectOf } from "./data.ts";
import { useMapEditor } from "./editor-context.ts";
import { initialCorners } from "./geometry.ts";
import type { MapStore } from "./store.ts";
import { MS } from "./strings.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** An overlay's id: 12 characters of the block id alphabet, unique in the map. */
export function newOverlayId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => ALPHABET[b % 64]).join("");
}

export function Plans({ store }: { store: MapStore }) {
  const t = useT();
  const ed = useMapEditor();
  const map = store.map()!;
  const overlays = map.overlays ?? [];
  const media = useMediaByIds(overlays.map((o) => o.imageId));
  const editable = ed.access === "edit";
  const setOverlays = (next: MapOverlay[]) =>
    store.updateMap({ overlays: next.length ? next : null });
  const update = (id: string, patch: Partial<MapOverlay>) =>
    setOverlays(overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const move = (from: number, to: number) => {
    const next = [...overlays];
    const [o] = next.splice(from, 1);
    next.splice(to, 0, o!);
    setOverlays(next);
  };
  return (
    <section className="flex min-w-0 flex-col gap-3 border-t pt-4" aria-labelledby="map-plans">
      <div>
        <h3 id="map-plans" className="text-sm font-medium">
          {t(MS.plans)}
        </h3>
        <p className="text-xs text-muted-foreground">{t(MS.plansHelp)}</p>
      </div>
      {overlays.length ? (
        <ol className="flex flex-col gap-2">
          {overlays.map((o, i) => (
            <PlanRow
              key={o.id}
              overlay={o}
              index={i}
              count={overlays.length}
              media={media.byId.get(o.imageId)}
              missing={media.missing.has(o.imageId)}
              editable={editable}
              onUpdate={(patch) => update(o.id, patch)}
              onMove={(to) => move(i, to)}
              onRemove={() => {
                if (ed.overlay?.id === o.id) ed.setOverlay(null);
                setOverlays(overlays.filter((x) => x.id !== o.id));
              }}
            />
          ))}
        </ol>
      ) : null}
      {editable ? (
        overlays.length >= MAP_OVERLAYS_MAX ? (
          <p className="text-xs text-muted-foreground">{t(MS.tooManyPlans)}</p>
        ) : (
          <AddPlan
            onAdd={(m, widthM) => {
              const center = ed.canvas()?.camera().center ?? [0, 0];
              const aspect = aspectOf(m) ?? 1.414;
              const o: MapOverlay = {
                id: newOverlayId(),
                imageId: m.id,
                corners: initialCorners(center, widthM, aspect),
              };
              setOverlays([...overlays, o]);
              ed.setOverlay({ id: o.id, aligning: false, step: 0 });
            }}
          />
        )
      ) : null}
    </section>
  );
}

function PlanRow({
  overlay: o,
  index,
  count,
  media,
  missing,
  editable,
  onUpdate,
  onMove,
  onRemove,
}: {
  overlay: MapOverlay;
  index: number;
  count: number;
  media: Record<string, unknown> | undefined;
  /** The library has no such item. */
  missing: boolean;
  editable: boolean;
  onUpdate: (patch: Partial<MapOverlay>) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const ed = useMapEditor();
  const active = ed.overlay?.id === o.id;
  const name = media
    ? itemLabel("media", media as never, [ed.locale])
    : t(MS.planN, { n: index + 1 });
  const opacity = o.opacity ?? MAP_OVERLAY_OPACITY_DEFAULT;
  const step = active ? ed.overlay!.step : 0;
  const steps = [MS.matchStep1, MS.matchStep2, MS.matchStep3, MS.matchStep4];
  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-md border p-2",
        active && "border-primary ring-1 ring-primary",
      )}
    >
      <div className="flex items-center gap-2">
        <MediaThumb media={media as never} />
        <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
        {editable ? (
          <span className="flex shrink-0 items-center">
            <Tooltip content={t(MS.align)}>
              <Button
                variant={active ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label={`${t(MS.align)}: ${name}`}
                aria-pressed={active}
                onClick={() =>
                  ed.setOverlay(active ? null : { id: o.id, aligning: false, step: 0 })
                }
              >
                <Move />
              </Button>
            </Tooltip>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t(W.moveUp)}
              disabled={index === 0}
              onClick={() => onMove(index - 1)}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t(W.moveDown)}
              disabled={index === count - 1}
              onClick={() => onMove(index + 1)}
            >
              <ArrowDown />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`${t(MS.removePlan)}: ${name}`}
              onClick={onRemove}
            >
              <Trash2 />
            </Button>
          </span>
        ) : null}
      </div>
      {missing ? <p className="text-xs text-destructive">{t(MS.planMissing)}</p> : null}
      <label className="flex items-center gap-3 text-xs">
        <span className="w-16 shrink-0 text-muted-foreground">{t(MS.planOpacity)}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={opacity}
          disabled={!editable}
          onChange={(e) => {
            const v = Number(e.target.value);
            onUpdate({ opacity: v === MAP_OVERLAY_OPACITY_DEFAULT ? undefined : v });
          }}
          className="min-w-0 flex-1 accent-primary"
        />
        <span className="w-8 text-end tabular-nums">{fmt.number(opacity)}</span>
      </label>
      {active ? (
        <div className="flex flex-col gap-2 rounded bg-muted/60 p-2 text-xs">
          {step ? (
            <p role="status" className="font-medium">
              {t(steps[step - 1]!)}
            </p>
          ) : (
            <p>{t(MS.aligning)}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant={step ? "secondary" : "outline"}
              size="sm"
              onClick={() => ed.setOverlay({ id: o.id, aligning: !step, step: step ? 0 : 1 })}
            >
              <Target aria-hidden="true" />
              {t(step ? MS.matchCancel : MS.matchPoints)}
            </Button>
            <Button size="sm" onClick={() => ed.setOverlay(null)}>
              <Check aria-hidden="true" />
              {t(MS.doneAligning)}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** The size a plan's image is best given. */
const PLAN_IMAGE = fieldMeta(mapOverlaySchema.shape.imageId)?.image;

function AddPlan({ onAdd }: { onAdd: (m: MediaResource, widthM: number) => void }) {
  const t = useT();
  const ed = useMapEditor();
  const sizeText = useImageSizeText();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<MediaResource | null>(null);
  const [width, setWidth] = useState("200");
  const w = Number(width);
  const valid = w > 0 && w <= 20_000;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setPicked(null);
      }}
      size="lg"
      title={t(MS.addPlan)}
      description={PLAN_IMAGE ? sizeText(PLAN_IMAGE) : undefined}
      trigger={
        <Button variant="outline" size="sm" className="self-start">
          <Plus aria-hidden="true" />
          {t(MS.addPlan)}
        </Button>
      }
      footer={
        <Button
          disabled={!picked || !valid}
          onClick={() => {
            if (!picked || !valid) return;
            onAdd(picked, w);
            setOpen(false);
            setPicked(null);
          }}
        >
          {t(MS.planPlace)}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t(MS.planWidth)} help={t(MS.planWidthHelp)} className="max-w-xs">
          <Input
            type="number"
            min={1}
            max={20000}
            value={width}
            onChange={(e) => setWidth(e.target.value)}
          />
        </Field>
        {picked ? (
          <Alert tone="success">{itemLabel("media", picked as never, [ed.locale])}</Alert>
        ) : null}
        <MediaPicker selectedId={picked?.id ?? null} locales={[ed.locale]} onPick={setPicked} />
      </div>
    </Dialog>
  );
}
