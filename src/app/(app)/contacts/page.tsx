import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { formatPhone, listContacts, PAGE_SIZES } from "@/lib/contacts";
import { Icon } from "@/components/icons";
import { db } from "@/lib/db";
import { formatAgo, formatDate, formatTime, initials } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { SectionHeader } from "./section-header";

export const metadata: Metadata = { title: "Contacts" };

export default function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  return (
    <>
      <SectionHeader />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense
          fallback={<p className="text-sm text-muted">Loading contacts…</p>}
        >
          <ContactList searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? "";
const inputClass =
  "h-12 rounded-2xl md:rounded-md border border-line bg-background px-3 text-base outline-none md:h-9 md:text-sm focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

async function ContactList({
  searchParams,
}: Pick<PageProps<"/contacts">, "searchParams">) {
  const user = await requireUser();
  const params = await searchParams;
  const search = first(params.q);
  const { rows, total, page, pageSize } = await listContacts(
    db(),
    { userId: user.userId, locationId: user.locationId },
    {
      search,
      page: Number.parseInt(first(params.page), 10),
      pageSize: Number.parseInt(first(params.size), 10),
    },
  );
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const link = (target: number) =>
    `/contacts?${new URLSearchParams({ ...(search && { q: search }), size: String(pageSize), page: String(target) })}`;

  return (
    <section className="md:rounded-lg md:border md:border-line md:bg-background">
      <div className="flex flex-wrap items-center gap-3 pb-3 md:border-b md:border-line md:p-3">
        <span className="rounded-full bg-accent/10 px-3 py-1 text-xs font-semibold text-accent">
          {total} {total === 1 ? "Contact" : "Contacts"}
        </span>
        <form className="order-first flex w-full gap-2 md:order-none md:ml-auto md:w-auto" role="search">
          <input type="hidden" name="size" value={pageSize} />
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Search contacts"
            aria-label="Search contacts"
            className={`${inputClass} min-w-0 flex-1 md:w-56 md:flex-none`}
          />
          <button
            type="submit"
            className="h-12 rounded-2xl md:rounded-md border border-line bg-background px-3 text-sm font-medium md:h-9"
          >
            Search
          </button>
        </form>
        <Link
          href="/contacts/new"
          className="ml-auto flex h-12 items-center gap-1.5 rounded-2xl md:rounded-md bg-accent px-3 text-sm font-semibold text-on-accent md:ml-0 md:h-9"
        >
          <Icon name="plus" size={18} strokeWidth={2.4} className="md:hidden" />
          Add contact
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="p-10 text-center text-sm text-muted">
          {search
            ? "No contacts match that search."
            : "No contacts yet. Add one, or wait for the import."}
        </p>
      ) : (
        <>
          {/* On a phone: one row each, with the number a thumb-tap away from a call. */}
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-background md:hidden">
            {rows.map((contact) => (
              <li key={contact.id} className="flex items-center gap-2 pl-4 pr-3">
                <Link
                  href={`/contacts/${contact.id}`}
                  className="flex min-w-0 flex-1 items-center gap-3 py-3"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent/15 font-bold text-accent"
                  >
                    {initials(contact.name)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[17px] font-semibold">
                      {contact.name ?? "(no name)"}
                    </span>
                    <span className="block truncate text-sm text-muted tabular-nums">
                      {formatPhone(contact.phone) ||
                        contact.email ||
                        "No phone or email"}
                    </span>
                  </span>
                </Link>
                {contact.phone ? (
                  <Link
                    prefetch={false} href={`/conversations?contact=${contact.id}&view=text`}
                    aria-label={`Text ${contact.name ?? "this contact"}`}
                    className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface text-accent"
                  >
                    <Icon name="inbox" size={20} strokeWidth={2.2} />
                  </Link>
                ) : null}
                {contact.phone ? (
                  <a
                    href={`tel:${contact.phone}`}
                    aria-label={`Call ${contact.name ?? "this contact"}`}
                    className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-on-accent"
                  >
                    <Icon name="phone" size={20} strokeWidth={2.4} />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[56rem] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr className="border-b border-line">
                  {[
                    "Contact name",
                    "Phone",
                    "Email",
                    "Business name",
                    "Created",
                    "Last activity",
                    "Tags",
                    "DND",
                  ].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      className="whitespace-nowrap px-4 py-2.5 font-semibold"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((contact) => (
                  <tr
                    key={contact.id}
                    className="border-b border-line last:border-b-0 hover:bg-surface"
                  >
                    <td className="px-4 py-2">
                      <Link
                        href={`/contacts/${contact.id}`}
                        className="flex items-center gap-2 font-medium"
                      >
                        <span
                          aria-hidden="true"
                          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[0.65rem] font-semibold text-accent"
                        >
                          {initials(contact.name)}
                        </span>
                        <span className="max-w-48 truncate">
                          {contact.name ?? "(no name)"}
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums">
                      {formatPhone(contact.phone)}
                    </td>
                    <td className="max-w-56 truncate px-4 py-2">
                      {contact.email ?? ""}
                    </td>
                    <td className="max-w-40 truncate px-4 py-2">
                      {contact.companyName ?? ""}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums">
                      {formatDate(contact.dateAdded, user.timezone)}
                      <span className="block text-xs text-muted">
                        {formatTime(contact.dateAdded, user.timezone)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-muted">
                      {contact.lastActivity
                        ? formatAgo(contact.lastActivity)
                        : ""}
                    </td>
                    <td className="px-4 py-2">
                      <span className="flex items-center gap-1">
                        {contact.tags.slice(0, 1).map((tag) => (
                          <span
                            key={tag}
                            className="max-w-28 truncate rounded-full bg-surface px-2 py-0.5 text-xs"
                          >
                            {tag}
                          </span>
                        ))}
                        {contact.tags.length > 1 ? (
                          <span
                            title={contact.tags.slice(1).join(", ")}
                            className="rounded-full bg-surface px-2 py-0.5 text-xs"
                          >
                            +{contact.tags.length - 1}
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      {contact.dnd ? (
                        <span className="rounded bg-danger/10 px-2 py-0.5 text-xs text-danger">
                          On
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-3 text-sm text-muted md:border-t md:border-line md:p-3">
        <span>
          Page {page} of {pages}
        </span>
        <form className="ml-auto flex items-center gap-2">
          {search ? <input type="hidden" name="q" value={search} /> : null}
          <label className="flex items-center gap-2">
            <span className="sr-only">Rows per page</span>
            <select name="size" defaultValue={pageSize} className={inputClass}>
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="h-9 rounded-md border border-line px-3 font-medium text-foreground"
          >
            Show
          </button>
        </form>
        {page > 1 ? (
          <Link href={link(page - 1)} className="font-medium text-foreground">
            Prev
          </Link>
        ) : (
          <span className="opacity-50">Prev</span>
        )}
        {page < pages ? (
          <Link href={link(page + 1)} className="font-medium text-foreground">
            Next
          </Link>
        ) : (
          <span className="opacity-50">Next</span>
        )}
      </div>
    </section>
  );
}
