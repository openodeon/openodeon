/**
 * The map editor's inspector: the selected feature's form, a place drawn
 * from its coordinates with "pin to the map", or, with nothing selected, the map's own settings
 * (`settings.tsx`). Every change is an edit of the store: shown at once, saved 600 ms later,
 * undone with Mod+Z.
 */
import {
  MAP_ICONS,
  MapFeature,
  placeMapIcon,
  type MapGeometry,
  type MapIcon,
  type MapTarget,
} from "@openodeon/schema";
import { mapFeatureOpacity, MAP_FEATURE_OPACITY_DEFAULT } from "@openodeon/schema";
import { ringLabelPoint } from "@openodeon/map-style";
import {
  Badge,
  Button,
  Combobox,
  Field,
  Input,
  Select,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  cn,
} from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Pentagon, MapPin, Spline, Trash2, CircleDot } from "lucide-react";
import { useMemo, useState, type RefObject } from "react";
import { pickText } from "../content/context.tsx";
import { publicationState } from "../content/status.tsx";
import { ST } from "../content/status.tsx";
import { useEditionBase } from "./paths.ts";
import { EditorFieldRow } from "../editor/widgets/field-row.tsx";
import { describeEntity } from "../forms/describe.ts";
import { ColorWidget } from "../forms/widgets/basic.tsx";
import { MediaWidget } from "../forms/widgets/relations.tsx";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useMapRevision } from "./context.ts";
import { useMapEditor } from "./editor-context.ts";
import { pointCount } from "./geometry.ts";
import { SpriteIcon } from "./icons.tsx";
import { MapEditError, type FeatureValue } from "./model.ts";
import type { MapStore } from "./store.ts";
import { MS } from "./strings.ts";
import { MapSettings } from "./settings.tsx";

const SECTION = "flex min-w-0 flex-col gap-3 border-t pt-4";
const featureFields = describeEntity(MapFeature.schema);
const nameField = featureFields.find((f) => f.name === "name")!;
const iconField = featureFields.find((f) => f.name === "icon")!;
const iconIdField = featureFields.find((f) => f.name === "iconId")!;
const sizeField = featureFields.find((f) => f.name === "size")!;

/** A feature's name: what it stands for, its own (scenery), else what kind of shape it is. */
export function useFeatureLabel() {
  const t = useT();
  const ed = useMapEditor();
  return (f: Pick<FeatureValue, "target" | "name" | "geometry">): string => {
    if (f.target) return ed.targetLabel(f.target) ?? t(MS.targetGone);
    const own = pickText(f.name, [ed.locale]);
    if (own) return own;
    const type = f.geometry.type;
    return t(
      type === "Point" ? MS.unnamedPoint : type === "Polygon" ? MS.unnamedArea : MS.unnamedPath,
    );
  };
}

export function ShapeIcon({ type, className }: { type: MapGeometry["type"]; className?: string }) {
  const Icon = type === "Point" ? MapPin : type === "Polygon" ? Pentagon : Spline;
  return <Icon aria-hidden="true" className={cn("size-4 shrink-0", className)} />;
}

export function Inspector({
  store,
  headingRef,
}: {
  store: MapStore;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  useMapRevision(store);
  const ed = useMapEditor();
  const sel = ed.selection;
  if (sel?.startsWith("place:")) {
    return <LoosePlace id={sel.slice("place:".length)} headingRef={headingRef} />;
  }
  const feature = sel ? store.feature(sel) : null;
  if (feature)
    return <FeatureForm key={feature.id} store={store} feature={feature} headingRef={headingRef} />;
  return <MapSettings store={store} headingRef={headingRef} />;
}

function LoosePlace({
  id,
  headingRef,
}: {
  id: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useT();
  const ed = useMapEditor();
  const target = { entity: "place", id };
  const name = ed.targetLabel(target) ?? "";
  const place = ed.places.find((p) => p.id === id);
  return (
    <div className="flex flex-col gap-3">
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {name}
      </h2>
      <p className="text-sm text-muted-foreground">{t(MS.loosePlace, { name })}</p>
      {ed.access === "edit" ? (
        <Button
          className="self-start"
          onClick={() =>
            ed.place(
              target,
              typeof place?.longitude === "number" && typeof place.latitude === "number"
                ? [place.longitude, place.latitude]
                : undefined,
            )
          }
        >
          <MapPin aria-hidden="true" />
          {t(MS.pin)}
        </Button>
      ) : null}
    </div>
  );
}

/** Runs an edit of the store, telling what it refused. */
function useEdit() {
  const t = useT();
  const ed = useMapEditor();
  return (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      if (err instanceof MapEditError) {
        ed.notify(
          err.code === "too_many_points"
            ? t(MS.tooManyPoints)
            : errorMessage(t, Object.assign(err, { status: 409 })),
          "danger",
        );
        return;
      }
      throw err;
    }
  };
}

function FeatureForm({
  store,
  feature: f,
  headingRef,
}: {
  store: MapStore;
  feature: FeatureValue;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useT();
  const fmt = useFormat();
  const ed = useMapEditor();
  const label = useFeatureLabel();
  const edit = useEdit();
  const base = useEditionBase();
  const editable = ed.access === "edit";
  const set = (patch: Record<string, unknown>) => edit(() => store.updateFeature(f.id, patch));
  const type = f.geometry.type;
  const n = pointCount(f.geometry);
  const state = publicationState(f as never);
  const fallback = fallbackIcon(f, ed.places);
  const color = f.color ?? ed.colors.primary;
  const targetHref =
    f.target?.entity === "place"
      ? `${base}/c/places/${f.target.id}`
      : f.target
        ? collectionItemHref(base, ed.collections, f.target)
        : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <ShapeIcon type={type} />
          </span>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 flex-1 truncate text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {label(f)}
          </h2>
          <Badge
            tone={state === "published" ? "success" : state === "scheduled" ? "info" : "neutral"}
          >
            {t(
              state === "published"
                ? ST.published
                : state === "scheduled"
                  ? ST.scheduledShort
                  : ST.draft,
            )}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(type === "Point" ? MS.shapePoint : type === "Polygon" ? MS.shapeArea : MS.shapePath)}
          {type !== "Point"
            ? ` · ${t(type === "Polygon" ? MS.corners : MS.points, { count: n })}`
            : null}
        </p>
      </div>

      <Target
        feature={f}
        disabled={!editable}
        onChange={(target) => set({ target: target ?? null })}
      />
      {targetHref ? (
        <Link
          to={targetHref}
          className="-mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
        >
          <ExternalLink aria-hidden="true" className="size-3" />
          {t(MS.openItem, { name: label(f) })}
        </Link>
      ) : null}

      {!f.target ? (
        <EditorFieldRow
          field={nameField}
          value={f.name}
          disabled={ed.access === "read"}
          onChange={(v) => set({ name: v ?? null })}
        />
      ) : null}

      {/* A path draws no icon. */}
      {type !== "LineString" ? (
        <div className={SECTION}>
          <IconPicker
            value={f.icon ?? null}
            fallback={fallback}
            color={color}
            disabled={!editable}
            onChange={(icon) => set({ icon: icon ?? null })}
          />
          <Field label={t(MS.iconOwn)} help={t(MS.iconOwnHelp)}>
            <MediaWidget
              field={iconIdField}
              value={f.iconId}
              disabled={!editable}
              locale={null}
              onChange={(v) => set({ iconId: v ?? null })}
            />
          </Field>
          <Field label={t(MS.size)}>
            <ToggleGroup
              type="single"
              value={f.size ?? "m"}
              disabled={!editable}
              onValueChange={(v) => v && set({ size: v === "m" ? null : v })}
            >
              {(sizeField.options ?? []).map((o) => (
                <ToggleGroupItem key={o.value} value={o.value}>
                  {"text" in o.label ? o.label.text : t(o.label)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>
        </div>
      ) : null}

      <div className={SECTION}>
        <Field label={t(MS.color)} help={f.color ? undefined : t(MS.colorThemeHelp)}>
          <div className="flex flex-wrap items-center gap-2">
            <ColorWidget
              field={featureFields.find((x) => x.name === "color")!}
              value={f.color ?? ""}
              disabled={!editable}
              locale={null}
              onChange={(v) => {
                const c = typeof v === "string" ? v : "";
                if (!c) set({ color: null });
                else if (/^#[0-9a-fA-F]{6}$/.test(c)) set({ color: c.toUpperCase() });
              }}
            />
            {f.color ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={!editable}
                onClick={() => set({ color: null })}
              >
                {t(MS.colorTheme)}
              </Button>
            ) : null}
          </div>
        </Field>
        {type !== "Point" ? (
          <Field label={t(MS.opacity)}>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={mapFeatureOpacity(f)}
                disabled={!editable}
                aria-label={t(MS.opacity)}
                onChange={(e) => set({ opacity: Number(e.target.value) })}
                className="min-w-0 flex-1 accent-primary"
              />
              <span className="w-10 text-end text-sm tabular-nums">
                {fmt.number(mapFeatureOpacity(f))}
              </span>
              {f.opacity !== undefined ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!editable}
                  onClick={() => set({ opacity: null })}
                >
                  {t(MS.opacityDefault, { value: fmt.number(MAP_FEATURE_OPACITY_DEFAULT) })}
                </Button>
              ) : null}
            </div>
          </Field>
        ) : null}
        {type === "Polygon" ? <Raise feature={f} disabled={!editable} set={set} /> : null}
      </div>

      <div className={SECTION}>
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          {t(MS.showLabel)}
          <Switch
            checked={f.showLabel !== false}
            disabled={!editable}
            onCheckedChange={(on) => set({ showLabel: on ? null : false })}
          />
        </label>
        <Field label={t(MS.minZoom)} help={t(MS.minZoomHelp)}>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="number"
              min={0}
              max={22}
              step={0.5}
              className="w-24"
              disabled={!editable}
              value={f.minZoom ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "") set({ minZoom: null });
                else if (Number(v) >= 0 && Number(v) <= 22) set({ minZoom: Number(v) });
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={!editable}
              onClick={() => set({ minZoom: Math.round(ed.zoom * 2) / 2 })}
            >
              {t(MS.useZoom, { zoom: fmt.number(Math.round(ed.zoom * 10) / 10) })}
            </Button>
          </div>
        </Field>
      </div>

      {editable ? (
        <div className={SECTION}>
          <p className="text-sm font-medium">{t(MS.shape)}</p>
          <div className="flex flex-wrap gap-2">
            {type === "Point" ? (
              <Button variant="outline" size="sm" onClick={() => ed.setTool("polygon", f.id)}>
                <Pentagon aria-hidden="true" />
                {t(MS.toArea)}
              </Button>
            ) : (
              <Tooltip content={t(MS.toPointHelp)}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    set({
                      geometry: {
                        type: "Point",
                        coordinates:
                          f.geometry.type === "Polygon"
                            ? ringLabelPoint(f.geometry.coordinates[0]!)
                            : midpoint(f.geometry.coordinates as number[][]),
                      },
                    })
                  }
                >
                  <CircleDot aria-hidden="true" />
                  {t(MS.toPoint)}
                </Button>
              </Tooltip>
            )}
          </div>
          {type === "Point" ? (
            <p className="text-xs text-muted-foreground">{t(MS.nudgeHelp)}</p>
          ) : null}
        </div>
      ) : null}

      <div className={SECTION}>
        <p className="text-sm font-medium">{t(MS.publication)}</p>
        <p className="text-xs text-muted-foreground">{t(MS.publicationHelp)}</p>
        <div className="flex flex-wrap gap-2">
          {ed.canPublish && !store.isNew(f.id) ? (
            f.status === "published" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => edit(() => store.setPublished(f.id, false))}
              >
                {t(MS.unpublish)}
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => edit(() => store.setPublished(f.id, true))}
              >
                {t(MS.publish)}
              </Button>
            )
          ) : null}
          {editable ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              aria-keyshortcuts="Delete"
              onClick={() => {
                edit(() => store.deleteFeature(f.id));
                ed.select(null);
                ed.announce(t(MS.removed));
              }}
            >
              <Trash2 aria-hidden="true" />
              {t(MS.remove)}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function midpoint(coords: readonly (readonly number[])[]): [number, number] {
  const p = coords[Math.floor((coords.length - 1) / 2)]!;
  const q = coords[Math.ceil((coords.length - 1) / 2)]!;
  return [(p[0]! + q[0]!) / 2, (p[1]! + q[1]!) / 2];
}

function collectionItemHref(
  base: string,
  collections: readonly { id: string; key?: unknown }[],
  target: MapTarget,
) {
  const key = target.entity.slice("collection:".length);
  const c = collections.find((x) => x.key === key);
  return c ? `${base}/collections/${c.id}/items/${target.id}` : null;
}

/** The icon a feature draws without one of its own: its target's tag's, its place's kind's, `pin`. */
function fallbackIcon(
  f: FeatureValue,
  places: readonly { id: string; kind?: unknown }[],
): MapIcon | "tag" | null {
  if (f.target?.entity === "place") {
    const p = places.find((x) => x.id === f.target!.id) as
      | { kind?: string; tagIds?: string[] }
      | undefined;
    if (p?.tagIds?.length) return placeMapIcon(String(p.kind ?? ""));
    return p ? placeMapIcon(String(p.kind ?? "")) : "pin";
  }
  if (f.target) return "pin";
  return f.geometry.type === "Polygon" ? null : "pin";
}

function IconPicker({
  value,
  fallback,
  color,
  disabled,
  onChange,
}: {
  value: string | null;
  fallback: MapIcon | "tag" | null;
  color: string;
  disabled: boolean;
  onChange: (icon: string | null) => void;
}) {
  const t = useT();
  const option = (v: string) => iconField.options?.find((o) => o.value === v)?.label;
  const name = (v: string) => {
    const l = option(v);
    return l ? ("text" in l ? l.text : t(l)) : v;
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{t(MS.icon)}</legend>
      {/* Each glyph alone and large, in the text colour; the chosen one as the map draws it. */}
      <div role="radiogroup" aria-label={t(MS.icon)} className="grid grid-cols-6 gap-1">
        {MAP_ICONS.map((icon) => {
          const on = value === icon;
          return (
            <Tooltip key={icon} content={name(icon)}>
              <button
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={name(icon)}
                disabled={disabled}
                onClick={() => onChange(on ? null : icon)}
                className={cn(
                  "flex aspect-square min-h-10 items-center justify-center rounded-md border border-transparent text-foreground/75 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50",
                  on && "border-primary bg-primary/10",
                )}
              >
                {on ? (
                  <SpriteIcon name={icon} color={color} size={34} />
                ) : (
                  <SpriteIcon name={icon} glyph size={24} />
                )}
              </button>
            </Tooltip>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {value
          ? null
          : fallback
            ? t(MS.iconDefault, { icon: name(fallback === "tag" ? "pin" : fallback) })
            : t(MS.iconNone)}
      </p>
    </fieldset>
  );
}

function Raise({
  feature: f,
  disabled,
  set,
}: {
  feature: FeatureValue;
  disabled: boolean;
  set: (patch: Record<string, unknown>) => void;
}) {
  const t = useT();
  const raised = (f.height ?? 0) > 0;
  const [last, setLast] = useState(f.height ?? 6);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        <span>
          {t(MS.raise)}
          <span className="block text-xs font-normal text-muted-foreground">{t(MS.raiseHelp)}</span>
        </span>
        <Switch
          checked={raised}
          disabled={disabled}
          onCheckedChange={(on) => {
            if (on) set({ height: last > 0 ? last : 6 });
            else {
              setLast(f.height ?? 6);
              set({ height: null, base: null });
            }
          }}
        />
      </label>
      {raised ? (
        <div className="flex gap-3">
          <Field label={t(MS.height)} className="w-28">
            <Input
              type="number"
              min={0}
              max={1000}
              value={f.height ?? ""}
              disabled={disabled}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (e.target.value !== "" && v > 0 && v <= 1000 && v > (f.base ?? 0))
                  set({ height: v });
              }}
            />
          </Field>
          <Field label={t(MS.base)} className="w-28">
            <Input
              type="number"
              min={0}
              max={1000}
              value={f.base ?? ""}
              disabled={disabled}
              onChange={(e) => {
                if (e.target.value === "") return set({ base: null });
                const v = Number(e.target.value);
                if (v >= 0 && v < (f.height ?? 0)) set({ base: v || null });
              }}
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}

function Target({
  feature: f,
  disabled,
  onChange,
}: {
  feature: FeatureValue;
  disabled: boolean;
  onChange: (target: MapTarget | undefined) => void;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ed = useMapEditor();
  const [kind, setKind] = useState(f.target?.entity ?? "");
  const kinds = useMemo(
    () => [
      { value: "", label: t(MS.standsForNothing) },
      { value: "place", label: t(MS.standsForPlace) },
      ...ed.collections.map((c) => ({
        value: `collection:${String(c.key)}`,
        label: t(MS.standsForItem, {
          collection: pickText(c.name, [ed.locale, ui]) ?? String(c.key),
        }),
      })),
    ],
    [t, ed.collections, ed.locale, ui],
  );
  const options = ed.library
    .filter((i) => i.target.entity === kind)
    .map((i) => ({ value: i.target.id, label: i.label }));
  return (
    <Field label={t(MS.standsFor)} help={t(MS.targetHelp)} group>
      <div className="flex flex-col gap-2">
        <Select
          value={kind}
          disabled={disabled}
          aria-label={t(MS.standsFor)}
          onChange={(e) => {
            const k = e.target.value;
            setKind(k);
            if (!k) onChange(undefined);
            else if (k.startsWith("collection:"))
              ed.setShown([...new Set([...ed.shown, k.slice("collection:".length)])]);
          }}
        >
          {kinds.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </Select>
        {kind ? (
          <Combobox
            options={options}
            value={f.target?.entity === kind ? f.target.id : null}
            disabled={disabled}
            placeholder={t(MS.chooseItem)}
            searchPlaceholder={t(MS.search)}
            onChange={(id) => id && onChange({ entity: kind, id })}
          />
        ) : null}
      </div>
    </Field>
  );
}
