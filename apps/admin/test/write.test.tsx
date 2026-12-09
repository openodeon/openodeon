/**
 * `useWrite` at its own boundary: the call, the toast of a success, the stale keys read again
 * before what follows, and where a failure shows.
 */
import { Toaster } from "@openodeon/ui";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AuthError } from "../src/api/client.ts";
import { useWrite, type WriteOptions } from "../src/api/write.ts";
import { I18nProvider } from "../src/i18n/i18n.tsx";

function setup<TData, TVars>(options: WriteOptions<TData, TVars>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider locale="en">
      <QueryClientProvider client={qc}>
        <Toaster>{children}</Toaster>
      </QueryClientProvider>
    </I18nProvider>
  );
  return { qc, ...renderHook(() => useWrite(options), { wrapper }) };
}

describe("useWrite", () => {
  it("toasts a success, reads the stale keys again, then runs what follows", async () => {
    const order: string[] = [];
    const reads = { list: 0, other: 0 };
    const { qc, result } = setup({
      run: async (name: string) => {
        order.push("run");
        return { name };
      },
      done: (saved) => `Saved ${saved.name}`,
      invalidates: (saved, name) => [["org1", "things", saved.name === name ? "list" : "none"]],
      after: () => order.push("after"),
    });
    const read = (key: "list" | "other") => async () => {
      reads[key]++;
      if (reads[key] > 1) order.push(`read ${key}`);
      return reads[key];
    };
    // Queries on screen: an invalidation reads them again.
    const stop = [
      new QueryObserver(qc, {
        queryKey: ["org1", "things", "list", { sort: "name" }],
        queryFn: read("list"),
      }).subscribe(() => {}),
      new QueryObserver(qc, { queryKey: ["org1", "other"], queryFn: read("other") }).subscribe(
        () => {},
      ),
    ];
    await waitFor(() => expect(reads).toEqual({ list: 1, other: 1 }));

    act(() => result.current.mutate("Ada"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    stop.forEach((s) => s());

    expect(order).toEqual(["run", "read list", "after"]);
    expect(reads).toEqual({ list: 2, other: 1 });
    expect(screen.getByRole("status").textContent).toContain("Saved Ada");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes a title as it is, and shows no toast without one", async () => {
    const titled = setup({ run: async () => 1, done: "Done" });
    act(() => titled.result.current.mutate());
    await waitFor(() => expect(titled.result.current.isSuccess).toBe(true));
    expect(screen.getByRole("status").textContent).toContain("Done");
    titled.unmount();

    const quiet = setup({ run: async () => 1, done: () => null });
    act(() => quiet.result.current.mutate());
    await waitFor(() => expect(quiet.result.current.isSuccess).toBe(true));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows a failure as a danger toast with the message of its code, and nothing else", async () => {
    const after = vi.fn();
    const { qc, result } = setup({
      run: async () => {
        throw new AuthError(403, "forbidden");
      },
      done: "Done",
      invalidates: [["org1"]],
      after,
    });
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    act(() => result.current.mutate());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(screen.getByRole("alert").textContent).toContain("Your role does not allow this.");
    expect(screen.queryByRole("status")).toBeNull();
    expect(invalidate).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("leaves an inline failure to the screen, which reads the write's error", async () => {
    const { result } = setup({
      run: async () => {
        throw new AuthError(403, "forbidden");
      },
      failure: "inline",
    });
    act(() => result.current.mutate());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(AuthError);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("gives a failure to a handler in place of the toast", async () => {
    const failure = vi.fn();
    const { result } = setup({
      run: async (_id: string) => {
        throw new TypeError("offline");
      },
      failure,
    });
    act(() => result.current.mutate("a"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(failure).toHaveBeenCalledWith(expect.any(TypeError), "a");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("attempts a write for a caller that waits for its end, failed or not", async () => {
    const { result } = setup({
      run: async (ok: boolean) => {
        if (!ok) throw new AuthError(403, "forbidden");
      },
    });
    await act(() => result.current.attempt(false));
    expect(screen.getByRole("alert").textContent).toContain("Your role does not allow this.");
    await act(() => result.current.attempt(true));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});
