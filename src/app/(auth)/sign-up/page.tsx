import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { currentUser } from "@/lib/session";
import { socialSignInOptions } from "@/lib/social-sign-in";
import { SocialSignIn } from "../sign-in/social-sign-in";

export const metadata: Metadata = { title: "Start free trial" };

export default function SignUpPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Start your free trial</h1>
      <p className="mb-6 mt-1 text-sm text-muted">
        Create your account with Apple or Google. You get your own business to set up your way. No card needed.
      </p>
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <Gate />
      </Suspense>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/sign-in" className="font-medium text-accent">
          Sign in
        </Link>
      </p>
    </>
  );
}

async function Gate() {
  await connection();
  if (await currentUser()) redirect("/dashboard");
  return <SocialSignIn options={socialSignInOptions()} verb="Continue" dividerLabel={null} />;
}
