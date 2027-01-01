import { createPrivateKey, sign } from "node:crypto";
import { connect } from "node:http2";
import { IPHONE_APP_BUNDLE_ID, normalizePrivateKey } from "./social-sign-in";

/**
 * Sends notifications to the iPhone app through Apple's own push service
 * (APNs), which is free. Signs with an Apple key that has "Apple Push
 * Notifications service" switched on: APNS_KEY_ID and APNS_PRIVATE_KEY when
 * set, otherwise the same key used for Sign in with Apple.
 */

const HOST = "https://api.push.apple.com";
const TIMEOUT_MS = 8000;
// Apple refuses a signature older than an hour, and one renewed too often.
const SIGNATURE_MS = 40 * 60 * 1000;

type Env = Record<string, string | undefined>;
export type PushSettings = { teamId: string; keyId: string; privateKey: string; bundleId: string };
/** `id` lets Apple replace an earlier copy instead of showing it twice. */
export type PushNote = { id: string; title: string; body: string; path: string };
export type PushSender = (token: string, note: PushNote) => Promise<void>;

/** `gone` means the phone no longer takes alerts (app removed), so forget it. */
export class PushError extends Error {
  constructor(
    message: string,
    readonly gone = false,
  ) {
    super(message);
  }
}

export function pushSettings(env: Env = process.env): PushSettings | undefined {
  const value = (name: string) => env[name]?.trim() || undefined;
  const own = value("APNS_KEY_ID") && value("APNS_PRIVATE_KEY");
  const teamId = value("APPLE_TEAM_ID");
  const keyId = value(own ? "APNS_KEY_ID" : "APPLE_KEY_ID");
  const privateKey = value(own ? "APNS_PRIVATE_KEY" : "APPLE_PRIVATE_KEY");
  if (!teamId || !keyId || !privateKey) return undefined;
  return { teamId, keyId, privateKey: normalizePrivateKey(privateKey), bundleId: value("APPLE_APP_BUNDLE_ID") ?? IPHONE_APP_BUNDLE_ID };
}

export function pushSignature(settings: PushSettings, now = new Date()): string {
  const part = (input: object) => Buffer.from(JSON.stringify(input)).toString("base64url");
  const unsigned = `${part({ alg: "ES256", kid: settings.keyId })}.${part({ iss: settings.teamId, iat: Math.floor(now.getTime() / 1000) })}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key: createPrivateKey(settings.privateKey), dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${signature.toString("base64url")}`;
}

/** Apple's reason codes, in words an owner can act on. */
export function pushProblem(status: number, reason: string): PushError {
  if (status === 410 || reason === "BadDeviceToken" || reason === "Unregistered") {
    return new PushError("that iPhone no longer takes alerts. Turn them on again in the app.", true);
  }
  if (status === 403) return new PushError(`Apple did not accept the site's key (${reason || status}). Push may not be switched on for it.`);
  return new PushError(`Apple did not take the alert (${reason || status}).`);
}

let signed: { value: string; at: number; keyId: string } | undefined;

function currentSignature(settings: PushSettings): string {
  if (!signed || signed.keyId !== settings.keyId || Date.now() - signed.at > SIGNATURE_MS) {
    signed = { value: pushSignature(settings), at: Date.now(), keyId: settings.keyId };
  }
  return signed.value;
}

/** Sends one alert to one phone. Apple only speaks HTTP/2, which fetch does not. */
export const applePush: PushSender = (token, note) => {
  const settings = pushSettings();
  if (!settings) return Promise.reject(new PushError("phone alerts are not switched on for this site yet."));
  return sendToApple(HOST, settings, token, note);
};

export async function sendToApple(host: string, settings: PushSettings, token: string, note: PushNote): Promise<void> {
  const authorization = `bearer ${currentSignature(settings)}`;
  const payload = JSON.stringify({ aps: { alert: { title: note.title, body: note.body }, sound: "default" }, path: note.path });
  await new Promise<void>((resolve, reject) => {
    const session = connect(host);
    const finish = (error?: Error) => {
      clearTimeout(timer);
      session.destroy();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new PushError("Apple did not answer in time.")), TIMEOUT_MS);
    session.on("error", () => finish(new PushError("Apple could not be reached.")));
    const request = session.request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization,
      "apns-topic": settings.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      // A phone that is off gets it when it comes back, for up to a day.
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 86_400),
      "apns-collapse-id": note.id.slice(0, 64),
    });
    let status = 0;
    let reply = "";
    request.setEncoding("utf8");
    request.on("response", (headers) => (status = Number(headers[":status"])));
    request.on("data", (chunk: string) => (reply += chunk));
    request.on("error", () => finish(new PushError("Apple could not be reached.")));
    request.on("end", () => {
      if (status === 200) return finish();
      let reason = "";
      try {
        reason = String((JSON.parse(reply) as { reason?: unknown }).reason ?? "");
      } catch {
        // No reason given; the status says enough.
      }
      finish(pushProblem(status, reason));
    });
    request.end(payload);
  });
}
