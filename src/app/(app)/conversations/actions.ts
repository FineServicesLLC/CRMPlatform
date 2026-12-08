"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { AgentError, suggestReply } from "@/lib/agents";
import type { Actor } from "@/lib/contacts";
import * as inbox from "@/lib/conversations";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export type ComposerState = { error?: string; sent?: number };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function actor(): Promise<Actor> {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

/** Sends what was written in the box under a thread. */
export async function sendAction(_previous: ComposerState, form: FormData): Promise<ComposerState> {
  const id = text(form, "id");
  const mode = text(form, "mode");
  try {
    if (mode === "comment") {
      await inbox.addInternalComment(db(), await actor(), id, text(form, "body"));
    } else {
      const result = await inbox.sendMessage(db(), await actor(), id, {
        channel: mode === "email" ? "Email" : "SMS",
        subject: text(form, "subject"),
        body: text(form, "body"),
      });
      if (result.status === "failed") {
        refresh();
        return { error: `It could not be delivered: ${result.error ?? "no reason given"}` };
      }
    }
  } catch (error) {
    if (error instanceof inbox.ConversationError) return { error: error.message };
    throw error;
  }
  refresh();
  return { sent: Date.now() };
}

/** Opens the contact's thread, starting one if needed. */
export async function openConversationAction(form: FormData): Promise<void> {
  let id: string;
  try {
    id = await inbox.openConversation(db(), await actor(), text(form, "contactId"));
  } catch (error) {
    if (error instanceof inbox.ConversationError) redirect("/conversations");
    throw error;
  }
  redirect(`/conversations?c=${id}`);
}

async function quiet(run: (who: Actor) => Promise<void>): Promise<void> {
  try {
    await run(await actor());
  } catch (error) {
    if (!(error instanceof inbox.ConversationError)) throw error;
  }
  refresh();
}

export async function markReadAction(id: string): Promise<void> {
  await quiet((who) => inbox.markRead(db(), who, id));
}

export async function markUnreadAction(form: FormData): Promise<void> {
  await quiet((who) => inbox.markUnread(db(), who, text(form, "id")));
  redirect("/conversations");
}

export async function setStarredAction(form: FormData): Promise<void> {
  await quiet((who) => inbox.setStarred(db(), who, text(form, "id"), text(form, "starred") === "true"));
}

export type Suggestion = { text: string } | { error: string };

/** Has the business's agent draft a reply for the box. Nothing is sent. */
export async function suggestAction(conversationId: string, mode: string): Promise<Suggestion> {
  try {
    return { text: await suggestReply(db(), await actor(), conversationId, mode === "email" ? "email" : "sms") };
  } catch (error) {
    if (error instanceof AgentError) return { error: error.message };
    throw error;
  }
}
