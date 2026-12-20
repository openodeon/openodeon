/**
 * The push transports against local stand-ins: APNs as a cleartext HTTP/2 server on
 * loopback, FCM and Google's token endpoint as a fetch function. Nothing leaves the machine.
 */
import { generateKeyPairSync, verify } from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import type { ApnsCredential, FcmCredential, PushMessage } from "@openodeon/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApnsTransport } from "../src/push/apns.ts";
import { FcmTransport } from "../src/push/fcm.ts";

const message: PushMessage = {
  title: "Doors open",
  body: "Gates A and B",
  payload: {
    v: 1,
    notificationId: "00000000-0000-4000-8000-000000000001",
    eventId: "00000000-0000-4000-8000-000000000002",
  },
  collapseId: "00000000-0000-4000-8000-000000000001",
};

const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const apnsCred: ApnsCredential = {
  platform: "ios",
  keyId: "ABC123DEFG",
  teamId: "TEAM123456",
  bundleId: "com.example.fest",
  p8: ec.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

const b64json = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

describe("APNs", () => {
  let server: http2.Http2Server;
  let origin: string;
  const seen: { headers: http2.IncomingHttpHeaders; body: string }[] = [];
  let answer: (token: string) => { status: number; reason?: string } = () => ({ status: 200 });

  beforeAll(async () => {
    server = http2.createServer();
    server.on("stream", (stream, headers) => {
      let body = "";
      stream.on("data", (c: Buffer) => (body += c.toString()));
      stream.on("end", () => {
        seen.push({ headers, body });
        const token = String(headers[":path"]).split("/").pop()!;
        const a = answer(token);
        stream.respond({ ":status": a.status, "content-type": "application/json" });
        stream.end(a.reason ? JSON.stringify({ reason: a.reason }) : "");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("posts the alert and the payload with a valid ES256 token", async () => {
    const t = new ApnsTransport({ origin });
    const r = await t.send(
      apnsCred,
      { platform: "ios", token: "abcd", apnsEnvironment: "sandbox" },
      message,
    );
    expect(r).toEqual({ status: "sent" });
    const { headers, body } = seen.at(-1)!;
    expect(headers[":path"]).toBe("/3/device/abcd");
    expect(headers["apns-topic"]).toBe("com.example.fest");
    expect(headers["apns-push-type"]).toBe("alert");
    expect(headers["apns-collapse-id"]).toBe(message.collapseId);
    expect(JSON.parse(body)).toEqual({
      aps: {
        alert: { title: "Doors open", body: "Gates A and B" },
        sound: "default",
        "mutable-content": 1,
      },
      odeon: message.payload,
    });
    const jwt = String(headers.authorization).replace(/^bearer /, "");
    const [h, c, sig] = jwt.split(".") as [string, string, string];
    expect(b64json(h)).toEqual({ alg: "ES256", typ: "JWT", kid: "ABC123DEFG" });
    expect(b64json(c)).toMatchObject({ iss: "TEAM123456" });
    expect(
      verify(
        "sha256",
        Buffer.from(`${h}.${c}`),
        { key: ec.publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(sig, "base64url"),
      ),
    ).toBe(true);
    t.close();
  });
});

describe("FCM", () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const cred: FcmCredential = {
    platform: "android",
    projectId: "demo-project",
    clientEmail: "push@demo-project.iam.gserviceaccount.com",
    privateKey: rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };

  function fakeFetch(answer: () => Response) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/token")) {
        return Response.json({ access_token: `at-${calls.length}`, expires_in: 3600 });
      }
      return answer();
    }) as unknown as typeof fetch;
    return { fn, calls };
  }

  it("gets a token with the RS256 grant and sends a v1 message", async () => {
    const f = fakeFetch(() => Response.json({ name: "projects/demo-project/messages/1" }));
    const t = new FcmTransport({
      fetch: f.fn,
      tokenUrl: "http://google.test/token",
      baseUrl: "http://fcm.test",
    });
    const r = await t.send(
      cred,
      { platform: "android", token: "fcm-1", apnsEnvironment: null },
      message,
    );
    expect(r).toEqual({ status: "sent" });
    const grant = new URLSearchParams(String(f.calls[0]!.init.body));
    const [h, c, sig] = grant.get("assertion")!.split(".") as [string, string, string];
    expect(b64json(c)).toMatchObject({ iss: cred.clientEmail, aud: "http://google.test/token" });
    expect(
      verify("sha256", Buffer.from(`${h}.${c}`), rsa.publicKey, Buffer.from(sig, "base64url")),
    ).toBe(true);
    expect(f.calls[1]!.url).toBe("http://fcm.test/v1/projects/demo-project/messages:send");
    const sent = JSON.parse(String(f.calls[1]!.init.body)).message;
    expect(sent).toMatchObject({
      token: "fcm-1",
      notification: { title: "Doors open", body: "Gates A and B" },
      data: { odeon: JSON.stringify(message.payload) },
      android: { priority: "HIGH", collapse_key: message.collapseId },
    });
    // The token is reused.
    await t.send(cred, { platform: "android", token: "fcm-2", apnsEnvironment: null }, message);
    expect(f.calls.filter((x) => x.url.endsWith("/token"))).toHaveLength(1);
  });
});
