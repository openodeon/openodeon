/**
 * The resource services: one `ResourceService` per resource definition, sharing a database and
 * the host's hooks. MCP, the API and imports call these, with their own caller context.
 */
import type { Db } from "@openodeon/db";
import { resourceDefs } from "./defs.ts";
import { createResourceService, type ResourceService, type ServiceHooks } from "./service.ts";

export interface Services {
  /** By resource name: `sessions`, `lineup-entries`, ... */
  readonly resources: Readonly<Record<string, ResourceService>>;
  resource(name: string): ResourceService;
  /** The host's hooks the services were made with. */
  readonly hooks: ServiceHooks;
}

export function createServices(deps: { db: Db; hooks?: ServiceHooks }): Services {
  const resources = Object.fromEntries(
    resourceDefs.map((d) => [d.name, createResourceService(deps.db, d, deps.hooks)]),
  );
  return {
    resources,
    hooks: deps.hooks ?? {},
    resource(name) {
      const s = resources[name];
      if (!s) throw new Error(`unknown resource ${name}`);
      return s;
    },
  };
}
