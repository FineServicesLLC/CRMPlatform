import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { needsSetup } from "@/lib/accounts";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { SetupForm } from "./setup-form";

export const metadata: Metadata = { title: "Set up" };

export default function SetupPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Set up your account</h1>
      <p className="mb-6 mt-1 text-sm text-muted">
        This screen works once. After the first account exists, new people are added from inside the app.
      </p>
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <Gate />
      </Suspense>
    </>
  );
}

async function Gate() {
  await connection();
  if (!(await needsSetup())) redirect("/sign-in");
  return <SetupForm minPasswordLength={MIN_PASSWORD_LENGTH} />;
}
