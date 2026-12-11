"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { inviteMember, newInviteLink, removeMember, setRole, TeamError } from "@/lib/team";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** The address of the join screen for a link's secret. */
async function joinUrl(token: string): Promise<string> {
  const configured = process.env.BETTER_AUTH_URL;
  let base = configured;
  if (!base) {
    const requestHeaders = await headers();
    const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
    base = `${requestHeaders.get("x-forwarded-proto") ?? "https"}://${host}`;
  }
  return new URL(`/join/${token}`, base).toString();
}

export type InviteState = {
  error?: string;
  name?: string;
  email?: string;
  role?: string;
  /** Set once they are added: the link to send them. */
  link?: string;
  /** Set once they are added, when they already have a sign-in from before. */
  returning?: boolean;
};

export async function inviteAction(_previous: InviteState, form: FormData): Promise<InviteState> {
  const user = await requireUser();
  const input = { name: text(form, "name"), email: text(form, "email"), role: text(form, "role") };
  try {
    const { token } = await inviteMember(db(), user, input);
    revalidatePath("/settings/team");
    const added = { ...input, name: input.name.trim(), email: input.email.trim().toLowerCase() };
    return token ? { ...added, link: await joinUrl(token) } : { ...added, returning: true };
  } catch (error) {
    if (error instanceof TeamError) return { ...input, error: error.message };
    throw error;
  }
}

export type LinkState = { error?: string; link?: string };

export async function newLinkAction(_previous: LinkState, form: FormData): Promise<LinkState> {
  const user = await requireUser();
  try {
    return { link: await joinUrl(await newInviteLink(db(), user, text(form, "userId"))) };
  } catch (error) {
    if (error instanceof TeamError) return { error: error.message };
    throw error;
  }
}

export type MemberState = { error?: string; saved?: number };

export async function setRoleAction(_previous: MemberState, form: FormData): Promise<MemberState> {
  const user = await requireUser();
  try {
    await setRole(db(), user, text(form, "userId"), text(form, "role"));
  } catch (error) {
    if (error instanceof TeamError) return { error: error.message };
    throw error;
  }
  revalidatePath("/settings/team");
  return { saved: Date.now() };
}

export async function removeAction(_previous: MemberState, form: FormData): Promise<MemberState> {
  const user = await requireUser();
  try {
    await removeMember(db(), user, text(form, "userId"));
  } catch (error) {
    if (error instanceof TeamError) return { error: error.message };
    throw error;
  }
  revalidatePath("/settings/team");
  redirect("/settings/team");
}
