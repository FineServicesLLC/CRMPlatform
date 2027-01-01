import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { publicProfile } from "@/lib/business-profile";

export const metadata: Metadata = { title: "Pipeline HQ privacy policy" };

const UPDATED = "December 18, 2026";
const heading = "mt-8 text-lg font-semibold";
const list = "mt-2 list-disc space-y-1 pl-6";

/**
 * Public: the privacy policy for Pipeline HQ itself (the app and site), linked
 * from the App Store listing. /privacy is a different page: the policy of the
 * business that uses Pipeline HQ, for the customers who fill in its forms.
 */
export default function AppPrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-10 text-[15px] leading-7">
      <h1 className="text-2xl font-semibold">Pipeline HQ privacy policy</h1>
      <p className="mt-1 text-sm text-muted">Last updated {UPDATED}</p>

      <p className="mt-6">
        Pipeline HQ is a customer and sales tracker for small businesses, on the web and as an iPhone app. This page explains what
        Pipeline HQ collects from the people who use it, why, and how to delete it.
      </p>

      <h2 className={heading}>What we collect</h2>
      <ul className={list}>
        <li>Your account: your name and email address, from Sign in with Apple, Google, or the email you sign in with.</li>
        <li>Your business&apos;s details: its name, phone, email, website and time zone, if you enter them.</li>
        <li>
          What you put into Pipeline HQ: your customers and leads, notes, tasks, appointments, messages, photos and files, invoices
          and quotes.
        </li>
        <li>If you turn on lead notifications: the address Apple gives the app on your iPhone, deleted when you turn them off or sign out.</li>
        <li>Basic sign-in records (when you signed in and from which device type) to keep your account secure.</li>
      </ul>

      <h2 className={heading}>How we use it</h2>
      <ul className={list}>
        <li>Only to run Pipeline HQ for you: to sign you in, store your work, and send the texts and emails you ask it to send.</li>
        <li>We do not sell your information, show you ads, or track you across other companies&apos; apps or websites.</li>
      </ul>

      <h2 className={heading}>Who handles it</h2>
      <p className="mt-2">
        Your data is stored with the providers that host Pipeline HQ (website hosting and a database). Apple or Google confirm who you
        are when you sign in with them. If you connect other services yourself (such as Gmail, Google Calendar, Facebook lead ads,
        Stripe, texting or an AI assistant), Pipeline HQ exchanges with them only what that connection needs.
      </p>

      <h2 className={heading}>How long we keep it</h2>
      <p className="mt-2">We keep your data while you have an account. When you delete your account, it is deleted.</p>

      <h2 className={heading}>Deleting your account</h2>
      <p className="mt-2">
        In the app, go to More, then Account, then Delete account. This deletes your sign-in and, if no one else is on your business,
        the business and everything in it. If you signed in with Apple, we also tell Apple to remove Pipeline HQ&apos;s access.
      </p>

      <h2 className={heading}>Questions</h2>
      <Suspense fallback={<p className="mt-2">See our <Link href="/support" className="underline">support page</Link>.</p>}>
        <Contact />
      </Suspense>
    </main>
  );
}

async function Contact() {
  await connection();
  const owner = await publicProfile();
  const reach = [owner?.email, owner?.phone].filter(Boolean).join(" or ");
  return (
    <p className="mt-2">
      {reach ? `Contact us at ${reach}, ` : "Contact us "}
      or see our{" "}
      <Link href="/support" className="underline">
        support page
      </Link>
      .
    </p>
  );
}
