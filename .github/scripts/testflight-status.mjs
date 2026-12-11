// Reports the newest TestFlight builds and unblocks the two usual hold-ups.
// Run by .github/workflows/testflight-status.yml; prints Markdown for the run summary.
import { createPrivateKey, sign } from "node:crypto";

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, BUNDLE_ID } = process.env;
// Rebuild the PEM from its base64 body, whatever shape the secret was pasted in
// (one line, escaped \n, extra spaces), the same way src/lib/social-sign-in.ts does.
const body64 = ASC_KEY_P8.replace(/\\n/g, "\n").replace(/-----(BEGIN|END)[^-]*-----/g, "").replace(/\s+/g, "");
const pem = `-----BEGIN PRIVATE KEY-----\n${body64.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" });
const body = b64({ iss: ASC_ISSUER_ID, iat: now, exp: now + 600, aud: "appstoreconnect-v1" });
const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: createPrivateKey(pem), dsaEncoding: "ieee-p1363" });
const token = `${head}.${body}.${sig.toString("base64url")}`;

async function api(path, init = {}) {
  const res = await fetch(`https://api.appstoreconnect.apple.com/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

const apps = await api(`/apps?filter[bundleId]=${BUNDLE_ID}`);
const app = apps.data[0];
if (!app) throw new Error(`No app with bundle id ${BUNDLE_ID}`);
const builds = await api(`/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=5&include=buildBetaDetail,betaGroups`);
const groups = await api(`/apps/${app.id}/betaGroups?limit=50`);
const internal = groups.data.filter((g) => g.attributes.isInternalGroup);

console.log(`## TestFlight builds for ${app.attributes.name}\n`);
console.log("| Build | Uploaded | Processing | Export compliance | Internal testing | Groups |");
console.log("|---|---|---|---|---|---|");
for (const b of builds.data) {
  const a = b.attributes;
  const detail = builds.included?.find((i) => i.type === "buildBetaDetails" && i.id === b.relationships.buildBetaDetail.data?.id);
  const inGroups = (b.relationships.betaGroups?.data ?? []).map((g) => groups.data.find((x) => x.id === g.id)?.attributes.name ?? g.id);
  console.log(
    `| ${a.version} | ${a.uploadedDate} | ${a.processingState} | ${a.usesNonExemptEncryption === null ? "**not answered**" : a.usesNonExemptEncryption ? "uses encryption" : "answered: none"} | ${detail?.attributes.internalBuildState ?? "?"} | ${inGroups.join(", ") || "none"} |`,
  );
}

console.log("\n### Fixes made\n");
let fixes = 0;
for (const b of builds.data) {
  const a = b.attributes;
  if (a.processingState !== "VALID") continue;
  if (a.usesNonExemptEncryption === null) {
    await api(`/builds/${b.id}`, {
      method: "PATCH",
      body: JSON.stringify({ data: { type: "builds", id: b.id, attributes: { usesNonExemptEncryption: false } } }),
    });
    console.log(`- Build ${a.version}: answered export compliance (no non-exempt encryption).`);
    fixes++;
  }
  const have = new Set((b.relationships.betaGroups?.data ?? []).map((g) => g.id));
  for (const g of internal) {
    if (have.has(g.id)) continue;
    await api(`/betaGroups/${g.id}/relationships/builds`, {
      method: "POST",
      body: JSON.stringify({ data: [{ type: "builds", id: b.id }] }),
    });
    console.log(`- Build ${a.version}: added to tester group "${g.attributes.name}".`);
    fixes++;
  }
}
if (!fixes) console.log("- Nothing needed fixing.");
console.log(`\nInternal groups: ${internal.map((g) => g.attributes.name).join(", ") || "none"}`);
