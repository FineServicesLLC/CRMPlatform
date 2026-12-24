import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { needsSetup } from "@/lib/accounts";
import { currentUser } from "@/lib/session";
import { socialSignInOptions } from "@/lib/social-sign-in";
import { SignInForm } from "./sign-in-form";
import { SocialSignIn } from "./social-sign-in";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <>
      <h1 className="mb-6 text-xl font-semibold">Sign in</h1>
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <Gate searchParams={searchParams} />
      </Suspense>
      <p className="mt-6 text-center text-sm text-muted">
        New to Pipeline HQ?{" "}
        <Link href="/sign-up" className="font-medium text-accent">
          Create an account
        </Link>
      </p>
    </>
  );
}

async function Gate({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  await connection();
  if (await needsSetup()) redirect("/setup");
  if (await currentUser()) redirect("/dashboard");
  return (
    <div className="flex flex-col gap-5">
      {(await searchParams).deleted ? (
        <p role="status" className="rounded-md bg-surface px-3 py-2 text-sm">
          Your account was deleted.
        </p>
      ) : null}
      <SocialSignIn options={socialSignInOptions()} />
      <SignInForm />
    </div>
  );
}
