import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { publicProfile } from "@/lib/business-profile";

export const metadata: Metadata = { title: "Privacy policy" };

const UPDATED = "December 4, 2026";

/** Public: linked from lead forms and required by ad platforms. */
export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-10 text-[15px] leading-7">
      <h1 className="text-2xl font-semibold">Privacy policy</h1>
      <p className="mt-1 text-sm text-muted">Last updated {UPDATED}</p>
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Policy />
      </Suspense>
    </main>
  );
}

const heading = "mt-8 text-lg font-semibold";
const list = "mt-2 list-disc space-y-1 pl-6";

async function Policy() {
  await connection();
  const business = await publicProfile();
  const name = business?.name ?? "This business";
  const reach = [business?.email, business?.phone].filter(Boolean).join(" or ");
  return (
    <>
      <p className="mt-6">
        {name} (&quot;we&quot;) uses this system to keep track of the people who ask us for a quote or for our services. This page
        explains what we collect, why, and how to have it removed.
      </p>

      <h2 className={heading}>What we collect</h2>
      <ul className={list}>
        <li>What you give us when you fill in one of our forms, including lead forms on Facebook and Instagram ads: your name, phone number, email address, and your answers about your project.</li>
        <li>Which ad or form your request came from, so we know how you found us.</li>
        <li>Messages, calls and emails between you and us, and our notes about your project.</li>
      </ul>

      <h2 className={heading}>How we use it</h2>
      <ul className={list}>
        <li>To contact you about the quote or service you asked for, and to schedule and carry out the work.</li>
        <li>To keep records of our jobs and to see which of our ads are working.</li>
      </ul>
      <p className="mt-2">We do not sell your information, and we do not share it with anyone for their own marketing.</p>

      <h2 className={heading}>Who handles it</h2>
      <p className="mt-2">
        Your information is stored with the service providers that run this system for us (website hosting and a database), and, when
        you reach us through an ad, it first passes through Meta (Facebook and Instagram). They handle it only to provide those
        services.
      </p>

      <h2 className={heading}>Texts, calls and email</h2>
      <p className="mt-2">
        If you ask us to stop contacting you, we stop. Reply STOP to any text from us to stop texts.
      </p>

      <h2 className={heading}>How long we keep it</h2>
      <p className="mt-2">We keep your information while we are working with you and afterwards for our business records, until you ask us to delete it.</p>

      <h2 className={heading}>Seeing, correcting or deleting your information</h2>
      <p className="mt-2">
        You can ask us for a copy of what we hold about you, ask us to correct it, or ask us to delete it.{" "}
        {reach ? `Contact ${name} at ${reach} and we will take care of it.` : `Contact ${name} the same way you first reached us and we will take care of it.`}
      </p>
    </>
  );
}
