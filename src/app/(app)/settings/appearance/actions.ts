"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

/** Saves the signed-in person's own Light / Dark choice. */
export async function setThemeAction(theme: "light" | "dark"): Promise<void> {
  const user = await requireUser();
  const value = theme === "dark" ? "dark" : "light";
  await db().withUser(user.userId, (client) =>
    client.query("update users set theme = $2 where id = $1", [user.userId, value]),
  );
  refresh();
}
