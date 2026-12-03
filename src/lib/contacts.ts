import { db } from "./db";
import { requireUser } from "./session";

export type ContactRow = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  dateAdded: Date;
};

export const CONTACTS_PAGE_SIZE = 50;

/**
 * One page of the signed-in person's contacts, newest first. The database
 * decides which rows they may see; this only narrows by their search.
 */
export async function listContacts(search: string, page: number): Promise<{ rows: ContactRow[]; total: number }> {
  const user = await requireUser();
  const term = search.trim();
  const offset = Math.max(0, page - 1) * CONTACTS_PAGE_SIZE;

  return db().withUser(user.userId, async (client) => {
    const result = await client.query(
      `select id, name, email::text, phone, company_name, date_added, count(*) over ()::int as total
         from contacts
        where location_id = $1
          and deleted_at is null
          and ($2 = '' or name ilike $3 or email::text ilike $3 or phone ilike $3 or company_name ilike $3)
        order by date_added desc, id
        limit $4 offset $5`,
      [user.locationId, term, `%${term.replace(/[\\%_]/g, "\\$&")}%`, CONTACTS_PAGE_SIZE, offset],
    );
    return {
      total: result.rows[0]?.total ?? 0,
      rows: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        companyName: row.company_name,
        dateAdded: row.date_added,
      })),
    };
  });
}
