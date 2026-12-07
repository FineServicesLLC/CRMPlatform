"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createOwner, needsSetup, SetupError } from "@/lib/accounts";
import { auth } from "@/lib/auth";
import { passwordSignIn } from "@/lib/sign-in";

export type FormState = { error?: string; email?: string; name?: string; businessName?: string };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function signInAction(_previous: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email");
  const result = await passwordSignIn(email, text(form, "password"), await headers(), await cookies());
  if (!result.ok) {
    return {
      email,
      error:
        result.reason === "throttled"
          ? "Too many attempts. Wait a minute and try again."
          : "That email and password do not match.",
    };
  }
  redirect("/dashboard");
}

export async function setupAction(_previous: FormState, form: FormData): Promise<FormState> {
  const name = text(form, "name");
  const email = text(form, "email");
  const businessName = text(form, "businessName");
  const password = text(form, "password");
  const kept = { name, email, businessName };

  if (!(await needsSetup())) redirect("/sign-in");
  if (password !== text(form, "confirm")) return { ...kept, error: "The two passwords do not match." };

  try {
    await createOwner({ name, email, businessName, password });
  } catch (error) {
    if (error instanceof SetupError) return { ...kept, error: error.message };
    throw error;
  }
  const result = await passwordSignIn(email, password, await headers(), await cookies());
  redirect(result.ok ? "/dashboard" : "/sign-in");
}

export async function signOutAction(): Promise<void> {
  await auth().api.signOut({ headers: await headers() });
  redirect("/sign-in");
}
