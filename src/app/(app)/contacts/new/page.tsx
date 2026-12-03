import type { Metadata } from "next";
import Link from "next/link";
import { createContactAction } from "../actions";
import { ContactForm } from "../contact-form";
import { SectionHeader } from "../section-header";

export const metadata: Metadata = { title: "Add contact" };

export default function NewContactPage() {
  return (
    <>
      <SectionHeader />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="mx-auto max-w-lg rounded-lg border border-line bg-background p-5">
          <Link href="/contacts" className="text-sm text-muted">
            ← Back to contacts
          </Link>
          <h2 className="mb-5 mt-2 text-base font-semibold">Add contact</h2>
          <ContactForm action={createContactAction} submitLabel="Save contact" />
        </section>
      </div>
    </>
  );
}
