import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";
import { db } from "./db";

export type CurrentUser = {
  userId: string;
  name: string;
  email: string;
  locationId: string;
  locationName: string;
  timezone: string;
  role: "admin" | "user";
  theme: "light" | "dark";
};

/** The signed-in person and the business they work in, or null. */
export const currentUser = cache(async (): Promise<CurrentUser | null> => {
  // Read the request first: nothing below may run while pages are prebuilt.
  const requestHeaders = await headers();
  // No sign-in cookie means nobody is signed in. Answering here, without
  // asking the database, keeps the sign-in screen quick and lets the
  // keep-warm timer run without waking the database.
  if (!getSessionCookie(requestHeaders)) return null;
  const session = await auth().api.getSession({ headers: requestHeaders });
  if (!session) return null;

  // Looked up as that person, so they can only ever resolve a business they
  // actually belong to.
  const membership = await db().withUser(session.user.id, async (client) => {
    const result = await client.query(
      `select lu.location_id, lu.role, l.name, l.timezone, u.theme
         from location_users lu join locations l on l.id = lu.location_id
         join users u on u.id = lu.user_id
        where lu.user_id = $1
        order by lu.date_added
        limit 1`,
      [session.user.id],
    );
    return result.rows[0] as { location_id: string; role: "admin" | "user"; name: string; timezone: string | null; theme: "light" | "dark" } | undefined;
  });
  if (!membership) return null;

  return {
    userId: session.user.id,
    name: session.user.name,
    email: session.user.email,
    locationId: membership.location_id,
    locationName: membership.name,
    timezone: membership.timezone ?? "America/Chicago",
    role: membership.role,
    theme: membership.theme,
  };
});

/** For pages and actions that need a signed-in person. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  return user;
}
