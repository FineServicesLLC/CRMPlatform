"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { Actor } from "@/lib/contacts";
import { db } from "@/lib/db";
import * as opps from "@/lib/opportunities";
import { requireUser } from "@/lib/session";

export type OpportunityFormState = { error?: string; saved?: boolean; values?: Record<string, string> };

const NAMES = ["name", "contactId", "pipelineId", "stageId", "status", "value", "source"] as const;

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function actor(): Promise<Actor> {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

const read = (form: FormData) =>
  Object.fromEntries(NAMES.map((name) => [name, text(form, name)])) as Record<(typeof NAMES)[number], string>;

export async function createOpportunityAction(_previous: OpportunityFormState, form: FormData): Promise<OpportunityFormState> {
  const values = read(form);
  try {
    await opps.createOpportunity(db(), await actor(), values);
  } catch (error) {
    if (error instanceof opps.OpportunityError) return { error: error.message, values };
    throw error;
  }
  redirect(`/opportunities?pipeline=${values.pipelineId}`);
}

export async function updateOpportunityAction(_previous: OpportunityFormState, form: FormData): Promise<OpportunityFormState> {
  const values = read(form);
  try {
    await opps.updateOpportunity(db(), await actor(), text(form, "id"), values);
  } catch (error) {
    if (error instanceof opps.OpportunityError) return { error: error.message, values };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** Called when a card is dropped on another column. */
export async function moveOpportunityAction(id: string, stageId: string): Promise<{ error?: string }> {
  try {
    await opps.moveOpportunity(db(), await actor(), id, stageId);
  } catch (error) {
    if (error instanceof opps.OpportunityError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

export async function deleteOpportunityAction(form: FormData): Promise<void> {
  await opps.deleteOpportunity(db(), await actor(), text(form, "id"));
  redirect("/opportunities");
}

export async function createPipelineAction(_previous: OpportunityFormState, form: FormData): Promise<OpportunityFormState> {
  try {
    await opps.createPipeline(db(), await actor(), text(form, "name"), text(form, "stages").split("\n"));
  } catch (error) {
    if (error instanceof opps.OpportunityError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

export type PipelineEditState = { error?: string; saved?: string };

/**
 * Every change to an existing pipeline goes through here: the button pressed
 * says which one ("op"), so one card can show one message whatever was done.
 */
export async function editPipelineAction(_previous: PipelineEditState, form: FormData): Promise<PipelineEditState> {
  const who = await actor();
  const op = text(form, "op");
  const pipelineId = text(form, "pipelineId");
  const stageId = text(form, "stageId");
  try {
    switch (op) {
      case "renamePipeline":
        await opps.renamePipeline(db(), who, pipelineId, text(form, "name"));
        break;
      case "deletePipeline":
        await opps.deletePipeline(db(), who, pipelineId);
        break;
      case "addStage":
        await opps.addStage(db(), who, pipelineId, text(form, "name"));
        break;
      case "renameStage":
        await opps.renameStage(db(), who, stageId, text(form, "name"));
        break;
      case "stageUp":
      case "stageDown":
        await opps.moveStage(db(), who, stageId, op === "stageUp" ? -1 : 1);
        break;
      case "deleteStage":
        await opps.deleteStage(db(), who, stageId);
        break;
      default:
        return { error: "Something went wrong. Try again." };
    }
  } catch (error) {
    if (error instanceof opps.OpportunityError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: op === "deletePipeline" ? "Deleted" : "Saved" };
}
