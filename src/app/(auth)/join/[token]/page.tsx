import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { socialSignInOptions } from "@/lib/social-sign-in";
import { findInvite } from "@/lib/team";
import { SocialSignIn } from "../../sign-in/social-sign-in";
import { JoinForm } from "./join-form";

export const metadata: Metadata = { title: "Join your team", robots: { index: false } };

export default function JoinPage({ params }: PageProps<"/join/[token]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
      <Gate params={params} />
    </Suspense>
  );
}

async function Gate({ params }: Pick<PageProps<"/join/[token]">, "params">) {
  await connection();
  const { token } = await params;
  const invite = await findInvite(db(), token);
  if (!invite) {
    if (await currentUser()) redirect("/dashboard");
    return (
      <>
        <h1 className="mb-3 text-xl font-semibold">This link does not work any more</h1>
        <p className="mb-5 text-sm text-muted">
          It may have been used already, or it ran out after 7 days. If you have signed in before, sign in as usual.
          Otherwise ask whoever added you for a new link.
        </p>
        <Link href="/sign-in" className="flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-on-accent">
          Go to sign in
        </Link>
      </>
    );
  }
  const first = invite.name.split(" ")[0] || invite.name;
  return (
    <>
      <h1 className="text-xl font-semibold">Welcome, {first}</h1>
      <p className="mb-6 mt-1 text-sm text-muted">
        You have been added to <strong className="text-foreground">{invite.businessName}</strong>. Choose how you will sign in
        as <strong className="text-foreground">{invite.email}</strong>.
      </p>
      <div className="flex flex-col gap-5">
        <SocialSignIn options={socialSignInOptions()} dividerLabel="or choose a password" />
        <JoinForm token={token} email={invite.email} />
      </div>
    </>
  );
}
