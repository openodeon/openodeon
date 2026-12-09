/**
 * `useRecordDraft` at its own boundary: the draft of a stored record, when it is dirty, the save
 * and its answer, a conflict and its two ways out, a newer record from outside, and a refusal that
 * names a field.
 */
import { Toaster } from "@openodeon/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { OdeonApiError } from "../src/api/client.ts";
import { useRecordDraft, type RecordDraftOptions } from "../src/forms/record-draft.ts";
import { I18nProvider } from "../src/i18n/i18n.tsx";

interface Rec {
  updatedAt: string;
  name: string;
  note: string | null;
}
interface Draft {
  name: string;
  note: string;
}
type Patch = Partial<Pick<Rec, "name" | "note">>;

const rec = (over: Partial<Rec> = {}): Rec => ({
  updatedAt: "v1",
  name: "Ada",
  note: null,
  ...over,
});

const refusal = (status: number, code: string, details?: Record<string, unknown>) =>
  new OdeonApiError({
    status,
    body: { error: { code, ...details } },
    method: "PATCH",
    url: "/",
  });

/** A server holding one record: a write with another version than its own is refused. */
function server(first: Rec) {
  let held = first;
  let n = 1;
  const sent: { patch: Patch; ifMatch: string }[] = [];
  return {
    sent,
    get held() {
      return held;
    },
    /** Someone else writes the record. */
    others(change: Partial<Rec>) {
      held = { ...held, ...change, updatedAt: `v${++n}` };
      return held;
    },
    send: async (patch: Patch, base: Rec) => {
      if (base.updatedAt !== held.updatedAt) throw refusal(412, "version_mismatch");
      sent.push({ patch, ifMatch: base.updatedAt });
      held = { ...held, ...patch, updatedAt: `v${++n}` };
      return held;
    },
    read: async () => held,
  };
}

function setup(
  stored: Rec,
  options: Partial<RecordDraftOptions<Rec, Draft, Patch>> &
    Pick<RecordDraftOptions<Rec, Draft, Patch>, "send">,
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider locale="en">
      <QueryClientProvider client={qc}>
        <Toaster>{children}</Toaster>
      </QueryClientProvider>
    </I18nProvider>
  );
  const hook = renderHook(
    ({ stored }) =>
      useRecordDraft<Rec, Draft, Patch>(stored, {
        toDraft: (r) => ({ name: r.name, note: r.note ?? "" }),
        // Sent trimmed, an empty note as none.
        toPatch: (from, d) => ({
          ...(d.name.trim() !== from.name ? { name: d.name.trim() } : {}),
          ...(d.note.trim() !== from.note ? { note: d.note.trim() || null } : {}),
        }),
        ...options,
      }),
    { wrapper, initialProps: { stored } },
  );
  const edit = (change: Partial<Draft>) =>
    act(() => hook.result.current.setDraft((d) => ({ ...d, ...change })));
  return { qc, ...hook, edit, now: () => hook.result.current };
}

describe("useRecordDraft", () => {
  it("starts from the stored record, clean", () => {
    const { now } = setup(rec({ note: "hello" }), { send: vi.fn() });
    expect(now().draft).toEqual({ name: "Ada", note: "hello" });
    expect(now().base.updatedAt).toBe("v1");
    expect(now().dirty).toBe(false);
    expect(now().patch).toEqual({});
    expect(now().status).toBe("idle");
  });

  it("is dirty when a save would send something, and clean again once discarded", async () => {
    const send = vi.fn();
    const { now, edit } = setup(rec(), { send });
    // A space after the name is not sent, so it is no edit.
    edit({ name: "Ada " });
    expect(now().dirty).toBe(false);
    expect(await act(() => now().save())).toEqual({ status: "saved", record: rec() });
    expect(send).not.toHaveBeenCalled();

    edit({ name: "Grace" });
    expect(now().dirty).toBe(true);
    expect(now().patch).toEqual({ name: "Grace" });
    act(() => now().discard());
    expect(now().dirty).toBe(false);
    expect(now().draft.name).toBe("Ada");
  });

  it("saves the patch with the record's version, takes the answer, toasts and runs what follows", async () => {
    const api = server(rec());
    const after = vi.fn();
    const { qc, now, edit } = setup(rec(), {
      send: api.send,
      done: (saved) => `Saved ${saved.name}`,
      invalidates: [["org1", "things"]],
      after,
    });
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    edit({ name: "Grace" });
    const result = await act(() => now().save());
    expect(result).toEqual({ status: "saved", record: api.held });
    expect(api.sent).toEqual([{ patch: { name: "Grace" }, ifMatch: "v1" }]);
    expect(now().base).toBe(api.held);
    expect(now().draft).toEqual({ name: "Grace", note: "" });
    expect(now().dirty).toBe(false);
    expect(now().status).toBe("saved");
    expect(screen.getByRole("status").textContent).toContain("Saved Grace");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["org1", "things"] });
    expect(after).toHaveBeenCalledWith(api.held, rec());
    // The next save is made on the answer.
    edit({ note: "hi" });
    expect(now().status).toBe("idle");
    await act(() => now().save({ quiet: true }));
    expect(api.sent[1]).toEqual({ patch: { note: "hi" }, ifMatch: "v2" });
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("keeps what was typed while the save was out", async () => {
    let answer!: (r: Rec) => void;
    const { now, edit } = setup(rec(), {
      send: () => new Promise<Rec>((resolve) => (answer = resolve)),
    });
    edit({ name: "Grace" });
    let saving!: Promise<unknown>;
    act(() => void (saving = now().save()));
    await waitFor(() => expect(now().saving).toBe(true));
    expect(now().status).toBe("saving");
    edit({ note: "typed meanwhile" });
    await act(async () => {
      answer(rec({ updatedAt: "v2", name: "Grace" }));
      await saving;
    });
    expect(now().draft).toEqual({ name: "Grace", note: "typed meanwhile" });
    expect(now().patch).toEqual({ note: "typed meanwhile" });
  });

  it("enters a conflict on a 412, with the edits kept and no toast", async () => {
    const api = server(rec());
    const { now, edit } = setup(rec(), { send: api.send, read: api.read, done: "Saved" });
    edit({ name: "Grace" });
    api.others({ name: "Linus" });
    const result = await act(() => now().save());
    expect(result.status).toBe("conflict");
    expect(now().conflict).toBe(true);
    expect(now().status).toBe("conflict");
    expect(now().error).toBeNull();
    expect(now().draft.name).toBe("Grace");
    expect(now().dirty).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("settles a conflict with theirs: their record, the edits dropped", async () => {
    const api = server(rec());
    const { now, edit } = setup(rec(), { send: api.send, read: api.read });
    edit({ name: "Grace" });
    const theirs = api.others({ name: "Linus" });
    await act(() => now().save());
    await act(() => now().resolve("theirs"));
    expect(now().conflict).toBe(false);
    expect(now().base).toBe(theirs);
    expect(now().draft.name).toBe("Linus");
    expect(now().dirty).toBe(false);
    expect(api.sent).toEqual([]);
  });

  it("settles a conflict with mine: the same patch over their record, the rest theirs", async () => {
    const api = server(rec());
    const { now, edit } = setup(rec(), { send: api.send, read: api.read, done: "Saved" });
    edit({ name: "Grace" });
    api.others({ name: "Linus", note: "theirs" });
    await act(() => now().save());
    const result = await act(() => now().resolve("mine"));
    expect(result.status).toBe("saved");
    expect(api.sent).toEqual([{ patch: { name: "Grace" }, ifMatch: "v2" }]);
    expect(api.held).toMatchObject({ name: "Grace", note: "theirs" });
    expect(now().conflict).toBe(false);
    expect(now().base).toBe(api.held);
    expect(now().draft).toEqual({ name: "Grace", note: "theirs" });
    expect(now().dirty).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("Saved");
  });

  it("takes a newer stored record while clean", () => {
    const { now, rerender } = setup(rec(), { send: vi.fn() });
    const newer = rec({ updatedAt: "v2", name: "Linus" });
    rerender({ stored: newer });
    expect(now().base).toBe(newer);
    expect(now().draft.name).toBe("Linus");
    expect(now().dirty).toBe(false);
  });

  it("takes a newer stored record under the edits when it left the edited fields alone", async () => {
    const api = server(rec());
    const { now, edit, rerender } = setup(rec(), { send: api.send });
    edit({ name: "Grace" });
    rerender({ stored: api.others({ note: "theirs" }) });
    expect(now().draft).toEqual({ name: "Grace", note: "theirs" });
    expect(now().patch).toEqual({ name: "Grace" });
    // Saved on their version: no conflict.
    expect((await act(() => now().save())).status).toBe("saved");
    expect(api.sent).toEqual([{ patch: { name: "Grace" }, ifMatch: "v2" }]);
  });

  it("keeps its record when a newer one changed an edited field, so the save is a conflict", async () => {
    const api = server(rec());
    const { now, edit, rerender } = setup(rec(), { send: api.send, read: api.read });
    edit({ name: "Grace" });
    rerender({ stored: api.others({ name: "Linus" }) });
    expect(now().base.updatedAt).toBe("v1");
    expect(now().draft.name).toBe("Grace");
    expect((await act(() => now().save())).status).toBe("conflict");
    expect(api.sent).toEqual([]);
  });

  it("shows a refusal as a toast and names the field it is about", async () => {
    const { now, edit } = setup(rec(), {
      send: async () => {
        throw refusal(422, "invalid_body", { field: "name.en" });
      },
    });
    edit({ name: "Grace" });
    const result = await act(() => now().save());
    expect(result.status).toBe("error");
    expect(now().status).toBe("error");
    expect(now().conflict).toBe(false);
    expect(now().error).toBeInstanceOf(OdeonApiError);
    expect(now().errorField).toBe("name");
    expect(now().draft.name).toBe("Grace");
    expect(screen.getByRole("alert")).toBeTruthy();
    act(() => now().dismissError());
    expect(now().error).toBeNull();
    expect(now().errorField).toBeNull();
  });

  it("leaves an inline failure to the form, and names no field the draft does not have", async () => {
    const { now, edit } = setup(rec(), {
      send: async () => {
        throw refusal(422, "invalid_body", { field: "elsewhere" });
      },
      failure: "inline",
    });
    edit({ name: "Grace" });
    await act(() => now().save());
    expect(now().error).toBeInstanceOf(OdeonApiError);
    expect(now().errorField).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
