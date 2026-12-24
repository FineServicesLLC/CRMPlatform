import type { Senders } from "./conversations";
import { db } from "./db";
import { sendersFor } from "./message-services";

/**
 * "Forgot password" emails.
 *
 * The site has no mail service of its own, so the link goes out through the
 * email the site owner's business already sends with: their connected Gmail or
 * Outlook mailbox, or else their Resend key (Settings, Integrations and
 * Messaging). If neither is connected the email cannot go out, and the reason
 * is written to the server log. The person asking is told the same thing either
 * way, so nobody can use the form to learn which emails have an account.
 */

/** Where reset links point: /reset-password on this site, carrying the one-time token. */
export function resetLink(token: string, base: string = process.env.BETTER_AUTH_URL ?? ""): string {
  const url = new URL("/reset-password", base);
  url.searchParams.set("token", token);
  return url.href;
}

export function resetEmail(link: string): { subject: string; body: string } {
  return {
    subject: "Reset your Pipeline HQ password",
    body: [
      "Someone asked to reset the password for this email on Pipeline HQ.",
      "",
      "Choose a new password here (the link works for 1 hour, once):",
      link,
      "",
      "If that wasn't you, ignore this email. Your password stays the same.",
    ].join("\n"),
  };
}

type LoadSenders = (locationId: string) => Promise<Senders>;

/** The site owner's business: the first one created. */
async function ownerBusiness(): Promise<string | null> {
  return db().asSystem(async (client) => {
    const row = await client.query("select id from public.locations order by date_added, id limit 1");
    return (row.rows[0]?.id as string | undefined) ?? null;
  });
}

export async function sendResetEmail(
  to: string,
  token: string,
  load: LoadSenders = (locationId) => sendersFor(db(), locationId),
): Promise<boolean> {
  const locationId = await ownerBusiness();
  const sender = locationId ? (await load(locationId)).Email : undefined;
  if (!sender) {
    console.error("Password reset email not sent: the site owner's business has no email connected.");
    return false;
  }
  const { subject, body } = resetEmail(resetLink(token));
  try {
    await sender.send({ to, from: sender.from, subject, body });
    return true;
  } catch (error) {
    console.error("Password reset email not sent:", error instanceof Error ? error.message : error);
    return false;
  }
}

