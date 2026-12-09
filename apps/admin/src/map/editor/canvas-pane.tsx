/** The canvas and what floats over it: the tools, how it is shown, the hint and the zoom. */
import type { MapPosition } from "@openodeon/schema";
import { Select, ToggleGroup, ToggleGroupItem } from "@openodeon/ui";
import { useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import type { Scene } from "../canvas/types.ts";
import { lacksStreets, type ColorSource } from "../data.ts";
import { frameOf, positionsOf } from "../geometry.ts";
import { LazyMapCanvas } from "../lazy-canvas.tsx";
import type { MapValue } from "../model.ts";
import { MS } from "../strings.ts";
import { StartHere, Toolbar } from "./toolbar.tsx";
import type { EditorState } from "./use-editor-state.ts";

export function CanvasPane({
  state,
  map,
  scene,
}: {
  state: EditorState;
  map: MapValue;
  scene: Scene;
}) {
  const t = useT();
  const fmt = useFormat();
  const { editor, canvas, features, collection, selected, overlayEdit, events, start } = state;
  const { source, empty, setStarted } = state;
  const { access, tool, drawFor, setTool, overlay, zoom, targetLabel } = editor;

  const frameAll = () => {
    const pts = [
      ...features.flatMap((f) => positionsOf(f.geometry)),
      ...collection.features.flatMap((f) =>
        f.geometry.type === "Point" ? [f.geometry.coordinates as MapPosition] : [],
      ),
    ];
    const b = map?.bounds ?? frameOf(pts);
    if (b) canvas.current?.frame(b);
  };

  const hint = overlay
    ? t(
        overlay.step
          ? [MS.matchStep1, MS.matchStep2, MS.matchStep3, MS.matchStep4][overlay.step - 1]!
          : MS.aligning,
      )
    : drawFor
      ? t(MS.hintAreaFor, {
          name: selected ? (targetLabel(selected.target ?? { entity: "", id: "" }) ?? "") : "",
        })
      : t(
          tool === "point"
            ? MS.hintPoint
            : tool === "polygon"
              ? MS.hintPolygon
              : tool === "linestring"
                ? MS.hintLine
                : tool === "bounds"
                  ? MS.hintBounds
                  : MS.hintSelect,
        );

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border bg-muted/30">
      <LazyMapCanvas
        ref={canvas}
        scene={scene}
        tool={tool}
        drawFor={drawFor}
        overlay={overlayEdit}
        events={events}
        start={start}
        label={t(MS.canvas)}
        className="min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      />
      <div className="pointer-events-none absolute start-3 end-24 top-3 flex flex-wrap items-start gap-2 [&>*]:pointer-events-auto">
        <Toolbar tool={tool} setTool={setTool} disabled={access !== "edit"} onFrame={frameAll} />
        <ViewOptions state={state} />
      </div>
      <div className="pointer-events-none absolute inset-x-3 bottom-8 flex flex-col items-center gap-1.5">
        {/* Why the canvas is a plain colour, where it is looked at. */}
        {lacksStreets(map, source) ? (
          <p
            className="pointer-events-auto max-w-lg rounded-md bg-background/90 px-3 py-1.5 text-center text-xs text-muted-foreground shadow-sm backdrop-blur"
            role="note"
            data-testid="no-streets"
          >
            {t(MS.streetsNoSource)}
            {access === "edit" ? ` ${t(MS.streetsPlanInstead)}` : null}
          </p>
        ) : null}
        {hint ? (
          <p
            className="pointer-events-auto max-w-lg rounded-md bg-background/90 px-3 py-1.5 text-center text-xs text-muted-foreground shadow-sm backdrop-blur"
            aria-live="polite"
          >
            {hint}
          </p>
        ) : null}
      </div>
      <span className="pointer-events-none absolute end-14 top-3 rounded bg-background/85 px-2 py-0.5 text-xs tabular-nums text-muted-foreground shadow-sm">
        {t(MS.zoom, { zoom: fmt.number(Math.round(zoom * 10) / 10) })}
      </span>
      {empty ? (
        <StartHere
          onGo={(p) => {
            canvas.current?.flyTo(p, 15);
            setStarted(true);
          }}
        />
      ) : null}
    </div>
  );
}

/** How the canvas shows the map: the texts' language, the website's or the app's colours. */
function ViewOptions({ state }: { state: EditorState }) {
  const t = useT();
  const ctx = useEventCtx();
  const { colorSource, setColorSource } = state;
  const { locale, setLocale } = state.editor;
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-[10px] bg-background/95 p-1 shadow-md ring-1 ring-black/5 backdrop-blur dark:ring-white/10">
      {ctx.locales.length > 1 ? (
        <Select
          aria-label={t(MS.language)}
          value={locale}
          onChange={(e) => setLocale(e.target.value)}
          className="h-8 w-auto border-0 bg-transparent py-0 text-xs shadow-none"
        >
          {ctx.locales.map((l) => (
            <LocaleOption key={l} locale={l} />
          ))}
        </Select>
      ) : null}
      <ToggleGroup
        type="single"
        value={colorSource}
        aria-label={t(MS.colors)}
        onValueChange={(v) => v && setColorSource(v as ColorSource)}
      >
        <ToggleGroupItem value="site" className="h-8 text-xs">
          {t(MS.colorsSite)}
        </ToggleGroupItem>
        <ToggleGroupItem value="app" className="h-8 text-xs">
          {t(MS.colorsApp)}
        </ToggleGroupItem>
      </ToggleGroup>{" "}
    </div>
  );
}

function LocaleOption({ locale }: { locale: string }) {
  const { locale: ui } = useI18n();
  return <option value={locale}>{languageName(locale, ui)}</option>;
}
