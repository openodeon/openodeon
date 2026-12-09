/** Where the map screens are, under the edition in the URL. */
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";

export function useEditionBase(): string {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return `/o/${org.slug}/e/${ctx.event.slug}/ed/${ctx.edition?.id ?? ""}`;
}

export const mapsPath = (base: string) => `${base}/maps`;
export const mapPath = (base: string, id: string) => `${base}/maps/${id}`;
