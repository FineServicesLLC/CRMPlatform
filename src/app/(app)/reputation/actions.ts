"use server";

import { refresh } from "next/cache";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import * as profile from "@/lib/google-profile";
import { appKeys } from "@/lib/mailboxes";
import * as reputation from "@/lib/reputation";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function attempt(run: () => Promise<void>, clear: boolean): Promise<ActionFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof reputation.ReputationError) return { error: error.message };
    throw error;
  }
  refresh();
  return clear ? { saved: Date.now() } : {};
}

/** Edit forms on this page keep their boxes and say "Saved". */
async function save(run: (user: Awaited<ReturnType<typeof requireUser>>) => Promise<void>): Promise<ActionFormState> {
  const user = await requireUser();
  try {
    await run(user);
  } catch (error) {
    if (error instanceof reputation.ReputationError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: Date.now() };
}

export async function saveReviewLinkAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return save((user) => reputation.saveReviewLink(db(), user, text(form, "reviewLink")));
}

export async function removeReviewLinkAction(): Promise<void> {
  await save((user) => reputation.saveReviewLink(db(), user, ""));
}

export async function saveWordingAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return save((user) =>
    reputation.saveWording(db(), user, { smsBody: text(form, "smsBody"), emailSubject: text(form, "emailSubject"), emailBody: text(form, "emailBody") }),
  );
}

export async function saveListingAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return save((user) => reputation.saveListing(db(), user, text(form, "listing")));
}

export async function sendReviewRequestAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(() => reputation.sendRequest(db(), user, text(form, "contactId"), text(form, "channel")), true);
}

const outside: profile.Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

async function profileStep(run: (actor: { userId: string; locationId: string }) => Promise<void>): Promise<void> {
  const user = await requireUser();
  try {
    await run({ userId: user.userId, locationId: user.locationId });
  } catch (error) {
    // The page shows what is saved; a refused or slow step leaves it as it was.
    if (!(error instanceof profile.ProfileError) && !(error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message))) throw error;
  }
  refresh();
}

export async function refreshProfileAction(): Promise<void> {
  await profileStep(async (actor) => {
    const keys = appKeys("google");
    if (keys) await profile.refreshProfile(db(), actor.locationId, keys, outside);
  });
}

export async function chooseProfileAction(form: FormData): Promise<void> {
  await profileStep(async (actor) => {
    await profile.chooseProfile(db(), actor, text(form, "name"));
    const keys = appKeys("google");
    if (keys) await profile.refreshProfile(db(), actor.locationId, keys, outside);
  });
}

export async function disconnectProfileAction(): Promise<void> {
  await profileStep((actor) => profile.disconnectProfile(db(), actor));
}
