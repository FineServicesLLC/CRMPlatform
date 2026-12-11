import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AI_PROVIDERS, getAiSettings, type AiProvider } from "@/lib/ai";
import { formatPhone } from "@/lib/contacts";
import { getApp } from "@/lib/facebook-connect";
import { getConnection } from "@/lib/facebook-leads";
import { db } from "@/lib/db";
import { appKeys, getMailbox, PROVIDERS, type Provider } from "@/lib/mailboxes";
import { getServiceSettings } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import { getStripeAccount, stripeKey } from "@/lib/stripe";
import { SettingsHeader } from "../settings-header";
import { disconnectAiAction, disconnectMailboxAction, disconnectStripeAction, setCalendarSyncAction } from "./actions";
import { AiKeyForm } from "./forms";

export const metadata: Metadata = { title: "Integrations" };

const card = "flex flex-col rounded-lg border border-line bg-background p-5";
const on = "rounded-md border border-line bg-surface p-3 text-sm";
const quiet = "h-9 rounded-md border border-line px-3 text-xs font-medium text-muted hover:text-foreground";
const primary = "flex h-10 w-fit items-center rounded-md bg-accent px-4 text-sm font-semibold text-on-accent";
const badge = "rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted";
const heading = "mb-3 mt-2 text-sm font-semibold text-muted";

export default function IntegrationsPage({ searchParams }: PageProps<"/settings/integrations">) {
  return (
    <>
      <SettingsHeader active="Integrations" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Integrations searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

async function Integrations({ searchParams }: Pick<PageProps<"/settings/integrations">, "searchParams">) {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can connect outside accounts.</p>;
  const params = await searchParams;
  const actor = { userId: user.userId, locationId: user.locationId };
  const [mailbox, ai, services, facebook, facebookApp, stripe] = await Promise.all([
    getMailbox(db(), user.locationId),
    getAiSettings(db(), user.locationId),
    getServiceSettings(db(), actor),
    getConnection(db(), actor),
    getApp(db(), actor),
    getStripeAccount(db(), user.locationId),
  ]);
  const stripeResult = first(params.stripe);
  const stripeReady = Boolean(stripeKey());
  const result = first(params.mailbox);
  const backupEmail = services.email.keySaved && Boolean(services.email.from);

  return (
    <div className="flex max-w-5xl flex-col gap-2">
      {result === "connected" && mailbox ? (
        <p role="status" className={`${on} mb-2 text-accent`}>
          Connected. Emails now go out as {mailbox.email}.
        </p>
      ) : result === "cancelled" ? (
        <p role="status" className={`${on} mb-2`}>
          Nothing was connected. Press Connect again whenever you are ready.
        </p>
      ) : stripeResult === "connected" ? (
        <p role="status" className={`${on} mb-2 text-accent`}>
          Stripe is connected. Customers can now pay their invoices by card.
        </p>
      ) : stripeResult === "unfinished" ? (
        <p role="status" className={`${on} mb-2`}>
          Stripe still needs a few answers from you before it can take payments. Press Finish Stripe setup below.
        </p>
      ) : result === "error" || stripeResult === "error" ? (
        <p role="alert" className={`${on} mb-2 text-danger`}>
          {first(params.why).slice(0, 300) || "The connection did not finish."}
        </p>
      ) : null}

      <h2 className={heading}>Email and calendar</h2>
      <p className="mb-2 max-w-3xl text-sm text-muted">
        Connect the mailbox you already use. Emails from Conversations and workflows go out as you, show up in your own Sent folder,
        and replies come back to your normal inbox. Appointments are copied to your calendar.
      </p>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        {(Object.keys(PROVIDERS) as Provider[]).map((provider) => {
          const setup = PROVIDERS[provider];
          const mine = mailbox?.provider === provider ? mailbox : null;
          const ready = Boolean(appKeys(provider));
          return (
            <section key={provider} className={card} aria-label={setup.label}>
              <h3 className="text-base font-semibold">
                {setup.mail} and {setup.calendar}
              </h3>
              <p className="mb-4 mt-1 text-sm text-muted">
                {provider === "google"
                  ? "For Gmail and Google Workspace accounts."
                  : "For Outlook.com and Microsoft 365 accounts."}
              </p>
              {mine ? (
                <>
                  <p className={on}>
                    Connected as <strong className="break-all">{mine.email}</strong>. Emails leave from this mailbox.
                    {!ready ? " Sign-in is switched off for this site right now, so nothing is being sent through it." : ""}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
                    <form action={setCalendarSyncAction}>
                      <input type="hidden" name="on" value={mine.calendarSync ? "false" : "true"} />
                      <button type="submit" className={quiet}>
                        {mine.calendarSync ? `Stop copying appointments to ${setup.calendar}` : `Copy appointments to ${setup.calendar}`}
                      </button>
                    </form>
                    <form action={disconnectMailboxAction}>
                      <button type="submit" className={quiet}>
                        Disconnect
                      </button>
                    </form>
                  </div>
                  <p className="mt-3 text-xs text-muted">
                    {mine.calendarSync
                      ? `Appointments are copied to ${setup.calendar}, and your other plans show in the Calendars week view.`
                      : "Calendar copying is off."}
                  </p>
                </>
              ) : ready ? (
                <>
                  {/* A full page load on purpose: this leaves the app for the provider's sign-in. */}
                  <a href={`/api/mailbox/${provider}/start`} className={primary}>
                    Connect {setup.label}
                  </a>
                  <p className="mt-3 text-xs text-muted">
                    {mailbox ? `This replaces ${mailbox.email}. ` : ""}
                    You sign in on {setup.label}&apos;s own page. We ask only to send email and manage calendar events, never to read
                    your inbox.
                  </p>
                </>
              ) : (
                <p className={on}>{setup.label} sign-in is not switched on for this site yet.</p>
              )}
            </section>
          );
        })}
      </div>

      <h2 className={`${heading} mt-6`}>Texting, leads and backup email</h2>
      <div className="grid items-start gap-4 md:grid-cols-3">
        <section className={card} aria-label="Quo">
          <h3 className="text-base font-semibold">Quo texting</h3>
          <p className="mb-4 mt-1 text-sm text-muted">
            {services.quo.number
              ? `Connected. Texts leave from ${formatPhone(services.quo.number) || services.quo.number}.`
              : "Texts go out and replies come back inside Conversations."}
          </p>
          <Link href="/settings/messaging" className={`${quiet} mt-auto flex w-fit items-center`}>
            {services.quo.number ? "Manage" : "Connect Quo"}
          </Link>
        </section>
        <section className={card} aria-label="Facebook">
          <h3 className="text-base font-semibold">Facebook lead ads</h3>
          <p className="mb-4 mt-1 text-sm text-muted">
            {facebook
              ? `Connected to ${facebook.pageName ?? "your Page"}. New leads arrive in Contacts on their own.`
              : "Leads from Facebook and Instagram ads arrive in Contacts on their own."}
          </p>
          {facebook || !facebookApp || facebookApp.pendingPages.length > 0 ? (
            <Link href="/settings/facebook" className={`${quiet} mt-auto flex w-fit items-center`}>
              {facebook ? "Manage" : facebookApp ? "Choose your Page" : "Open"}
            </Link>
          ) : (
            // A full page load on purpose: this leaves the app for Facebook's sign-in.
            <a href="/api/facebook/oauth/start" className={`${primary} mt-auto`}>
              Connect with Facebook
            </a>
          )}
        </section>
        <section className={card} aria-label="Backup email">
          <h3 className="text-base font-semibold">Backup email sender</h3>
          <p className="mb-4 mt-1 text-sm text-muted">
            {backupEmail
              ? `Resend is set up as ${services.email.from}. It is only used when no mailbox is connected above.`
              : "Optional. Only used when no mailbox is connected above."}
          </p>
          <Link href="/settings/messaging" className={`${quiet} mt-auto flex w-fit items-center`}>
            {backupEmail ? "Manage" : "Set up"}
          </Link>
        </section>
      </div>

      <h2 className={`${heading} mt-6`}>Getting paid</h2>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <section className={card} aria-label="Stripe">
          <h3 className="text-base font-semibold">Stripe card payments</h3>
          <p className="mb-4 mt-1 text-sm text-muted">
            Customers press Pay on the invoice you send them and pay by card. The money goes straight to your own Stripe account and
            on to your bank. Stripe keeps its fee (2.9% + 30¢ for most US cards); there is no monthly charge and we take no cut.
          </p>
          {stripe?.chargesEnabled ? (
            <>
              <p className={on}>
                Connected. Every invoice you send now has a Pay button, and a paid invoice is marked paid on its own.
                {!stripeReady ? " Stripe is switched off for this site right now, so the Pay button is hidden." : ""}
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
                <a href="https://dashboard.stripe.com/" target="_blank" rel="noreferrer" className={`${quiet} flex items-center`}>
                  Open my Stripe account
                </a>
                <form action={disconnectStripeAction}>
                  <button type="submit" className={quiet}>
                    Disconnect
                  </button>
                </form>
              </div>
            </>
          ) : stripeReady ? (
            <>
              {/* A full page load on purpose: this leaves the app for Stripe's sign-up. */}
              <a href="/api/stripe/start" className={primary}>
                {stripe ? "Finish Stripe setup" : "Connect with Stripe"}
              </a>
              <p className="mt-3 text-xs text-muted">
                {stripe
                  ? "Stripe still needs a few answers before it can take payments. This picks up where you left off."
                  : "You answer Stripe's questions on Stripe's own page: your business, and the bank account to pay out to. About 10 minutes."}
              </p>
            </>
          ) : (
            <p className={on}>Stripe is not switched on for this site yet.</p>
          )}
        </section>
      </div>

      <h2 className={`${heading} mt-6 flex items-center gap-2`}>
        AI assistants <span className={badge}>PRO</span>
      </h2>
      <p className="mb-2 max-w-3xl text-sm text-muted">
        Connect your own Claude or ChatGPT account and workflows can have it write a text, an email or a note for each contact. You
        pay the AI company directly for what it writes, usually a fraction of a cent per message.
        {ai.pro ? "" : " AI assistants are part of the Pro plan."}
      </p>
      <div className="grid items-start gap-4 xl:grid-cols-3">
        {(Object.keys(AI_PROVIDERS) as AiProvider[]).map((provider) => {
          const setup = AI_PROVIDERS[provider];
          const saved = ai.connected[provider];
          return (
            <section key={provider} className={card} aria-label={setup.label}>
              <h3 className="text-base font-semibold">{setup.label}</h3>
              <p className="mb-4 mt-1 text-sm text-muted">By {setup.maker}.</p>
              {saved ? <p className={`${on} mb-4`}>Connected. Add an AI step to a workflow in Automation to use it.</p> : null}
              {ai.pro ? (
                <AiKeyForm provider={provider} label={setup.label} hint={setup.keyHint} model={saved?.model ?? setup.defaultModel} saved={Boolean(saved)} />
              ) : (
                <p className={on}>Available on the Pro plan.</p>
              )}
              {saved ? (
                <form action={disconnectAiAction} className="mt-4 border-t border-line pt-4">
                  <input type="hidden" name="provider" value={provider} />
                  <button type="submit" className={quiet}>
                    Disconnect {setup.label}
                  </button>
                </form>
              ) : null}
            </section>
          );
        })}
        <section className={card} aria-label="Muse">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            Muse <span className={badge}>COMING SOON</span>
          </h3>
          <p className="mt-1 text-sm text-muted">
            By Meta. Meta has not opened Muse to outside apps yet. It will appear here as soon as they do.
          </p>
        </section>
      </div>
    </div>
  );
}
