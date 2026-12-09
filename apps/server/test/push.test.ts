/**
 * The push transports against local stand-ins: APNs as a cleartext HTTP/2 server on
 * loopback, FCM and Google's token endpoint as a fetch function. Nothing leaves the machine.
 */
import { generateKeyPairSync, verify } from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import type { ApnsCredential, FcmCredential, PushMessage } from "@openodeon/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApnsTransport, mapApns } from "../src/push/apns.ts";
import { FcmTransport, mapFcm } from "../src/push/fcm.ts";
import { directTransport } from "../src/push/index.ts";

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

  it("signs a new token once when Apple calls it expired", async () => {
    const t = new ApnsTransport({ origin });
    let calls = 0;
    answer = () =>
      ++calls === 1 ? { status: 403, reason: "ExpiredProviderToken" } : { status: 200 };
    expect(
      await t.send(apnsCred, { platform: "ios", token: "e1", apnsEnvironment: null }, message),
    ).toEqual({
      status: "sent",
    });
    expect(calls).toBe(2);
    answer = () => ({ status: 410, reason: "Unregistered" });
    expect(
      await t.send(apnsCred, { platform: "ios", token: "e2", apnsEnvironment: null }, message),
    ).toEqual({
      status: "invalid",
      error: "Unregistered",
    });
    answer = () => ({ status: 200 });
    t.close();
  });

  it("keeps a token per key: credentials naming another's team and key id sign their own", async () => {
    const t = new ApnsTransport({ origin });
    const target = { platform: "ios" as const, token: "k1", apnsEnvironment: null };
    await t.send(apnsCred, target, message);
    const first = String(seen.at(-1)!.headers.authorization);
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const p8 = other.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await t.send({ ...apnsCred, p8 }, target, message);
    const second = String(seen.at(-1)!.headers.authorization);
    expect(second).not.toBe(first);
    const [h, c, sig] = second.replace(/^bearer /, "").split(".") as [string, string, string];
    expect(
      verify(
        "sha256",
        Buffer.from(`${h}.${c}`),
        { key: other.publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(sig, "base64url"),
      ),
    ).toBe(true);
    // The first credential still gets its own, cached token.
    await t.send(apnsCred, target, message);
    expect(String(seen.at(-1)!.headers.authorization)).toBe(first);
    t.close();
  });

  it("maps answers to what they mean for the install", () => {
    expect(mapApns(400, "BadDeviceToken").status).toBe("invalid");
    expect(mapApns(400, "DeviceTokenNotForTopic").status).toBe("invalid");
    expect(mapApns(429, "TooManyRequests").status).toBe("retry");
    expect(mapApns(503).status).toBe("retry");
    expect(mapApns(0, "stream").status).toBe("retry");
    expect(mapApns(400, "PayloadTooLarge")).toEqual({ status: "failed", error: "PayloadTooLarge" });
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

  it("asks for one token when the sends of a batch start together", async () => {
    const f = fakeFetch(() => Response.json({ name: "projects/demo-project/messages/1" }));
    const t = new FcmTransport({
      fetch: f.fn,
      tokenUrl: "http://google.test/token",
      baseUrl: "http://fcm.test",
    });
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        t.send(cred, { platform: "android", token: `fcm-${i}`, apnsEnvironment: null }, message),
      ),
    );
    expect(results.every((r) => r.status === "sent")).toBe(true);
    expect(f.calls.filter((x) => x.url.endsWith("/token"))).toHaveLength(1);
  });

  it("keeps a token per private key, not per client email", async () => {
    const f = fakeFetch(() => Response.json({ name: "projects/demo-project/messages/1" }));
    const t = new FcmTransport({
      fetch: f.fn,
      tokenUrl: "http://google.test/token",
      baseUrl: "http://fcm.test",
    });
    const target = { platform: "android" as const, token: "fcm-1", apnsEnvironment: null };
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const impostor = {
      ...cred,
      privateKey: other.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    await t.send(cred, target, message);
    await t.send(impostor, target, message);
    const grants = f.calls.filter((x) => x.url.endsWith("/token"));
    expect(grants).toHaveLength(2);
    const [h, c, sig] = new URLSearchParams(String(grants[1]!.init.body))
      .get("assertion")!
      .split(".") as [string, string, string];
    expect(
      verify("sha256", Buffer.from(`${h}.${c}`), other.publicKey, Buffer.from(sig, "base64url")),
    ).toBe(true);
    const bearer = (i: number) =>
      new Headers(f.calls.filter((x) => x.url.startsWith("http://fcm.test"))[i]!.init.headers).get(
        "authorization",
      );
    expect(bearer(0)).not.toBe(bearer(1));
  });

  it("maps answers to what they mean for the install", () => {
    const err = (status: string, errorCode?: string, message = "") => ({
      error: { status, message, ...(errorCode ? { details: [{ errorCode }] } : {}) },
    });
    expect(mapFcm(404, err("NOT_FOUND", "UNREGISTERED")).status).toBe("invalid");
    expect(mapFcm(403, err("PERMISSION_DENIED", "SENDER_ID_MISMATCH")).status).toBe("invalid");
    expect(
      mapFcm(400, err("INVALID_ARGUMENT", undefined, "The registration token is not valid")).status,
    ).toBe("invalid");
    expect(mapFcm(429, err("RESOURCE_EXHAUSTED", "QUOTA_EXCEEDED"), "30")).toEqual({
      status: "retry",
      error: "QUOTA_EXCEEDED",
      retryAfterMs: 30_000,
    });
    expect(mapFcm(503, err("UNAVAILABLE")).status).toBe("retry");
    expect(mapFcm(400, err("INVALID_ARGUMENT", undefined, "bad payload")).status).toBe("failed");
  });
});

describe("direct transport", () => {
  it("fails without the platform's credential, before any request", async () => {
    const t = directTransport({ apns: { origin: "http://127.0.0.1:1" } });
    expect(
      await t.send(null, { platform: "ios", token: "x", apnsEnvironment: null }, message),
    ).toEqual({
      status: "failed",
      error: "push_credentials_missing",
    });
    expect(
      await t.send(apnsCred, { platform: "android", token: "x", apnsEnvironment: null }, message),
    ).toEqual({ status: "failed", error: "push_credentials_missing" });
  });
});
