"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { DeleteAccountError, deleteAccount } from "@/lib/delete-account";
import { requireUser } from "@/lib/session";

export type DeleteAccountState = { error?: string };

export async function deleteAccountAction(_previous: DeleteAccountState, form: FormData): Promise<DeleteAccountState> {
  const user = await requireUser();
  const confirm = form.get("confirm");
  try {
    await deleteAccount(db(), user.userId, typeof confirm === "string" ? confirm : "");
  } catch (error) {
    if (error instanceof DeleteAccountError) return { error: error.message };
    throw error;
  }
  // The sessions are gone with the account; clear the now useless cookie too.
  const jar = await cookies();
  for (const { name } of jar.getAll()) if (name.includes("better-auth")) jar.delete(name);
  redirect("/sign-in?deleted=1");
}
