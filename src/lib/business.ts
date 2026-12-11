import type { Actor } from "./contacts";
import type { Db } from "./db";

/** The business's own details: its name and how customers reach it. Admins change them. */

export class BusinessError extends Error {}

export type Business = { name: string; email: string; phone: string; website: string; timezone: string };

export const TIME_ZONES: string[] = Intl.supportedValuesOf("timeZone");

export async function getBusiness(db: Db, actor: Actor): Promise<Business | null> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      "select name, coalesce(email::text, '') as email, coalesce(phone, '') as phone, coalesce(website, '') as website, timezone from locations where id = $1",
      [actor.locationId],
    );
    return (result.rows[0] as Business | undefined) ?? null;
  });
}

export async function updateBusiness(db: Db, actor: Actor, input: Business): Promise<void> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();
  const website = input.website.trim();
  const timezone = input.timezone.trim();
  if (!name) throw new BusinessError("Enter your business name.");
  if (name.length > 120) throw new BusinessError("Keep the business name under 120 characters.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BusinessError("Enter a valid email, or leave it empty.");
  if (!TIME_ZONES.includes(timezone)) throw new BusinessError("Pick a time zone from the list.");

  await db.withUser(actor.userId, async (client) => {
    const admin = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
    if (!admin.rows[0].ok) throw new BusinessError("Only an admin can change the business details.");
    await client.query(
      "update locations set name = $1, email = nullif($2, ''), phone = nullif($3, ''), website = nullif($4, ''), timezone = $5 where id = $6",
      [name, email, phone, website, timezone, actor.locationId],
    );
  });
}
