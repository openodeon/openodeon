/**
 * The app theme's tokens against the iPhone app's own (`ThemeEngine.swift`): the shell's colours,
 * the radius of each theme radius and the spacing scale of each density. A change on one side
 * fails here until the other follows.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { APP_SHELL_COLORS } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { APP_DENSITY_SCALE, APP_RADII, appPalette, appTokens } from "../../src/app/index.ts";

const swift = readFileSync(
  fileURLToPath(
    new URL("../../../../apps/ios/Sources/ThemeEngine/ThemeEngine.swift", import.meta.url),
  ),
  "utf8",
);

describe("the app theme's tokens", () => {
  it("has the shell's colours of the iPhone app", () => {
    const shell = /static let shell = ThemeColors\(([^)]*)\)/s.exec(swift)![1]!;
    const colors = Object.fromEntries(
      [...shell.matchAll(/(\w+): "(#[0-9A-Fa-f]{6})"/g)].map((m) => [m[1], m[2]!.toLowerCase()]),
    );
    expect(colors).toEqual(APP_SHELL_COLORS);
  });

  it("has the iPhone app's radius for each theme radius", () => {
    const body = /static func radius\(.*?\{(.*?)\n    \}/s.exec(swift)![1]!;
    const of = (name: string) => Number(new RegExp(`\\.${name}\\b[^:]*: (\\d+)`).exec(body)![1]);
    expect({
      none: of("none"),
      small: of("small"),
      medium: of("medium"),
      large: of("large"),
    }).toEqual(APP_RADII);
  });

  it("has the iPhone app's spacing scale for each density", () => {
    const body = /static func density\(.*?\{(.*?)\n    \}/s.exec(swift)![1]!;
    const of = (name: string) => Number(new RegExp(`\\.${name}\\b[^:]*: ([\\d.]+)`).exec(body)![1]);
    expect({
      compact: of("compact"),
      regular: of("regular"),
      comfortable: of("comfortable"),
    }).toEqual(APP_DENSITY_SCALE);
  });

  it("falls back as the app does: a raised surface to the surface, an accent to the primary", () => {
    const palette = appPalette({
      colors: { surface: "#101010", primary: "#ff0000", onPrimary: "#000000" },
    });
    expect(palette.surfaceRaised).toBe("#101010");
    expect(palette.accent).toBe("#ff0000");
    expect(palette.onAccent).toBe("#000000");
    expect(palette.background).toBe(APP_SHELL_COLORS.background);
    // An accent of the theme's own keeps the shell's text colour on it unless the theme sets one.
    expect(appPalette({ colors: { accent: "#00ff00", onPrimary: "#000000" } }).onAccent).toBe(
      APP_SHELL_COLORS.onAccent,
    );
  });

  it("scales spacing by density and never the text", () => {
    const base = { colors: {}, fontDesign: "default", motion: "full" } as const;
    expect(appTokens({ ...base, density: "compact" }).density).toBe(0.8);
    expect(appTokens({ ...base, density: "comfortable", radius: "large" })).toMatchObject({
      density: 1.25,
      radius: 20,
      smallRadius: 12,
    });
    expect(appTokens({ ...base, density: "regular", colors: { background: "#0a0a0a" } }).dark).toBe(
      true,
    );
  });
});
