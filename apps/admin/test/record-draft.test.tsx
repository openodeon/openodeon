// @vitest-environment jsdom
/**
 * `useRecordDraft` where a regression loses what someone typed: text typed while a save is out, a
 * conflict and the way out that keeps the edits, and a newer record from outside.
 */
import { Toaster } from "@openodeon/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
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

afterEach(cleanup);

describe("useRecordDraft", () => {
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

  it("enters a conflict on a 412, with the edits kept", async () => {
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
});
