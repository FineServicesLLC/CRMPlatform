import type { Metadata } from "next";
import { Suspense } from "react";
import { CONTACTS_PAGE_SIZE, listContacts } from "@/lib/contacts";

export const metadata: Metadata = { title: "Contacts" };

export default function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold">Contacts</h1>
      <Suspense fallback={<p className="text-sm text-muted">Loading contacts…</p>}>
        <ContactList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

async function ContactList({ searchParams }: Pick<PageProps<"/contacts">, "searchParams">) {
  const params = await searchParams;
  const search = first(params.q);
  const page = Math.max(1, Number.parseInt(first(params.page), 10) || 1);
  const { rows, total } = await listContacts(search, page);
  const pages = Math.max(1, Math.ceil(total / CONTACTS_PAGE_SIZE));
  const link = (target: number) => `/contacts?${new URLSearchParams({ ...(search && { q: search }), page: String(target) })}`;

  return (
    <>
      <form className="mb-4 flex gap-2" role="search">
        <input
          type="search"
          name="q"
          defaultValue={search}
          placeholder="Search name, email, phone or company"
          aria-label="Search contacts"
          className="h-10 w-full max-w-md rounded-md border border-line bg-background px-3 text-base outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
        />
        <button type="submit" className="h-10 rounded-md border border-line px-4 text-sm font-medium">
          Search
        </button>
      </form>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line p-8 text-center text-sm text-muted">
          {search ? "No contacts match that search." : "No contacts yet. They will appear here after the import."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Phone</th>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 font-medium">Company</th>
                <th className="px-4 py-2.5 font-medium">Added</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((contact) => (
                <tr key={contact.id} className="border-t border-line">
                  <td className="px-4 py-2.5 font-medium">{contact.name ?? "(no name)"}</td>
                  <td className="px-4 py-2.5 tabular-nums">{contact.phone ?? ""}</td>
                  <td className="px-4 py-2.5">{contact.email ?? ""}</td>
                  <td className="px-4 py-2.5">{contact.companyName ?? ""}</td>
                  <td className="px-4 py-2.5 tabular-nums text-muted">
                    {contact.dateAdded.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 flex items-center gap-4 text-sm text-muted">
        <span>
          {total} {total === 1 ? "contact" : "contacts"}
        </span>
        {pages > 1 ? (
          <span className="flex items-center gap-3">
            {page > 1 ? <a href={link(page - 1)}>Previous</a> : null}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages ? <a href={link(page + 1)}>Next</a> : null}
          </span>
        ) : null}
      </div>
    </>
  );
}
