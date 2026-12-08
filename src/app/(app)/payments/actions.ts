"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import * as invoices from "@/lib/invoices";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function attempt(run: () => Promise<void>, clear = false): Promise<ActionFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof invoices.InvoiceError) return { error: error.message };
    throw error;
  }
  refresh();
  return clear ? { saved: Date.now() } : {};
}

export async function createInvoiceAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  let id: string;
  try {
    id = await invoices.createInvoice(db(), user, { kind: text(form, "kind"), contactId: text(form, "contactId"), title: text(form, "title") });
  } catch (error) {
    if (error instanceof invoices.InvoiceError) return { error: error.message };
    throw error;
  }
  redirect(`/payments/${id}`);
}

export async function addItemAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(
    () => invoices.addItem(db(), user, text(form, "id"), { description: text(form, "description"), quantity: text(form, "quantity"), price: text(form, "price") }),
    true,
  );
}

export async function removeItemAction(form: FormData): Promise<void> {
  try {
    await invoices.removeItem(db(), await requireUser(), text(form, "id"), Number(text(form, "index")));
  } catch (error) {
    if (!(error instanceof invoices.InvoiceError)) throw error;
  }
  refresh();
}

export async function updateDetailsAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(() =>
    invoices.updateDetails(db(), user, text(form, "id"), {
      title: text(form, "title"),
      notes: text(form, "notes"),
      discount: text(form, "discount"),
      taxPercent: text(form, "taxPercent"),
      dueDate: text(form, "dueDate"),
    }),
  );
}

export async function sendInvoiceAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  const how = text(form, "channel");
  return attempt(() => (how === "link" ? invoices.markSent(db(), user, text(form, "id")) : invoices.sendInvoice(db(), user, text(form, "id"), how)));
}

export async function recordPaymentAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(
    () =>
      invoices.recordPayment(db(), user, text(form, "id"), {
        amount: text(form, "amount"),
        method: text(form, "method"),
        reference: text(form, "reference"),
        receivedOn: text(form, "receivedOn"),
      }),
    true,
  );
}

export async function removePaymentAction(form: FormData): Promise<void> {
  try {
    await invoices.removePayment(db(), await requireUser(), text(form, "paymentId"));
  } catch (error) {
    if (!(error instanceof invoices.InvoiceError)) throw error;
  }
  refresh();
}

export async function makeInvoiceAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  let id: string;
  try {
    id = await invoices.invoiceFromEstimate(db(), user, text(form, "id"));
  } catch (error) {
    if (error instanceof invoices.InvoiceError) return { error: error.message };
    throw error;
  }
  redirect(`/payments/${id}`);
}

export async function voidInvoiceAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(() => invoices.voidInvoice(db(), user, text(form, "id")));
}

export async function deleteInvoiceAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  const view = text(form, "kind") === "estimate" ? "estimates" : "invoices";
  try {
    await invoices.deleteInvoice(db(), user, text(form, "id"));
  } catch (error) {
    if (error instanceof invoices.InvoiceError) return { error: error.message };
    throw error;
  }
  redirect(`/payments?view=${view}`);
}
