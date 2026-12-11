"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { passwordSignIn } from "@/lib/sign-in";
import { acceptInvite, TeamError } from "@/lib/team";

export type JoinState = { error?: string };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** Sets the new team member's password from their invite link, then signs them in. */
export async function joinAction(_previous: JoinState, form: FormData): Promise<JoinState> {
  const password = text(form, "password");
  if (password !== text(form, "confirm")) return { error: "The two passwords do not match." };
  let email: string;
  try {
    email = await acceptInvite(db(), text(form, "token"), password);
  } catch (error) {
    if (error instanceof TeamError) return { error: error.message };
    throw error;
  }
  const result = await passwordSignIn(email, password, await headers(), await cookies());
  redirect(result.ok ? "/dashboard" : "/sign-in");
}
