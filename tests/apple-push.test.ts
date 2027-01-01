import { generateKeyPairSync, verify } from "node:crypto";
import { createServer, type Http2Server, type IncomingHttpHeaders } from "node:http2";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PushError, pushSettings, pushSignature, sendToApple, type PushSettings } from "../src/lib/apple-push";

const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
const settings: PushSettings = {
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  bundleId: "com.example.app",
};
const note = { id: "lead-1", title: "New lead: Ada King", body: "(312) 555-0100", path: "/contacts/x" };
const token = "ab".repeat(32);

// A stand-in for Apple, speaking the same HTTP/2.
let apple: Http2Server;
let host: string;
let answer = { status: 200, body: "" };
let got: { headers: IncomingHttpHeaders; body: string }[] = [];

beforeAll(async () => {
  apple = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      got.push({ headers: request.headers, body });
      response.writeHead(answer.status);
      response.end(answer.body);
    });
  });
  await new Promise<void>((resolve) => apple.listen(0, "127.0.0.1", resolve));
  host = `http://127.0.0.1:${(apple.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => apple.close(() => resolve())));

describe("settings", () => {
  const signIn = { APPLE_TEAM_ID: "T", APPLE_KEY_ID: "signin", APPLE_PRIVATE_KEY: "AAAA" };

  it("uses the Sign in with Apple key, unless a push key is given", () => {
    expect(pushSettings(signIn)?.keyId).toBe("signin");
    expect(pushSettings({ ...signIn, APNS_KEY_ID: "push", APNS_PRIVATE_KEY: "BBBB" })).toMatchObject({ keyId: "push", privateKey: expect.stringContaining("BBBB") });
    expect(pushSettings({ ...signIn, APNS_KEY_ID: "push" })).toMatchObject({ keyId: "signin", privateKey: expect.stringContaining("AAAA") });
  });

  it("is off until the key is set", () => {
    expect(pushSettings({ APPLE_TEAM_ID: "T" })).toBeUndefined();
  });
});

describe("sending to Apple", () => {
  it("signs the way Apple checks it", () => {
    const [header, claims, signature] = pushSignature(settings, new Date(1_000_000)).split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ iss: "TEAM123456", iat: 1000 });
    const good = verify("sha256", Buffer.from(`${header}.${claims}`), { key: pair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
    expect(good).toBe(true);
  });

  it("sends the alert to the phone, for this app", async () => {
    got = [];
    answer = { status: 200, body: "" };
    await sendToApple(host, settings, token, note);
    expect(got[0].headers).toMatchObject({ ":path": `/3/device/${token}`, "apns-topic": "com.example.app", "apns-push-type": "alert", "apns-collapse-id": "lead-1" });
    expect(got[0].headers.authorization).toMatch(/^bearer .+\..+\..+$/);
    expect(JSON.parse(got[0].body)).toEqual({ aps: { alert: { title: note.title, body: note.body }, sound: "default" }, path: "/contacts/x" });
  });

  it("tells a phone that is gone from a key Apple refuses", async () => {
    const failure = async (status: number, reason: string) => {
      answer = { status, body: JSON.stringify({ reason }) };
      return sendToApple(host, settings, token, note).then(() => null, (error: PushError) => error);
    };
    expect(await failure(410, "Unregistered")).toMatchObject({ gone: true });
    expect(await failure(400, "BadDeviceToken")).toMatchObject({ gone: true });
    const refused = await failure(403, "InvalidProviderToken");
    expect(refused).toMatchObject({ gone: false });
    expect(refused?.message).toContain("InvalidProviderToken");
  });

  it("says so when Apple cannot be reached", async () => {
    await expect(sendToApple("http://127.0.0.1:1", settings, token, note)).rejects.toThrow("could not be reached");
  });
});
