import { describe, expect, it } from "vitest";
import { apiClient } from "../src/api.ts";
import { LiveStream, sseParser } from "../src/live.ts";
import { EDITION_ID, fakeServer, until } from "./fake-server.ts";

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

  it("reconnects after the stream ends, with the stream's retry hint", async () => {
    const { server, heard, stream } = open({ retryMs: 5_000 });
    await until(() => stream.up);
    server.dropStreams();
    // The fake server hints 20 ms: the stream is back long before the 5 s backoff.
    await until(() => heard.join(",") === "up,down,up", 1000);
    stream.close();
  });
});
