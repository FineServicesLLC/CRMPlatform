// Reports the newest TestFlight builds and unblocks the two usual hold-ups.
// Run by .github/workflows/testflight-status.yml; prints Markdown for the run summary.
import { createPrivateKey, sign } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";

// The report goes to the run summary; plain output stays in the log.
const log = (...parts) =>
  process.env.GITHUB_STEP_SUMMARY ? appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${parts.join(" ")}\n`) : console.log(...parts);

// Invite details come from the run's inputs, read from the event file so the
// tester's email never appears in the (public) log or summary.
const inputs = process.env.GITHUB_EVENT_PATH ? (JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).inputs ?? {}) : {};
for (const v of [inputs.invite_email, inputs.invite_first_name, inputs.invite_last_name]) {
  if (v?.trim()) console.log(`::add-mask::${v.trim()}`);
}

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

log(`## TestFlight builds for ${app.attributes.name}\n`);
log("| Build | Uploaded | Processing | Export compliance | Internal testing | Groups |");
log("|---|---|---|---|---|---|");
for (const b of builds.data) {
  const a = b.attributes;
  const detail = builds.included?.find((i) => i.type === "buildBetaDetails" && i.id === b.relationships.buildBetaDetail.data?.id);
  const inGroups = (b.relationships.betaGroups?.data ?? []).map((g) => groups.data.find((x) => x.id === g.id)?.attributes.name ?? g.id);
  log(
    `| ${a.version} | ${a.uploadedDate} | ${a.processingState} | ${a.usesNonExemptEncryption === null ? "**not answered**" : a.usesNonExemptEncryption ? "uses encryption" : "answered: none"} | ${detail?.attributes.internalBuildState ?? "?"} | ${inGroups.join(", ") || "none"} |`,
  );
}

log("\n### Fixes made\n");
let fixes = 0;
for (const b of builds.data) {
  const a = b.attributes;
  if (a.processingState !== "VALID") continue;
  if (a.usesNonExemptEncryption === null) {
    await api(`/builds/${b.id}`, {
      method: "PATCH",
      body: JSON.stringify({ data: { type: "builds", id: b.id, attributes: { usesNonExemptEncryption: false } } }),
    });
    log(`- Build ${a.version}: answered export compliance (no non-exempt encryption).`);
    fixes++;
  }
  const have = new Set((b.relationships.betaGroups?.data ?? []).map((g) => g.id));
  for (const g of internal) {
    if (have.has(g.id)) continue;
    await api(`/betaGroups/${g.id}/relationships/builds`, {
      method: "POST",
      body: JSON.stringify({ data: [{ type: "builds", id: b.id }] }),
    });
    log(`- Build ${a.version}: added to tester group "${g.attributes.name}".`);
    fixes++;
  }
}
if (!fixes) log("- Nothing needed fixing.");
log(`\nInternal groups: ${internal.map((g) => g.attributes.name).join(", ") || "none"}`);

// Optional: invite one outside tester to the newest processed build.
const inviteEmail = inputs.invite_email?.trim();
if (inviteEmail) {
  const groupName = inputs.outside_group?.trim() || "Outside testers";
  const outside = groups.data.find((g) => !g.attributes.isInternalGroup && g.attributes.name === groupName);
  if (!outside) throw new Error(`No outside tester group called "${groupName}"`);
  log(`\n### Outside tester invite (${groupName})\n`);

  const newest = builds.data.find((b) => b.attributes.processingState === "VALID");
  if (!newest) throw new Error("No processed build yet; try again in a few minutes.");
  const version = newest.attributes.version;
  const have = new Set((newest.relationships.betaGroups?.data ?? []).map((g) => g.id));
  if (!have.has(outside.id)) {
    await api(`/betaGroups/${outside.id}/relationships/builds`, {
      method: "POST",
      body: JSON.stringify({ data: [{ type: "builds", id: newest.id }] }),
    });
    log(`- Build ${version}: added to "${groupName}".`);
  }

  const notes = await api(`/builds/${newest.id}/betaBuildLocalizations`);
  if (!notes.data.some((l) => l.attributes.whatsNew)) {
    const text = "Try signing in with Google or Apple, then add a contact, a job and a calendar event.";
    const existing = notes.data[0];
    await api(existing ? `/betaBuildLocalizations/${existing.id}` : "/betaBuildLocalizations", {
      method: existing ? "PATCH" : "POST",
      body: JSON.stringify(
        existing
          ? { data: { type: "betaBuildLocalizations", id: existing.id, attributes: { whatsNew: text } } }
          : {
              data: {
                type: "betaBuildLocalizations",
                attributes: { locale: "en-US", whatsNew: text },
                relationships: { build: { data: { type: "builds", id: newest.id } } },
              },
            },
      ),
    });
    log(`- Build ${version}: added "What to Test" notes.`);
  }

  const detail = await api(`/builds/${newest.id}/buildBetaDetail`);
  const externalState = detail.data.attributes.externalBuildState;
  if (["READY_FOR_BETA_SUBMISSION", "MISSING_EXPORT_COMPLIANCE"].includes(externalState)) {
    await api("/betaAppReviewSubmissions", {
      method: "POST",
      body: JSON.stringify({
        data: { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: newest.id } } } },
      }),
    });
    log(`- Build ${version}: sent to Apple's beta review (usually under a day).`);
  } else {
    log(`- Build ${version}: outside testing state is ${externalState}.`);
  }

  const found = await api(`/betaTesters?filter[email]=${encodeURIComponent(inviteEmail)}`);
  const tester = found.data[0];
  if (tester) {
    const theirs = await api(`/betaTesters/${tester.id}/betaGroups`);
    log(`- Tester already known to Apple (invite state: ${tester.attributes.state ?? "?"}, groups: ${theirs.data.map((g) => g.attributes.name).join(", ") || "none"}).`);
    if (!theirs.data.some((g) => g.id === outside.id)) {
      try {
        await api(`/betaGroups/${outside.id}/relationships/betaTesters`, {
          method: "POST",
          body: JSON.stringify({ data: [{ type: "betaTesters", id: tester.id }] }),
        });
      } catch (error) {
        log(`- Could not add them to the group: ${String(error.message).replaceAll(inviteEmail, "<tester>").slice(0, 1500)}`);
        throw error;
      }
    }
    // Send the TestFlight email again, so they have the link in hand.
    await api("/betaTesterInvitations", {
      method: "POST",
      body: JSON.stringify({
        data: {
          type: "betaTesterInvitations",
          relationships: {
            app: { data: { type: "apps", id: app.id } },
            betaTester: { data: { type: "betaTesters", id: tester.id } },
          },
        },
      }),
    });
    log("- Apple re-sent the TestFlight invite email.");
  } else {
    await api("/betaTesters", {
      method: "POST",
      body: JSON.stringify({
        data: {
          type: "betaTesters",
          attributes: {
            email: inviteEmail,
            firstName: inputs.invite_first_name?.trim() || undefined,
            lastName: inputs.invite_last_name?.trim() || undefined,
          },
          relationships: { betaGroups: { data: [{ type: "betaGroups", id: outside.id }] } },
        },
      }),
    });
  }
  log(`- Invited the tester to "${groupName}". Apple emails the invite once the build is approved for outside testing.`);
  const g = outside.attributes;
  log(`- Public link: ${g.publicLinkEnabled && g.publicLink ? g.publicLink : "off"}`);
}
