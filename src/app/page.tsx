import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PublicFooter, PublicHeader } from "@/components/public-chrome";
import { currentUser } from "@/lib/session";
import { PipelinePreview } from "./pipeline-preview";

export const metadata: Metadata = {
  title: { absolute: "Pipeline HQ: the CRM for service businesses" },
  description:
    "Facebook leads, texts and every job's stage in one app. Pipeline HQ is the CRM for service businesses. Start a free trial.",
};

/**
 * Inside the iPhone app the site opens here, but the app is for people who
 * already have an account: skip straight to sign-in before anything paints.
 */
const APP_SKIP = `try{if(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())location.replace("/sign-in")}catch(e){}`;

const FEATURES: { title: string; body: string }[] = [
  {
    title: "A pipeline you set up your way",
    body: "Name your own stages, drag jobs from new lead to paid, and see the dollar value waiting in each stage.",
  },
  {
    title: "Facebook leads, instantly",
    body: "Connect your lead ads once. Every new lead shows up as a contact with their answers filled in.",
  },
  {
    title: "Texts and email in one inbox",
    body: "Reply to customers from your business number or mailbox. Each conversation stays on the contact.",
  },
  {
    title: "Calendar and tasks",
    body: "Book estimates and jobs, sync with Google Calendar, and keep follow-ups from slipping.",
  },
  {
    title: "Quotes and invoices",
    body: "Send a quote the customer can accept from their phone, then invoice and get paid.",
  },
  {
    title: "Your team, your rules",
    body: "Invite your crew with a link. Admins control settings; everyone sees the same jobs.",
  },
];

export default function Home() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: APP_SKIP }} />
      <Suspense>
        <SignedInSkip />
      </Suspense>
      <div className="flex min-h-full flex-1 flex-col overflow-x-clip">
        <PublicHeader />
        <main className="flex-1">
          <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-16 pt-10 md:px-8 lg:grid-cols-[1fr_1.15fr] lg:gap-14 lg:pt-16">
            <div className="min-w-0 max-w-xl">
              <h1 className="text-[2.6rem] font-extrabold leading-[1.05] tracking-[-0.035em] text-balance sm:text-[3.4rem]">
                Every lead, text and job in one place.
              </h1>
              <p className="mt-5 text-lg leading-8 text-muted text-pretty">
                Pipeline HQ is the CRM for service businesses. Facebook leads land in your pipeline, you text them back
                from your phone, and you always know which jobs are waiting on you.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/sign-up"
                  className="rounded-md bg-accent px-5 py-3.5 text-[15px] font-semibold text-on-accent transition-transform active:scale-[0.97]"
                >
                  Start free trial
                </Link>
                <Link
                  href="/sign-in"
                  className="rounded-md border border-line px-5 py-3.5 text-[15px] font-semibold hover:bg-foreground/5"
                >
                  Sign in
                </Link>
              </div>
              <p className="mt-4 text-sm text-muted">No card needed. Works on iPhone and in any browser.</p>
            </div>
            <PipelinePreview />
          </section>

          <section className="border-t border-line">
            <div className="mx-auto w-full max-w-6xl px-5 py-16 md:px-8">
              <h2 className="max-w-lg text-2xl font-bold tracking-tight text-balance sm:text-3xl">
                Built for the people who answer the phone, quote the job and do the work.
              </h2>
              <dl className="mt-10 grid gap-x-12 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
                {FEATURES.map((feature) => (
                  <div key={feature.title} className="border-l-2 border-accent/60 pl-4">
                    <dt className="font-semibold">{feature.title}</dt>
                    <dd className="mt-1.5 text-[15px] leading-6 text-muted">{feature.body}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <section className="border-t border-line bg-surface">
            <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-6 px-5 py-14 md:flex-row md:items-center md:justify-between md:px-8">
              <div>
                <h2 className="text-2xl font-bold tracking-tight">Try it with your own leads.</h2>
                <p className="mt-2 text-muted">Sign up with Apple or Google and you&apos;re in. It takes about a minute.</p>
              </div>
              <Link
                href="/sign-up"
                className="shrink-0 rounded-md bg-accent px-5 py-3.5 text-[15px] font-semibold text-on-accent transition-transform active:scale-[0.97]"
              >
                Start free trial
              </Link>
            </div>
          </section>
        </main>
        <PublicFooter />
      </div>
    </>
  );
}

/** Someone already signed in goes straight to their dashboard. */
async function SignedInSkip() {
  await connection();
  if (await currentUser()) redirect("/dashboard");
  return null;
}
