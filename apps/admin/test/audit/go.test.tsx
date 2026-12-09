/**
 * `/go/<type>/<id>`: what a visitor sent opens in the inbox of its event's forms, narrowed to its
 * form, whatever its state, with the submission open; a form's settings open on its Settings tab.
 */
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { GoToEntityPage } from "../../src/audit/go.tsx";
import { address, edition, event, org, renderInApp } from "../render.tsx";
import { serve, type Served } from "../site/publish/serve.ts";

const ED = `/o/${org.slug}/e/${event.slug}/ed/${edition.id}`;

let api: Served;
beforeEach(() => {
  api = serve();
  api.on("GET", `/v1/events/${event.id}`, event);
  api.on("GET", "/v1/editions", { items: [edition], nextCursor: null });
});

describe("the address that opens an item's page", () => {
  it("opens a submission in the inbox, narrowed to its form and open", async () => {
    api.on("GET", "/v1/form-submissions/s1", { id: "s1", formId: "f1", eventId: event.id });
    renderInApp(<GoToEntityPage type="form_submission" id="s1" />, { router: true });
    await waitFor(() => expect(address.href).toContain("/forms/inbox"));
    const [path, query] = address.href.split("?");
    expect(path).toBe(`${ED}/forms/inbox`);
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      status: "all",
      form: "f1",
      submission: "s1",
    });
  });

  it("opens a form's notifications on its Settings tab", async () => {
    api.on("GET", "/v1/form-settings/x1", { id: "x1", formId: "f1", eventId: event.id });
    renderInApp(<GoToEntityPage type="form_settings" id="x1" />, { router: true });
    await waitFor(() => expect(address.href).toBe(`${ED}/forms/f1?tab=settings`));
  });
});
