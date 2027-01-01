import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { platformApp } from "@/lib/facebook-connect";
import { kickLeadAlerts, kickWorkflows } from "@/lib/workflow-kick";
import {
  processLead,
  readNotices,
  retryPending,
  secretsForPages,
  signatureMatches,
  storeNotices,
  verifyToken,
  type Fetcher,
} from "@/lib/facebook-leads";

const MAX_BODY = 512 * 1024;
const graph: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Meta calls this once, when the webhook address is saved, to prove we own it. */
export async function GET(request: Request) {
  const url = process.env.DATABASE_URL;
  const params = new URL(request.url).searchParams;
  const challenge = params.get("hub.challenge") ?? "";
  if (
    url &&
    params.get("hub.mode") === "subscribe" &&
    same(params.get("hub.verify_token") ?? "", verifyToken(url)) &&
    /^[A-Za-z0-9_-]{1,200}$/.test(challenge)
  ) {
    return new Response(challenge, { headers: { "content-type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

/** New leads. Each is stored before Meta is told it arrived, so none is lost. */
export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const notices = readNotices(body);
  const database = db();
  // Only a body signed with a known app secret is believed.
  const secrets = await secretsForPages(database, [...new Set(notices.map((notice) => notice.pageId))]);
  // The site's own app signs for every business connected through it.
  const platform = platformApp();
  if (platform && !secrets.includes(platform.appSecret)) secrets.push(platform.appSecret);
  const signature = request.headers.get("x-hub-signature-256");
  if (!secrets.some((secret) => signatureMatches(secret, raw, signature))) {
    return new Response("Forbidden", { status: 403 });
  }

  const stored = await storeNotices(database, notices);
  for (const id of stored) await processLead(database, graph, id);
  // A quiet moment to pick up any lead that failed earlier.
  if (!stored.length) await retryPending(database, graph, null, 5);
  kickLeadAlerts();
  // A new lead may start a workflow; do its first steps without waiting for a visit.
  kickWorkflows();
  return new Response("OK");
}
