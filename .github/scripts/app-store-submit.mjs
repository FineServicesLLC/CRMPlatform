// Sends the prepared App Store version for review. Run only when SUBMIT=1.
import { createPrivateKey, sign } from "node:crypto";

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, BUNDLE_ID } = process.env;
const body64 = ASC_KEY_P8.replace(/\\n/g, "\n").replace(/-----(BEGIN|END)[^-]*-----/g, "").replace(/\s+/g, "");
const pem = `-----BEGIN PRIVATE KEY-----\n${body64.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" });
const claims = b64({ iss: ASC_ISSUER_ID, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" });
const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key: createPrivateKey(pem), dsaEncoding: "ieee-p1363" });
const token = `${head}.${claims}.${sig.toString("base64url")}`;
async function api(path, init = {}) {
  const res = await fetch(path.startsWith("http") ? path : `https://api.appstoreconnect.apple.com/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]}: ${res.status} ${(JSON.parse(text || "{}").errors ?? []).map((e) => `${e.code} ${e.detail ?? e.title}`).join("; ")}`);
  return text ? JSON.parse(text) : {};
}
const app = (await api(`/apps?filter[bundleId]=${BUNDLE_ID}`)).data[0];
const version = (await api(`/apps/${app.id}/appStoreVersions?filter[appStoreState]=PREPARE_FOR_SUBMISSION&limit=1`)).data[0];
if (!version) throw new Error("No version waiting to be submitted");
// China mainland needs a security assessment and AI-content filing before any
// review, so the app is offered everywhere except there (Mark's call, 2026-12-18).
{
  let next = `https://api.appstoreconnect.apple.com/v2/appAvailabilities/${app.id}/territoryAvailabilities?include=territory&limit=200`;
  while (next) {
    const page = await api(next);
    const chn = page.data.find((t) => t.relationships?.territory?.data?.id === "CHN");
    if (chn && chn.attributes.available) {
      await api(`/territoryAvailabilities/${chn.id}`, { method: "PATCH", body: JSON.stringify({ data: { type: "territoryAvailabilities", id: chn.id, attributes: { available: false } } }) });
      console.log("SUBMIT China mainland turned off");
    }
    next = page.links?.next;
  }
}
let sub = (await api(`/reviewSubmissions?filter[app]=${app.id}&filter[state]=READY_FOR_REVIEW&limit=1`)).data[0];
sub ??= (await api(`/reviewSubmissions`, { method: "POST", body: JSON.stringify({ data: { type: "reviewSubmissions", attributes: { platform: "IOS" }, relationships: { app: { data: { type: "apps", id: app.id } } } } }) })).data;
try {
  await api(`/reviewSubmissionItems`, { method: "POST", body: JSON.stringify({ data: { type: "reviewSubmissionItems", relationships: { reviewSubmission: { data: { type: "reviewSubmissions", id: sub.id } }, appStoreVersion: { data: { type: "appStoreVersions", id: version.id } } } } }) });
} catch (e) {
  console.log(`SUBMIT note: ${e.message.slice(0, 800)}`);
}
const done = (await api(`/reviewSubmissions/${sub.id}`, { method: "PATCH", body: JSON.stringify({ data: { type: "reviewSubmissions", id: sub.id, attributes: { submitted: true } } }) })).data;
console.log(`SUBMIT result: ${done.attributes.state} at ${done.attributes.submittedDate}`);
