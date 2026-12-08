"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import { InvoiceError } from "@/lib/invoices";
import * as memberships from "@/lib/memberships";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};
const known = (error: unknown) => error instanceof memberships.MembershipError || error instanceof InvoiceError;

async function attempt(run: (user: Awaited<ReturnType<typeof requireUser>>) => Promise<void>): Promise<ActionFormState> {
  const user = await requireUser();
  try {
    await run(user);
  } catch (error) {
    if (known(error)) return { error: (error as Error).message };
    throw error;
  }
  refresh();
  return { saved: Date.now() };
}

async function quiet(run: (user: Awaited<ReturnType<typeof requireUser>>) => Promise<void>): Promise<void> {
  const user = await requireUser();
  try {
    await run(user);
  } catch (error) {
    if (!known(error)) throw error;
  }
  refresh();
}

const planInput = (form: FormData) => ({ name: text(form, "name"), description: text(form, "description"), price: text(form, "price"), every: text(form, "every") });

export async function createPlanAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt(async (user) => {
    await memberships.createPlan(db(), user, planInput(form));
  });
}

export async function updatePlanAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const state = await attempt((user) => memberships.updatePlan(db(), user, text(form, "id"), planInput(form)));
  // Keep what was typed in the boxes: this form edits, it does not add.
  return state.error ? state : {};
}

export async function setPlanActiveAction(form: FormData): Promise<void> {
  await quiet((user) => memberships.setPlanActive(db(), user, text(form, "id"), text(form, "active") === "true"));
}

export async function deletePlanAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt((user) => memberships.deletePlan(db(), user, text(form, "id")));
}

export async function enrollAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt(async (user) => {
    await memberships.enroll(
      db(),
      user,
      { planId: text(form, "planId"), contactId: text(form, "contactId"), startedOn: text(form, "startedOn"), notes: text(form, "notes") },
      memberships.todayFor(user.timezone),
    );
  });
}

export async function renewAction(form: FormData): Promise<void> {
  const user = await requireUser();
  let invoiceId: string | null = null;
  try {
    ({ invoiceId } = await memberships.renew(db(), user, text(form, "id"), text(form, "bill") === "true"));
  } catch (error) {
    if (!known(error)) throw error;
  }
  if (invoiceId) redirect(`/payments/${invoiceId}`);
  refresh();
}

export async function setStatusAction(form: FormData): Promise<void> {
  await quiet((user) => memberships.setStatus(db(), user, text(form, "id"), text(form, "status"), memberships.todayFor(user.timezone)));
}
