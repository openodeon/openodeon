/**
 * A website visitor's device class, browser family and operating system family, read from the
 * user agent. Coarse on purpose: a handful of families each, with
 * `other` for the rest, so no value narrows a visitor down. The user agent is never stored.
 *
 * - The order of the browser tests matters: Edge, Opera and Samsung Internet also name Chrome
 *   and Safari, and Chrome names Safari.
 * - An iPad that asks for the desktop site sends the user agent of a Mac and counts as one.
 */
import type { StatBrowser, StatDevice, StatOs } from "@openodeon/schema";

export interface AgentClass {
  device: StatDevice;
  browser: StatBrowser;
  os: StatOs;
}

const BROWSERS: readonly [RegExp, StatBrowser][] = [
  [/\bEdg(e|A|iOS)?\//, "edge"],
  [/\bOPR\/|\bOPT\/|\bOpera\b/, "opera"],
  [/\bSamsungBrowser\//, "samsung"],
  [/\bFirefox\/|\bFxiOS\//, "firefox"],
  [/\bChrome\/|\bCriOS\/|\bChromium\//, "chrome"],
  [/\bVersion\/[\d.]+.*\bSafari\/|\b(iPhone|iPad|iPod)\b.*\bAppleWebKit\//, "safari"],
];

const SYSTEMS: readonly [RegExp, StatOs][] = [
  [/\b(iPhone|iPad|iPod)\b/, "ios"],
  [/\bAndroid\b/, "android"],
  [/\bWindows\b/, "windows"],
  [/\bCrOS\b/, "chromeos"],
  [/\bMacintosh\b|\bMac OS X\b/, "macos"],
  [/\bLinux\b|\bX11\b/, "linux"],
];

function deviceOf(ua: string, os: StatOs): StatDevice {
  if (/\biPad\b|\bTablet\b|\bKindle\b|\bSilk\//.test(ua)) return "tablet";
  if (os === "android") return /\bMobile\b/.test(ua) ? "mobile" : "tablet";
  if (os === "ios" || /\bMobi|\bWindows Phone\b/.test(ua)) return "mobile";
  return "desktop";
}

/** The visitor's device class, browser family and operating system family. */
export function classifyAgent(userAgent: string): AgentClass {
  const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1] ?? "other";
  const os = SYSTEMS.find(([re]) => re.test(userAgent))?.[1] ?? "other";
  return { device: deviceOf(userAgent, os), browser, os };
}
