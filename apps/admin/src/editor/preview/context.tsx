/**
 * The preview engine for the site screens, the app screens and the form builder: loaded the first
 * time a preview pane mounts (the engine chunk and the wasm module, never at sign-in), shared by
 * every pane under the provider, and kept current by the live channel while one is on screen.
 */
import type { PreviewEdition, PreviewEvent, PreviewSeason } from "@openodeon/document";
import type { DataQuery } from "@openodeon/schema";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import siteAssets from "virtual:odeon-site-assets";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  AppRenderOutcome,
  AppRenderRequest,
  FormRenderRequest,
  RenderOutcome,
  RenderRequest,
} from "./engine.ts";
import type { FeedCollections } from "./feeds.ts";
import { useOrg } from "../../auth/session.tsx";
import { siteKeys } from "../../site/queries.ts";
import { followLive } from "./live.ts";

/** What the panes use of the engine (`PreviewEngine`, or a fake in tests). */
export interface Engine {
  readonly feeds: Pick<FeedCollections, "onChange" | "catchUp" | "catchUpAll" | "revision">;
  render(req: RenderRequest): Promise<RenderOutcome>;
  renderSnapshot(
    snapshot: RenderOutcome["snapshot"],
    req: Omit<RenderRequest, "docs">,
  ): Promise<RenderOutcome>;
  /** How many items a query gives now in a locale (the query widget's count); absent in fakes. */
  count?(locale: string, query: DataQuery): Promise<number>;
  /** One screen of the app draft, for the phone preview. */
  renderApp?(req: AppRenderRequest): Promise<AppRenderOutcome>;
  /** A form in a state, for the form builder's preview. */
  renderForm?(req: FormRenderRequest): Promise<{ html: string }>;
  /** The event's editions changed: those a block's query may name; absent in fakes. */
  setEditions?(editions: readonly PreviewEdition[]): void;
  /** The event's seasons changed: those a block's query may name; absent in fakes. */
  setSeasons?(seasons: readonly PreviewSeason[]): void;
  dispose(): void;
}

export type EngineState =
  | { status: "idle" | "loading" }
  | { status: "ready"; engine: Engine }
  /**
   * `wasm`: the module did not load or compile. `chunk`: the engine's script is gone (an upgrade:
   * reload). `other`: anything else.
   */
  | { status: "failed"; reason: "wasm" | "chunk" | "other"; error: unknown };

export type EngineLoader = (o: {
  event: PreviewEvent;
  edition: PreviewEdition;
  editions: readonly PreviewEdition[];
}) => Promise<Engine>;

class EngineLoadError extends Error {
  readonly reason: "wasm" | "chunk" | "other";
  readonly error: unknown;
  constructor(reason: "wasm" | "chunk" | "other", error: unknown) {
    super(reason);
    this.reason = reason;
    this.error = error;
  }
}

/** The real engine: the engine chunk, the wasm core, the site catalogs. */
export const loadEngine: EngineLoader = async ({ event, edition, editions }) => {
  let mod: typeof import("./engine-entry.ts");
  try {
    mod = await import("./engine-entry.ts");
  } catch (error) {
    throw new EngineLoadError("chunk", error);
  }
  let core;
  try {
    core = await mod.loadWasmCore();
  } catch (error) {
    throw new EngineLoadError("wasm", error);
  }
  const engine = new mod.PreviewEngine({
    core,
    event,
    edition,
    editions,
    assets: {
      base: siteAssets.base,
      css: siteAssets.css,
      fonts: siteAssets.fonts,
      map: siteAssets.map,
    },
  });
  await engine.prepare();
  return engine;
};

interface EngineContext {
  state: EngineState;
  /** Starts loading (a pane mounted). */
  start(): void;
  /** Loads again after a failure. */
  retry(): void;
  /** A pane is on screen: follow the live channel. Returns the release. */
  retain(): () => void;
}

const Ctx = createContext<EngineContext | null>(null);
const NO_EDITIONS: readonly PreviewEdition[] = [];
const NO_SEASONS: readonly PreviewSeason[] = [];

export function PreviewEngineProvider({
  event,
  edition,
  editions = NO_EDITIONS,
  seasons = NO_SEASONS,
  load = loadEngine,
  statusKey: givenStatusKey,
  children,
}: {
  event: PreviewEvent;
  edition: PreviewEdition | null;
  /** The event's live editions: a block's query may name one of them. */
  editions?: readonly PreviewEdition[];
  /** The event's live seasons (a venue's): a block's query may name one of them. */
  seasons?: readonly PreviewSeason[];
  load?: EngineLoader;
  /**
   * The key a `layout` event refreshes: the published state the header shows. The site's, unless
   * another is given.
   */
  statusKey?: QueryKey;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const { org } = useOrg();
  const siteStatusKey = useMemo(() => siteKeys.status(org.id), [org.id]);
  const statusKey = givenStatusKey ?? siteStatusKey;
  const [state, setState] = useState<EngineState>({ status: "idle" });
  const [panes, setPanes] = useState(0);
  const attempt = useRef(0);
  const engineRef = useRef<Engine | null>(null);
  // The engine is loaded once: the editions made or renamed since reach it as they change.
  const editionsRef = useRef(editions);
  useEffect(() => {
    editionsRef.current = editions;
    engineRef.current?.setEditions?.(editions);
  }, [editions]);
  const seasonsRef = useRef(seasons);
  useEffect(() => {
    seasonsRef.current = seasons;
    engineRef.current?.setSeasons?.(seasons);
  }, [seasons]);

  const run = useCallback(() => {
    if (!edition) return;
    const n = ++attempt.current;
    setState({ status: "loading" });
    load({ event, edition, editions: editionsRef.current }).then(
      (engine) => {
        if (n !== attempt.current) return engine.dispose();
        engine.setSeasons?.(seasonsRef.current);
        engineRef.current = engine;
        setState({ status: "ready", engine });
      },
      (error: unknown) => {
        if (n !== attempt.current) return;
        const reason = error instanceof EngineLoadError ? error.reason : "other";
        const cause = error instanceof EngineLoadError ? error.error : error;
        setState({ status: "failed", reason, error: cause });
      },
    );
  }, [event, edition, load]);

  const started = useRef(false);
  const start = useCallback(() => {
    if (started.current) return;
    started.current = true;
    run();
  }, [run]);

  useEffect(
    () => () => {
      attempt.current++;
      engineRef.current?.dispose();
    },
    [],
  );

  // The live channel, on every site screen: a `layout` event (someone published, rolled back or
  // unpublished) refreshes the header's published state, which writes the live version to the
  // store (`publish/actions.tsx`). Feeds catch up while a pane shows the engine's output.
  const engine = state.status === "ready" ? state.engine : null;
  const onScreen = panes > 0;
  const following = useRef<Engine | null>(null);
  const editionId = edition?.id;
  useEffect(() => {
    if (!editionId) return;
    return followLive(editionId, {
      feed: (name) => void following.current?.feeds.catchUp(name),
      resync: () => void following.current?.feeds.catchUpAll(),
      layout: () => void qc.invalidateQueries({ queryKey: statusKey }),
    });
  }, [editionId, qc, statusKey]);
  // Back on a pane after a while without one: what changed meanwhile.
  useEffect(() => {
    following.current = engine && onScreen ? engine : null;
    if (following.current) void following.current.feeds.catchUpAll();
  }, [engine, onScreen]);

  const retain = useCallback(() => {
    setPanes((n) => n + 1);
    return () => setPanes((n) => n - 1);
  }, []);

  return <Ctx.Provider value={{ state, start, retry: run, retain }}>{children}</Ctx.Provider>;
}

/** The engine, loading it on first use. */
export function usePreviewEngine(): EngineContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePreviewEngine outside the site screens");
  const { start } = ctx;
  useEffect(() => start(), [start]);
  return ctx;
}

/** The engine once it is ready, without loading it; null before, after a failure, or outside. */
export function useReadyEngine(): Engine | null {
  const state = useContext(Ctx)?.state;
  return state?.status === "ready" ? state.engine : null;
}
