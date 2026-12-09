import { describe, expect, it } from "vitest";
import { apiClient } from "../src/api.ts";
import { LiveStream, sseParser } from "../src/live.ts";
import { EDITION_ID, fakeServer, tick, until } from "./fake-server.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("sseParser", () => {
  it("reads events across chunks, and skips comments", () => {
    const p = sseParser();
    expect(p.push(bytes("retry: 5000\n: ok\n\n"))).toEqual([{ event: "", data: "", retry: 5000 }]);
    expect(p.push(bytes('event: feed\ndata: {"coll'))).toEqual([]);
    expect(
      p.push(bytes('ection":"sessions"}\n\n: heartbeat\n\nevent: layout\ndata: {}\n\n')),
    ).toEqual([
      { event: "feed", data: '{"collection":"sessions"}' },
      { event: "layout", data: "{}" },
    ]);
  });

  it("takes CRLF line ends and data over several lines", () => {
    expect(sseParser().push(bytes("event: resync\r\ndata: a\r\ndata:b\r\n\r\n"))).toEqual([
      { event: "resync", data: "a\nb" },
    ]);
  });
});

describe("LiveStream", () => {
  function open(options = {}) {
    const server = fakeServer();
    const heard: string[] = [];
    const stream = new LiveStream(
      apiClient("http://api.test", server.fetch),
      EDITION_ID,
      {
        up: () => heard.push("up"),
        down: () => heard.push("down"),
        feed: (collection) => heard.push(`feed ${collection}`),
        resync: () => heard.push("resync"),
        layout: () => heard.push("layout"),
      },
      { retryMs: 10, maxRetryMs: 20, ...options },
    );
    return { server, heard, stream };
  }

  it("subscribes to the edition and hands on the events", async () => {
    const { server, heard, stream } = open();
    await until(() => stream.up);
    expect(server.calls[0]!.query.get("edition")).toBe(EDITION_ID);
    expect(server.calls[0]!.headers.get("accept")).toBe("text/event-stream");
    server.emit("feed", { collection: "sessions" });
    server.emit("resync");
    server.emit("layout");
    await until(() => heard.length === 4);
    expect(heard).toEqual(["up", "feed sessions", "resync", "layout"]);
    stream.close();
    await until(() => server.streams() === 0);
    expect(stream.up).toBe(false);
  });

  it("reconnects after the stream ends, with the stream's retry hint", async () => {
    const { server, heard, stream } = open({ retryMs: 5_000 });
    await until(() => stream.up);
    server.dropStreams();
    // The fake server hints 20 ms: the stream is back long before the 5 s backoff.
    await until(() => heard.join(",") === "up,down,up", 1000);
    stream.close();
  });

  it("counts a silent stream as dead", async () => {
    const { server, heard, stream } = open({ silenceMs: 30 });
    await until(() => heard.includes("down"), 1000);
    expect(server.count("/v1/live")).toBeGreaterThanOrEqual(1);
    stream.close();
  });

  it("keeps trying while the server is down, and stops when closed", async () => {
    const { server, stream } = open();
    await until(() => stream.up);
    server.state.down = true;
    server.dropStreams();
    await tick(80);
    const tries = server.count("/v1/live");
    expect(tries).toBeGreaterThan(1);
    expect(stream.up).toBe(false);
    stream.close();
    await tick(60);
    expect(server.count("/v1/live")).toBeLessThanOrEqual(tries + 1);
  });
});
