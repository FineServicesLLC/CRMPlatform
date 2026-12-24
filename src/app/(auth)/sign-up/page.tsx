import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { currentUser } from "@/lib/session";
import { socialSignInOptions } from "@/lib/social-sign-in";
import { SocialSignIn } from "../sign-in/social-sign-in";

export const metadata: Metadata = { title: "Create your account" };

/**
 * Also opens inside the iPhone app, where the app is free and sells nothing, so
 * it says "account" here. The landing page (web only) says "free trial".
 */
export default function SignUpPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Create your account</h1>
      <p className="mb-6 mt-1 text-sm text-muted">
        Use Apple or Google. You get your own business to set up your way. No card needed.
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
