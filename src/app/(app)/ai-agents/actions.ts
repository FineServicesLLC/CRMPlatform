"use server";

import { refresh } from "next/cache";
import type { ActionFormState } from "@/components/action-form";
import * as agents from "@/lib/agents";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function attempt(run: (user: Awaited<ReturnType<typeof requireUser>>) => Promise<unknown>): Promise<ActionFormState> {
  const user = await requireUser();
  try {
    await run(user);
  } catch (error) {
    if (error instanceof agents.AgentError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: Date.now() };
}

const input = (form: FormData) => ({ name: text(form, "name"), provider: text(form, "provider"), job: text(form, "job"), facts: text(form, "facts") });

export async function createAgentAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt((user) => agents.createAgent(db(), user, input(form)));
}

export async function updateAgentAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const state = await attempt((user) => agents.updateAgent(db(), user, text(form, "id"), input(form)));
  // Keep what was typed in the boxes: this form edits, it does not add.
  return state.error ? state : {};
}

export async function deleteAgentAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt((user) => agents.deleteAgent(db(), user, text(form, "id")));
}

export async function setMainAgentAction(form: FormData): Promise<void> {
  const user = await requireUser();
  try {
    await agents.setMainAgent(db(), user, text(form, "id"));
  } catch (error) {
    if (!(error instanceof agents.AgentError)) throw error;
  }
  refresh();
}

export type TryState = { error?: string; reply?: string; asked?: string };

export async function tryAgentAction(_previous: TryState, form: FormData): Promise<TryState> {
  const user = await requireUser();
  const asked = text(form, "message");
  try {
    return { reply: await agents.tryAgent(db(), user, text(form, "id"), asked), asked };
  } catch (error) {
    if (error instanceof agents.AgentError) return { error: error.message, asked };
    throw error;
  }
}
