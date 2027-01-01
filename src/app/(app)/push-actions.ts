"use server";

import { headers } from "next/headers";
import { refresh } from "next/cache";
import { applePush } from "@/lib/apple-push";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { FacebookError } from "@/lib/facebook-leads";
import { addDevice, removeDevice, sendTestPush } from "@/lib/push-devices";
import { requireUser } from "@/lib/session";

/** Each returns what went wrong in words, or null. */
async function attempt(run: (actor: { userId: string; locationId: string }) => Promise<void>): Promise<string | null> {
  const user = await requireUser();
  try {
    await run({ userId: user.userId, locationId: user.locationId });
    return null;
  } catch (error) {
    if (error instanceof FacebookError) return error.message;
    throw error;
  }
}

const words = (value: unknown) => (typeof value === "string" ? value : "");

export async function addPhoneAction(token: string): Promise<string | null> {
  return attempt(async (actor) => {
    const session = await auth().api.getSession({ headers: await headers() });
    if (!session) throw new FacebookError("Sign in again, then turn on alerts.");
    await addDevice(db(), actor, session.session.id, words(token));
  });
}

export async function removePhoneAction(token: string): Promise<string | null> {
  const problem = await attempt((actor) => removeDevice(db(), actor, words(token)));
  refresh();
  return problem;
}

export async function testPhoneAction(): Promise<string | null> {
  const problem = await attempt((actor) => sendTestPush(db(), actor, applePush));
  refresh();
  return problem;
}
