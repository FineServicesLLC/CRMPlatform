"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import * as pages from "@/lib/site-pages";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};
const rows = <T>(count: number, read: (index: number) => T) => Array.from({ length: count }, (_, index) => read(index));

async function actor() {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

export async function createPageAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  let id: string;
  try {
    id = await pages.createPage(db(), await actor(), text(form, "name"));
  } catch (error) {
    if (error instanceof pages.PageError) return { error: error.message };
    throw error;
  }
  redirect(`/sites/pages/${id}`);
}

/** Reads the editor's boxes into page content. Lists come as numbered boxes (badge_0, badge_1, ...). */
function readContent(form: FormData): pages.PageInput["content"] {
  return {
    tagline: text(form, "tagline"),
    headline: text(form, "headline"),
    subhead: text(form, "subhead"),
    heroImage: text(form, "heroImage"),
    logoImage: text(form, "logoImage"),
    accent: text(form, "accent"),
    cta: text(form, "cta"),
    badges: rows(pages.LIMITS.badges, (index) => text(form, `badge_${index}`)),
    beforeAfter: rows(pages.LIMITS.beforeAfter, (index) => ({
      before: text(form, `before_${index}`),
      after: text(form, `after_${index}`),
      label: text(form, `pair_${index}`),
    })),
    pricesTitle: text(form, "pricesTitle"),
    prices: rows(pages.LIMITS.prices, (index) => ({
      name: text(form, `priceName_${index}`),
      price: text(form, `price_${index}`),
      note: text(form, `priceNote_${index}`),
    })),
    priceNote: text(form, "priceNote"),
    financing: text(form, "financing"),
    reviewsTitle: text(form, "reviewsTitle"),
    reviews: rows(pages.LIMITS.reviews, (index) => ({ text: text(form, `review_${index}`), name: text(form, `reviewer_${index}`) })),
    googleReviews: text(form, "googleReviews") === "on",
    formTitle: text(form, "formTitle"),
    formIntro: text(form, "formIntro"),
    phone: text(form, "phone"),
    area: text(form, "area"),
    pixelId: text(form, "pixelId"),
  };
}

export async function updatePageAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  try {
    await pages.updatePage(db(), await actor(), text(form, "id"), {
      name: text(form, "name"),
      formId: text(form, "formId"),
      isActive: text(form, "isActive") === "on",
      content: readContent(form),
    });
  } catch (error) {
    if (error instanceof pages.PageError) return { error: error.message };
    throw error;
  }
  refresh();
  // Keep what was typed on screen: this form shows saved values, not blanks.
  return {};
}

export async function deletePageAction(form: FormData): Promise<void> {
  await pages.deletePage(db(), await actor(), text(form, "id"));
  redirect("/sites/pages");
}
