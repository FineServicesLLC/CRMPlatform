import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { publicProfile } from "@/lib/business-profile";

export const metadata: Metadata = { title: "Pipeline HQ support" };

const heading = "mt-8 text-lg font-semibold";

/** Public: the support page linked from the App Store listing. */
export default function SupportPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-10 text-[15px] leading-7">
      <h1 className="text-2xl font-semibold">Pipeline HQ support</h1>
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Contact />
      </Suspense>

      <h2 className={heading}>Getting started</h2>
      <p className="mt-2">
        Sign in with Apple or Google. A new business is made for you, with a simple sales pipeline you can rename and change in
        Settings.
      </p>

      <h2 className={heading}>Adding your team</h2>
      <p className="mt-2">Admins add people in Settings, then Team. Each person gets a sign-in link that works for 7 days.</p>

      <h2 className={heading}>Forgot your password</h2>
      <p className="mt-2">If you sign in with Apple or Google, use the same button again; there is no separate password.</p>

      <h2 className={heading}>Deleting your account</h2>
      <p className="mt-2">
        In the app, go to More, then Account, then Delete account. See the{" "}
        <Link href="/app-privacy" className="underline">
          privacy policy
        </Link>{" "}
        for what is deleted.
      </p>
    </main>
  );
}

async function Contact() {
  await connection();
  const owner = await publicProfile();
  return (
    <p className="mt-6">
      Need help? {owner?.email ? <>Email <a href={`mailto:${owner.email}`} className="underline">{owner.email}</a></> : "Contact us"}
      {owner?.phone ? <> or call {owner.phone}</> : null}. We usually answer within one business day.
    </p>
  );
}
