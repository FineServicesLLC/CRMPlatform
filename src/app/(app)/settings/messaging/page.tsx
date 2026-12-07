import type { Metadata } from "next";
import { Suspense } from "react";
import { formatPhone } from "@/lib/contacts";
import { db } from "@/lib/db";
import { getServiceSettings } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { disconnectEmailAction, disconnectQuoAction } from "./actions";
import { EmailForm, QuoKeyForm, QuoNumberPicker, TestEmailButton } from "./forms";

export const metadata: Metadata = { title: "Texting and email" };

const card = "rounded-lg border border-line bg-background p-5";
const on = "mb-5 rounded-md border border-line bg-surface p-3 text-sm";
const quiet = "h-9 rounded-md border border-line px-3 text-xs font-medium text-muted hover:text-foreground";

export default function MessagingPage() {
  return (
    <>
      <SettingsHeader active="Texting and email" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Messaging />
        </Suspense>
      </div>
    </>
  );
}

async function Messaging() {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can connect texting and email.</p>;
  const settings = await getServiceSettings(db(), { userId: user.userId, locationId: user.locationId });
  const { quo, email } = settings;
  const emailOn = email.keySaved && Boolean(email.from);

  return (
    <div className="grid max-w-5xl items-start gap-4 xl:grid-cols-2">
      <section className={card}>
        <h2 className="text-base font-semibold">Texting (Quo)</h2>
        <p className="mb-5 mt-1 text-sm text-muted">
          Connect your Quo number and texts go out and come back inside Conversations, and workflows can text for you. Quo charges 1
          cent per text from prepaid credits.
        </p>
        {quo.number ? (
          <p className={on}>
            Connected. Texts leave from <strong>{formatPhone(quo.number) || quo.number}</strong>, and replies arrive in Conversations.
          </p>
        ) : quo.keySaved && quo.choices.length > 1 ? (
          <div className="mb-5">
            <QuoNumberPicker numbers={quo.choices} />
          </div>
        ) : null}
        {quo.keySaved ? null : (
          <div className="mb-5 rounded-md border border-line bg-surface p-3 text-sm">
            <p className="font-medium">Quo connects with a key instead of a sign-in. It takes about 30 seconds, once.</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
              <li>Press Get my Quo key. Quo opens in a new tab.</li>
              <li>In Quo, open Settings, then API, and generate a key. You need to be an owner or admin there.</li>
              <li>Copy the key, come back to this tab, paste it below and press Connect Quo.</li>
            </ol>
            <a
              href="https://my.quo.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 flex h-10 w-fit items-center rounded-md border border-line bg-background px-4 text-sm font-semibold"
            >
              Get my Quo key
            </a>
          </div>
        )}
        <QuoKeyForm saved={quo.keySaved} />
        {quo.keySaved ? (
          <form action={disconnectQuoAction} className="mt-5 border-t border-line pt-4">
            <button type="submit" className={quiet}>
              Disconnect Quo
            </button>
          </form>
        ) : null}
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold">Backup email sender (Resend)</h2>
        <p className="mb-5 mt-1 text-sm text-muted">
          Most businesses should connect their own Gmail or Outlook in Integrations instead, so emails go out as them. Resend is
          only used when no mailbox is connected. Free for up to 3,000 emails a month and 100 a day.
        </p>
        {emailOn ? (
          <p className={on}>
            Connected. Emails leave from <strong>{email.from}</strong>.
          </p>
        ) : null}
        <EmailForm saved={email.keySaved} from={email.from} replyTo={email.replyTo} />
        {emailOn ? (
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <TestEmailButton />
            <form action={disconnectEmailAction}>
              <button type="submit" className={quiet}>
                Disconnect email
              </button>
            </form>
          </div>
        ) : null}
      </section>
    </div>
  );
}
