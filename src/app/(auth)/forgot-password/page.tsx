import type { Metadata } from "next";
import Link from "next/link";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Reset your password</h1>
      <p className="mb-6 mt-1 text-sm text-muted">Enter the email you sign in with. We&apos;ll send a link to choose a new password.</p>
      <ForgotForm />
      <p className="mt-6 text-center text-sm text-muted">
        <Link href="/sign-in" className="font-medium text-accent">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
