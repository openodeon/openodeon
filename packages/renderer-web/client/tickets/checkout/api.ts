/** The checkout's calls to the ticketing endpoints at `data.api`. */
import { solveChallenge } from "../../pow.ts";
import type { BasketLine } from "../basket.ts";
import type { CodeCheck } from "../code.ts";
import { call, CallError } from "../ui.ts";
import type { Checkout } from "./state.ts";
import type { Availability, Held } from "./types.ts";

export const getAvailability = (c: Checkout) => call<Availability>(`${c.api}/availability`);

/** An order as its page shows it, in the checkout's locale. */
export const getOrder = (c: Checkout, token: string) =>
  call<Held>(`${c.api}/orders/${token}?locale=${encodeURIComponent(c.data.locale)}`);

/** Gives a held order up on the server (`DELETE`): the answer, or `failed` without one. */
export async function giveUp(
  c: Checkout,
  token: string,
): Promise<"released" | "started" | "failed"> {
  try {
    await call(`${c.api}/orders/${token}`, { method: "DELETE" });
    return "released";
  } catch (e) {
    if (e instanceof CallError && e.code === "payment_started") return "started";
    // Gone or lapsed already: nothing is held.
    if (e instanceof CallError && e.status === 404) return "released";
    return "failed";
  }
}

/**
 * Holds `lines` under `basketId`: a proof of work, then the hold, in place of the basket's held
 * order when there is one.
 */
export async function postHold(
  c: Checkout,
  basketId: string,
  lines: BasketLine[],
  code: string | undefined,
) {
  const challenge = await call<{ challenge: string; bits: number }>(`${c.api}/orders/challenge`);
  const pow = await solveChallenge(challenge.challenge, challenge.bits);
  return call<Held & { token: string; id: string }>(`${c.api}/orders`, {
    method: "POST",
    body: {
      basketId,
      lines,
      pow: pow ?? "",
      locale: c.data.locale,
      source: c.fromApp ?? "web",
      ...(code ? { code } : {}),
      ...(c.claim ? { claimCode: c.claim } : {}),
      ...(c.basket.order ? { replaceOrderToken: c.basket.order.token } : {}),
      ...(c.basket.testKey ? { test: true, testKey: c.basket.testKey } : {}),
    },
  });
}

export const postCodeCheck = (c: Checkout, code: string) =>
  call<CodeCheck>(`${c.api}/codes/check`, {
    method: "POST",
    body: {
      code,
      ...(c.data.editionId ? { editionId: c.data.editionId } : {}),
      locale: c.data.locale,
    },
  });

/** Pays the held order `token` with the buyer's details: the provider's page, or none to go to. */
export const postPay = (
  c: Checkout,
  token: string,
  buyer: {
    email: string;
    name: string;
    answers: Record<string, string | string[]>;
    holders?: { lineId: string; names: string[] }[];
  },
) =>
  call<{ state: string; url?: string }>(`${c.api}/orders/${token}/pay`, {
    method: "POST",
    body: {
      ...buyer,
      acceptTerms: true,
      locale: c.data.locale,
      ...(c.claim ? { claimCode: c.claim } : {}),
    },
  });
