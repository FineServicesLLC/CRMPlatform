// Fills the App Store listing for the version being prepared, from
// ios-app/store/listing.json and ios-app/store/screenshots. It never submits
// for review. The repo is public, so it prints what it did, not the values.
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, BUNDLE_ID, BUILD_NUMBER } = process.env;
const body64 = ASC_KEY_P8.replace(/\\n/g, "\n").replace(/-----(BEGIN|END)[^-]*-----/g, "").replace(/\s+/g, "");
const pem = `-----BEGIN PRIVATE KEY-----\n${body64.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" });
const claims = b64({ iss: ASC_ISSUER_ID, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" });
const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key: createPrivateKey(pem), dsaEncoding: "ieee-p1363" });
const token = `${head}.${claims}.${sig.toString("base64url")}`;

const listing = JSON.parse(readFileSync("ios-app/store/listing.json", "utf8"));
const SHOTS = "ios-app/store/screenshots";

async function api(path, init = {}) {
  const url = path.startsWith("http") ? path : `https://api.appstoreconnect.apple.com/v1${path}`;
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]}: ${res.status} ${(JSON.parse(text || "{}").errors ?? []).map((e) => `${e.code} ${e.detail ?? e.title}`).join("; ")}`);
  return text ? JSON.parse(text) : {};
}
const send = (method, path, data) => api(path, { method, body: JSON.stringify({ data }) });
async function step(name, run) {
  try {
    const note = await run();
    console.log(`OK   ${name}${note ? `: ${note}` : ""}`);
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message.slice(0, 500)}`);
    process.exitCode = 1; // stops the submit step
  }
}

const app = (await api(`/apps?filter[bundleId]=${BUNDLE_ID}`)).data[0];
const EDITABLE = "PREPARE_FOR_SUBMISSION,DEVELOPER_REJECTED,REJECTED,METADATA_REJECTED";
let version = (await api(`/apps/${app.id}/appStoreVersions?filter[appStoreState]=${EDITABLE}&limit=1`)).data[0];
if (!version) {
  // The last version is live: open the next one. It goes live by itself once approved.
  version = (await send("POST", `/appStoreVersions`, {
    type: "appStoreVersions",
    attributes: { platform: "IOS", versionString: listing.versionString, releaseType: "AFTER_APPROVAL" },
    relationships: { app: { data: { type: "apps", id: app.id } } },
  })).data;
  console.log(`OK   opened version ${listing.versionString}`);
}
if (version.attributes.versionString !== listing.versionString) throw new Error(`The version being prepared is ${version.attributes.versionString}, not ${listing.versionString}`);
const appInfo = (await api(`/apps/${app.id}/appInfos`)).data.find((i) => (i.attributes.appStoreState ?? i.attributes.state) !== "READY_FOR_SALE") ?? (await api(`/apps/${app.id}/appInfos`)).data[0];

await step("copyright", () =>
  send("PATCH", `/appStoreVersions/${version.id}`, { type: "appStoreVersions", id: version.id, attributes: { copyright: listing.copyright } }),
);

await step("content rights", () =>
  send("PATCH", `/apps/${app.id}`, { type: "apps", id: app.id, attributes: { contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT" } }),
);

await step("version text", async () => {
  const loc = (await api(`/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data.find((l) => l.attributes.locale === "en-US");
  const attributes = { description: listing.description, keywords: listing.keywords, supportUrl: listing.supportUrl, promotionalText: listing.promotionalText, whatsNew: listing.whatsNew };
  await send("PATCH", `/appStoreVersionLocalizations/${loc.id}`, { type: "appStoreVersionLocalizations", id: loc.id, attributes });
});

await step("subtitle and privacy policy URL", async () => {
  const loc = (await api(`/appInfos/${appInfo.id}/appInfoLocalizations`)).data.find((l) => l.attributes.locale === "en-US");
  await send("PATCH", `/appInfoLocalizations/${loc.id}`, { type: "appInfoLocalizations", id: loc.id, attributes: { subtitle: listing.subtitle, privacyPolicyUrl: listing.privacyPolicyUrl } });
});

await step("categories", () =>
  send("PATCH", `/appInfos/${appInfo.id}`, {
    type: "appInfos",
    id: appInfo.id,
    relationships: {
      primaryCategory: { data: { type: "appCategories", id: listing.primaryCategory } },
      secondaryCategory: { data: { type: "appCategories", id: listing.secondaryCategory } },
    },
  }),
);

await step("age rating (nothing objectionable)", async () => {
  const decl = (await api(`/appInfos/${appInfo.id}/ageRatingDeclaration`)).data;
  const skip = new Set(["kidsAgeBand", "ageRatingOverride", "ageRatingOverrideV2", "koreaAgeRatingOverride", "developerAgeRatingInfoUrl", "gracRatingClassificationNumber"]);
  const all = Object.fromEntries(Object.entries(decl.attributes).filter(([k, v]) => v === null && !skip.has(k)).map(([k]) => [k, false]));
  // Apple says which questions want yes/no and which want how-often; adjust and retry.
  let last = "";
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(`https://api.appstoreconnect.apple.com/v1/ageRatingDeclarations/${decl.id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ data: { type: "ageRatingDeclarations", id: decl.id, attributes: all } }),
    });
    if (res.ok) return `answered ${Object.keys(all).length} questions`;
    const errors = (await res.json()).errors ?? [];
    last = errors.map((e) => e.detail).join(" | ");
    let changed = false;
    for (const e of errors) {
      const key = (e.detail ?? "").match(/'([A-Za-z]+)'/g)?.map((m) => m.slice(1, -1)).find((k) => k in all) ?? e.source?.pointer?.split("/").pop();
      if (!key) continue;
      if (/Expected a STRING/i.test(e.detail)) { all[key] = "NONE"; changed = true; }
      else if (/Expected a BOOLEAN/i.test(e.detail)) { all[key] = false; changed = true; }
      else if (/cannot be set/i.test(e.detail)) { delete all[key]; changed = true; }
      else if (/must provide/i.test(e.detail)) { all[key] = "NONE"; changed = true; }
      else if (/not (a )?valid|is not/i.test(e.detail)) { if (all[key] === false) all[key] = "NONE"; else delete all[key]; changed = true; }
    }
    if (!changed) break;
  }
  throw new Error(last.slice(0, 1500));
});

if (process.env.ONLY_AGE !== "1") await step("price: free", async () => {
  const points = await api(`/apps/${app.id}/appPricePoints?filter[territory]=USA&limit=200`);
  const free = points.data.find((p) => Number(p.attributes.customerPrice) === 0);
  await api(`/appPriceSchedules`, {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "appPriceSchedules",
        relationships: {
          app: { data: { type: "apps", id: app.id } },
          baseTerritory: { data: { type: "territories", id: "USA" } },
          manualPrices: { data: [{ type: "appPrices", id: "${price1}" }] },
        },
      },
      included: [
        { type: "appPrices", id: "${price1}", attributes: { startDate: null }, relationships: { appPricePoint: { data: { type: "appPricePoints", id: free.id } } } },
      ],
    }),
  });
});

if (process.env.ONLY_AGE !== "1") await step("available in every country", async () => {
  const territories = [];
  let next = `/territories?limit=200`;
  while (next) {
    const page = await api(next);
    territories.push(...page.data.map((t) => t.id));
    next = page.links?.next;
  }
  await api(`https://api.appstoreconnect.apple.com/v2/appAvailabilities`, {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "appAvailabilities",
        attributes: { availableInNewTerritories: true },
        relationships: {
          app: { data: { type: "apps", id: app.id } },
          territoryAvailabilities: { data: territories.map((t) => ({ type: "territoryAvailabilities", id: `\${${t}}` })) },
        },
      },
      included: territories.map((t) => ({
        type: "territoryAvailabilities",
        id: `\${${t}}`,
        attributes: { available: true },
        relationships: { territory: { data: { type: "territories", id: t } } },
      })),
    }),
  });
  return `${territories.length} countries`;
});

await step(`attach build ${BUILD_NUMBER}`, async () => {
  // Apple takes a few minutes to process a fresh upload. Our token lasts 20.
  let build;
  for (let tries = 0; !build && tries < 45; tries++) {
    if (tries) await new Promise((r) => setTimeout(r, 20_000));
    build = (await api(`/builds?filter[app]=${app.id}&filter[version]=${BUILD_NUMBER}&filter[processingState]=VALID`)).data[0];
  }
  if (!build) throw new Error("build not found or not processed");
  if (build.attributes.usesNonExemptEncryption === null) {
    await send("PATCH", `/builds/${build.id}`, { type: "builds", id: build.id, attributes: { usesNonExemptEncryption: false } });
  }
  await api(`/appStoreVersions/${version.id}/relationships/build`, { method: "PATCH", body: JSON.stringify({ data: { type: "builds", id: build.id } }) });
});

await step("review details", async () => {
  const users = (await api(`/users?limit=50`)).data;
  const holder = users.find((u) => u.attributes.roles?.includes("ACCOUNT_HOLDER")) ?? users[0];
  const attributes = {
    contactFirstName: holder.attributes.firstName,
    contactLastName: holder.attributes.lastName,
    contactEmail: listing.contactEmail,
    contactPhone: listing.contactPhone,
    demoAccountRequired: false,
    notes: listing.reviewNotes,
  };
  const existing = (await api(`/appStoreVersions/${version.id}/appStoreReviewDetail`).catch(() => ({}))).data;
  if (existing) await send("PATCH", `/appStoreReviewDetails/${existing.id}`, { type: "appStoreReviewDetails", id: existing.id, attributes });
  else await send("POST", `/appStoreReviewDetails`, { type: "appStoreReviewDetails", attributes, relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: version.id } } } });
});

if (process.env.SCREENSHOTS === "1") await step("screenshots (6.9 inch iPhone)", async () => {
  const loc = (await api(`/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data.find((l) => l.attributes.locale === "en-US");
  const sets = (await api(`/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?include=appScreenshots`)).data;
  let set = sets.find((s) => s.attributes.screenshotDisplayType === "APP_IPHONE_67");
  if (set) {
    for (const s of set.relationships.appScreenshots?.data ?? []) await api(`/appScreenshots/${s.id}`, { method: "DELETE" });
  } else {
    set = (await send("POST", `/appScreenshotSets`, { type: "appScreenshotSets", attributes: { screenshotDisplayType: "APP_IPHONE_67" }, relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: loc.id } } } })).data;
  }
  const files = readdirSync(SHOTS).filter((f) => f.endsWith(".png")).sort();
  for (const fileName of files) {
    const bytes = readFileSync(`${SHOTS}/${fileName}`);
    const shot = (await send("POST", `/appScreenshots`, { type: "appScreenshots", attributes: { fileName, fileSize: bytes.length }, relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: set.id } } } })).data;
    for (const op of shot.attributes.uploadOperations) {
      const headers = Object.fromEntries(op.requestHeaders.map((h) => [h.name, h.value]));
      const res = await fetch(op.url, { method: op.method, headers, body: bytes.subarray(op.offset, op.offset + op.length) });
      if (!res.ok) throw new Error(`upload ${fileName}: ${res.status}`);
    }
    await send("PATCH", `/appScreenshots/${shot.id}`, { type: "appScreenshots", id: shot.id, attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(bytes).digest("hex") } });
  }
  return `${files.length} uploaded`;
});
