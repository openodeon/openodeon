import type { Me } from "@openodeon/sdk";
import { expect, it } from "vitest";
import { recorded } from "../src/shell/replay.ts";
import { meFor } from "./render.tsx";

const replay = { key: "phc_AbCdEf123456", host: "https://eu.i.posthog.com" };
const on = (role: string, more: Partial<Me> = {}): Me => {
  const me = meFor(role);
  return { ...me, ...more, instance: { ...me.instance, replay } };
};

it("records nobody on an install without a PostHog project", () => {
  expect(recorded(meFor("owner"))).toBe(false);
});

it("records members, and not the operator's own staff", () => {
  expect(recorded(on("owner"))).toBe(true);
  expect(recorded(on("admin,translator"))).toBe(true);
  expect(recorded(on("support"))).toBe(false);
  expect(recorded(on("owner", { instanceAdmin: true }))).toBe(false);
});
