// Which API paths an event's own names serve under /_/api (`isAppApiPath`), the rule both
// Caddyfiles and the website's relay apply.
import { expect, it } from "vitest";
import { isAppApiPath } from "../src/index.ts";

const event = "5adb5d25-9de6-45f9-992c-8ec6772c2dd5";
const token = `${event}.AAAAAAAAAAAAAAAAAAAAAA`;

it("passes the apps' paths and ticketing's public ones", () => {
  for (const path of [
    "/v1/snapshots/current",
    "/v1/live",
    "/v1/forms/x/submissions",
    `/v1/events/${event}/availability`,
    `/v1/events/${event}/checkout`,
    `/v1/events/${event}/orders`,
    `/v1/events/${event}/orders/challenge`,
    `/v1/events/${event}/orders/${token}`,
    `/v1/events/${event}/orders/${token}/pay`,
    `/v1/events/${event}/tickets/${event}.v.AAAAAAAAAAAAAAAAAAAAAA`,
    `/v1/events/${event}/tickets/${event}.m.AAAAAAAAAAAAAAAAAAAAAA/sessions`,
    `/v1/events/${event}/tickets/${event}.m.AAAAAAAAAAAAAAAAAAAAAA/bookings`,
    `/v1/events/${event}/tickets/${event}.m.AAAAAAAAAAAAAAAAAAAAAA/bookings/${event}`,
    `/v1/events/${event}/codes/check`,
  ]) {
    expect(isAppApiPath(path), path).toBe(true);
  }
});

it("refuses the management routes of an event and anything deeper than the shapes", () => {
  for (const path of [
    "/v1/me",
    `/v1/events/${event}`,
    "/v1/events",
    `/v1/events/${event}/orders/${token}/pay/more`,
    `/v1/events/${event}/tickets`,
    `/v1/events/${event}/tickets/${event}.m.AAAAAAAAAAAAAAAAAAAAAA/bookings/${event}/more`,
    `/v1/events/${event}/codes`,
    `/v1/events/${event}/checkout/more`,
    "/v1/codes/report",
    "/v1/webhooks/stripe/x",
  ]) {
    expect(isAppApiPath(path), path).toBe(false);
  }
});
