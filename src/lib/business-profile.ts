import { db } from "./db";

export type PublicProfile = { name: string; email: string | null; phone: string | null; website: string | null };

/**
 * The few business details shown on public pages such as the privacy policy.
 * Read from the database, so nothing about the business lives in the code.
 */
export async function publicProfile(): Promise<PublicProfile | null> {
  return db().asSystem(async (client) => {
    const result = await client.query("select name, email::text as email, phone, website from locations order by date_added, id limit 1");
    return (result.rows[0] as PublicProfile | undefined) ?? null;
  });
}
