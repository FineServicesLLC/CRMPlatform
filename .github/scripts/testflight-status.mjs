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

// Every tester group, so a run shows which one to use and whether its public link is on.
log("\n### Tester groups\n");
for (const g of groups.data) {
  const a = g.attributes;
  const link = a.publicLinkEnabled && a.publicLink ? `${a.publicLink}${a.publicLinkLimitEnabled ? ` (limit ${a.publicLinkLimit})` : " (no limit)"}` : "off";
  log(`- ${a.name}: ${a.isInternalGroup ? "internal" : "outside"}, public link ${link}`);
}

// Optional: look up or invite one outside tester, and turn on the group's public link.
const inviteEmail = inputs.invite_email?.trim();
const checkOnly = String(inputs.check_only) === "true";
const linkLimit = Number.parseInt(inputs.public_link_limit ?? "", 10);
// Apple's errors can quote the address; keep it out of the summary.
const safe = (error) => String(error.message ?? error).replaceAll(inviteEmail || "\u0000", "<tester>").slice(0, 1500);

if (inviteEmail || linkLimit > 0) {
  const groupName = inputs.outside_group?.trim() || "Outside testers";
  const outside = groups.data.find((g) => !g.attributes.isInternalGroup && g.attributes.name === groupName);
  if (!outside) throw new Error(`No outside tester group called "${groupName}"`);
  log(`\n### Outside testing (${groupName})${checkOnly ? ", check only, nothing changed" : ""}\n`);

  const newest = builds.data.find((b) => b.attributes.processingState === "VALID");
  if (!newest) throw new Error("No processed build yet; try again in a few minutes.");
  const version = newest.attributes.version;
  const have = new Set((newest.relationships.betaGroups?.data ?? []).map((g) => g.id));
  if (!have.has(outside.id)) {
    if (checkOnly) {
      log(`- Build ${version} is not in "${groupName}" yet.`);
    } else {
      await api(`/betaGroups/${outside.id}/relationships/builds`, {
        method: "POST",
        body: JSON.stringify({ data: [{ type: "builds", id: newest.id }] }),
      });
      log(`- Build ${version}: added to "${groupName}".`);
    }
  }

  if (!checkOnly) {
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
  }

  const externalState = async () => (await api(`/builds/${newest.id}/buildBetaDetail`)).data.attributes.externalBuildState;
  const before = await externalState();
  if (!checkOnly && ["READY_FOR_BETA_SUBMISSION", "MISSING_EXPORT_COMPLIANCE"].includes(before)) {
    await api("/betaAppReviewSubmissions", {
      method: "POST",
      body: JSON.stringify({
        data: { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: newest.id } } } },
      }),
    });
    log(`- Build ${version}: sent to Apple's beta review (usually under a day). State now: ${await externalState()}.`);
  } else {
    log(`- Build ${version}: outside testing state is ${before}.`);
  }

  if (inviteEmail) {
    // Only this app's record counts: the same person can be a tester of other apps.
    const lookup = async () => {
      const found = await api(`/betaTesters?filter[email]=${encodeURIComponent(inviteEmail)}&filter[apps]=${app.id}`);
      const tester = found.data[0];
      if (!tester) return {};
      const theirs = await api(`/betaTesters/${tester.id}/betaGroups?limit=50`);
      return { tester, inGroups: theirs.data.filter((g) => groups.data.some((x) => x.id === g.id)) };
    };
    const describe = ({ tester, inGroups }) =>
      `invite state ${tester.attributes.state ?? "?"}, invite type ${tester.attributes.inviteType ?? "?"}, groups: ${inGroups.map((g) => g.attributes.name).join(", ") || "none"}`;

    let known = await lookup();
    const sent = ["INVITED", "ACCEPTED", "INSTALLED"];
    if (!known.tester) {
      log("- Tester is not on this app's tester list.");
    } else {
      log(`- Tester is already on this app's list (${describe(known)}).`);
    }

    const inOutside = known.tester && known.inGroups.some((g) => g.id === outside.id);
    if (checkOnly) {
      // Report only.
    } else if (inOutside && sent.includes(known.tester.attributes.state)) {
      log("- Already invited to this group, so no second email was sent.");
    } else {
      try {
        if (!known.tester) {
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
          log(`- Added the tester to "${groupName}".`);
        } else if (!inOutside) {
          await api(`/betaGroups/${outside.id}/relationships/betaTesters`, {
            method: "POST",
            body: JSON.stringify({ data: [{ type: "betaTesters", id: known.tester.id }] }),
          });
          log(`- Added the tester to "${groupName}".`);
        }
      } catch (error) {
        log(`- Could not add the tester: ${safe(error)}`);
        throw error;
      }
      known = await lookup();
      // Apple emails on its own when the build is approved. Ask for the email only if it has not gone out.
      if (known.tester && !sent.includes(known.tester.attributes.state)) {
        try {
          await api("/betaTesterInvitations", {
            method: "POST",
            body: JSON.stringify({
              data: {
                type: "betaTesterInvitations",
                relationships: {
                  app: { data: { type: "apps", id: app.id } },
                  betaTester: { data: { type: "betaTesters", id: known.tester.id } },
                },
              },
            }),
          });
          log("- Asked Apple to send the TestFlight invite email.");
        } catch (error) {
          log(`- Apple did not send the email yet (it goes out once the build is approved for outside testing): ${safe(error)}`);
        }
        known = await lookup();
      }
      if (known.tester) log(`- Tester now: ${describe(known)}.`);
    }
  }

  // The public link is a join address anyone holding it can use, up to the limit.
  let g = outside.attributes;
  if (!checkOnly && linkLimit > 0 && !(g.publicLinkEnabled && g.publicLinkLimitEnabled && g.publicLinkLimit === linkLimit)) {
    try {
      const changed = await api(`/betaGroups/${outside.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          data: {
            type: "betaGroups",
            id: outside.id,
            attributes: { publicLinkEnabled: true, publicLinkLimitEnabled: true, publicLinkLimit: linkLimit },
          },
        }),
      });
      g = changed.data.attributes;
      log(`- Public link turned on, limited to ${linkLimit} testers.`);
    } catch (error) {
      log(`- Could not turn on the public link: ${safe(error)}`);
    }
  }
  log(`- Public link: ${g.publicLinkEnabled && g.publicLink ? `${g.publicLink}${g.publicLinkLimitEnabled ? ` (limit ${g.publicLinkLimit})` : ""}` : "off"}`);
  log(`- Checked ${new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" })} Chicago time.`);
}
