import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { signingSecret } from "./auth";
import { isId } from "./contacts";

/**
 * The personal link to a business's instant quote page. It carries the
 * contact, signed, so a lead from an ad never types their details twice.
 * Kept apart from quotes.ts so workflows can fill {{quote_link}} without
 * importing the workflow code back.
 */

/** Signs a contact into a quote link, so a lead from an ad never types their details twice. */
export function contactToken(contactId: string, secret: string): string {
  const mac = createHmac("sha256", secret).update(`quote:${contactId}`).digest("hex").slice(0, 20);
  return `${contactId}.${mac}`;
}

/** The contact a token names, or null if it was not made here. */
export function readToken(token: string | undefined, secret: string): string | null {
  const [id, mac] = String(token ?? "").split(".");
  if (!id || !mac || !isId(id)) return null;
  const expected = contactToken(id, secret).split(".")[1];
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? id : null;
}

export const quoteSecret = () => signingSecret(process.env.DATABASE_URL ?? "");
const siteBase = () => (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");

/**
 * The link a text or email sends a contact, with them already filled in.
 * Empty when the business has no quote page switched on.
 */
export async function quoteLinkFor(
  client: PoolClient,
  locationId: string,
  contactId: string,
  options: { secret?: string; siteBase?: string } = {},
): Promise<string> {
  const found = await client.query("select slug from quote_pages where location_id = $1 and is_active", [locationId]);
  if (!found.rowCount) return "";
  const token = contactToken(contactId, options.secret ?? quoteSecret());
  return `${options.siteBase ?? siteBase()}/q/${found.rows[0].slug}?c=${token}`;
}
