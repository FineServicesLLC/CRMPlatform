"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import * as campaigns from "@/lib/campaigns";
import { db } from "@/lib/db";
import { zonedToUtc } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { kickCampaigns } from "@/lib/workflow-kick";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function attempt(run: () => Promise<void>): Promise<ActionFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof campaigns.CampaignError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

export async function createCampaignAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  let id: string;
  try {
    id = await campaigns.createCampaign(db(), user, { name: text(form, "name"), channel: text(form, "channel") });
  } catch (error) {
    if (error instanceof campaigns.CampaignError) return { error: error.message };
    throw error;
  }
  redirect(`/marketing/${id}`);
}

export async function updateCampaignAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(() =>
    campaigns.updateCampaign(db(), user, text(form, "id"), {
      name: text(form, "name"),
      subject: text(form, "subject"),
      body: text(form, "body"),
      audienceKind: text(form, "audienceKind"),
      tag: text(form, "tag"),
    }),
  );
}

/** Sends now, or at the time typed in. The first batch leaves as soon as this returns. */
export async function sendCampaignAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  const typed = text(form, "when").trim();
  const when = typed ? zonedToUtc(typed, user.timezone) : null;
  if (typed && !when) return { error: "That time does not look right." };
  const result = await attempt(async () => {
    await campaigns.sendCampaign(db(), user, text(form, "id"), { when });
  });
  if (!result.error) kickCampaigns();
  return result;
}

export async function cancelCampaignAction(form: FormData): Promise<void> {
  await campaigns.cancelCampaign(db(), await requireUser(), text(form, "id"));
  refresh();
}

export async function deleteCampaignAction(form: FormData): Promise<void> {
  try {
    await campaigns.deleteCampaign(db(), await requireUser(), text(form, "id"));
  } catch (error) {
    if (!(error instanceof campaigns.CampaignError)) throw error;
    refresh();
    return;
  }
  redirect("/marketing");
}
