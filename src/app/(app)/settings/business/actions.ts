"use server";

import { refresh } from "next/cache";
import { BusinessError, updateBusiness } from "@/lib/business";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export type BusinessFormState = { error?: string; saved?: boolean };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function saveBusinessAction(_previous: BusinessFormState, form: FormData): Promise<BusinessFormState> {
  const user = await requireUser();
  try {
    await updateBusiness(
      db(),
      { userId: user.userId, locationId: user.locationId },
      {
        name: text(form, "name"),
        email: text(form, "email"),
        phone: text(form, "phone"),
        website: text(form, "website"),
        timezone: text(form, "timezone"),
      },
    );
  } catch (error) {
    if (error instanceof BusinessError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}
