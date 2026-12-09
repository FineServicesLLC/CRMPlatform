"use server";

import { createDemoAccount, SetupError } from "@/lib/accounts";
import { requireUser } from "@/lib/session";

export type DemoState = { error?: string; done?: string; email?: string };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** Creates the practice business. The password is typed by the site owner and never shown again. */
export async function createDemoAction(_previous: DemoState, form: FormData): Promise<DemoState> {
  const user = await requireUser();
  const email = text(form, "email");
  const password = text(form, "password");
  if (password !== text(form, "confirm")) return { email, error: "The two passwords do not match." };
  try {
    await createDemoAccount(user.userId, { email, password });
  } catch (error) {
    if (error instanceof SetupError) return { email, error: error.message };
    throw error;
  }
  return { done: email.trim().toLowerCase() };
}
