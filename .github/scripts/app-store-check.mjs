// Read-only: lists what App Store Connect still needs before the app can be
// submitted for review. The repo is public, so it prints only states and
// filled/missing flags, never the text, contacts or sign-in details themselves.
import { createPrivateKey, sign } from "node:crypto";
import { writeFileSync } from "node:fs";

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, BUNDLE_ID } = process.env;
const body64 = ASC_KEY_P8.replace(/\\n/g, "\n").replace(/-----(BEGIN|END)[^-]*-----/g, "").replace(/\s+/g, "");
const pem = `-----BEGIN PRIVATE KEY-----\n${body64.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" });
const body = b64({ iss: ASC_ISSUER_ID, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" });
const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: createPrivateKey(pem), dsaEncoding: "ieee-p1363" });
const token = `${head}.${body}.${sig.toString("base64url")}`;

async function api(path) {
  const url = path.startsWith("http") ? path : `https://api.appstoreconnect.apple.com/v1${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  if (!res.ok) return { error: `${res.status} ${text.slice(0, 200)}` };
  return text ? JSON.parse(text) : {};
}
const filled = (o, keys) => Object.fromEntries(keys.map((k) => [k, o?.[k] == null || o?.[k] === "" ? "MISSING" : `filled (${String(o[k]).length} chars)`]));
const out = (label, v) => console.log(`ASC ${label}: ${JSON.stringify(v)}`);

const app = (await api(`/apps?filter[bundleId]=${BUNDLE_ID}`)).data?.[0];
out("app", { id: app.id, name: app.attributes.name, primaryLocale: app.attributes.primaryLocale });
const versions = await api(`/apps/${app.id}/appStoreVersions?limit=10`);
for (const v of versions.data ?? []) {
  const a = v.attributes;
  out(`version ${a.versionString}`, { id: v.id, state: a.appStoreState ?? a.appVersionState, platform: a.platform, copyright: a.copyright ? "filled" : "MISSING", releaseType: a.releaseType });
  const b = (await api(`/appStoreVersions/${v.id}/build`)).data;
  out(`version ${a.versionString} build`, b ? { version: b.attributes.version, state: b.attributes.processingState } : "NONE");
  const locs = await api(`/appStoreVersions/${v.id}/appStoreVersionLocalizations`);
  for (const l of locs.data ?? []) {
    out(`version text ${l.attributes.locale}`, filled(l.attributes, ["description", "keywords", "supportUrl", "marketingUrl", "promotionalText", "whatsNew"]));
    const sets = await api(`/appStoreVersionLocalizations/${l.id}/appScreenshotSets?include=appScreenshots`);
    out(`screenshots ${l.attributes.locale}`, (sets.data ?? []).map((s) => `${s.attributes.screenshotDisplayType}: ${s.relationships?.appScreenshots?.data?.length ?? 0}`));
  }
  const rd = await api(`/appStoreVersions/${v.id}/appStoreReviewDetail`);
  out("review details", rd.data ? filled(rd.data.attributes, ["contactFirstName", "contactLastName", "contactPhone", "contactEmail", "demoAccountName", "notes"]) : "NOT CREATED");
  if (rd.data) out("review demo account required", rd.data.attributes.demoAccountRequired);
}
const infos = await api(`/apps/${app.id}/appInfos`);
for (const i of infos.data ?? []) {
  out("app info", { id: i.id, state: i.attributes.appStoreState ?? i.attributes.state, ageRating: i.attributes.appStoreAgeRating });
  for (const l of (await api(`/appInfos/${i.id}/appInfoLocalizations`)).data ?? [])
    out(`app info text ${l.attributes.locale}`, { name: l.attributes.name, ...filled(l.attributes, ["subtitle", "privacyPolicyUrl"]) });
  const cat = (await api(`/appInfos/${i.id}/primaryCategory`)).data;
  out("primary category", cat?.id ?? "MISSING");
  const age = (await api(`/appInfos/${i.id}/ageRatingDeclaration`)).data;
  out("age rating answers", age ? Object.values(age.attributes).filter((x) => x == null).length + " unanswered" : "MISSING");
}
const price = await api(`/apps/${app.id}/appPriceSchedule?include=manualPrices`);
out("price schedule", price.error ? price.error : `${price.included?.length ?? 0} manual prices`);
const avail = await api(`https://api.appstoreconnect.apple.com/v2/appAvailabilities/${app.id}`);
out("availability", avail.error ? avail.error : { availableInNewTerritories: avail.data?.attributes?.availableInNewTerritories });
const builds = await api(`/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=3`);
out("newest builds", (builds.data ?? []).map((b) => `${b.attributes.version} ${b.attributes.processingState} expired=${b.attributes.expired}`));
const subs = await api(`/reviewSubmissions?filter[app]=${app.id}&limit=5`);
out("review submissions", subs.error ?? (subs.data ?? []).map((s) => `${s.attributes.state} ${s.attributes.submittedDate ?? ""}`));
// The icon Apple read out of the newest build, saved so it can be looked at.
const icon = builds.data?.[0]?.attributes.iconAssetToken;
if (icon) {
  const res = await fetch(icon.templateUrl.replace("{w}", "512").replace("{h}", "512").replace("{f}", "png"));
  if (res.ok) writeFileSync("build-icon.png", Buffer.from(await res.arrayBuffer()));
  out("newest build icon", `${builds.data[0].attributes.version} ${res.status}`);
}
