import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { listContactOptions } from "@/lib/contacts";
import { db } from "@/lib/db";
import { formatAgo } from "@/lib/format";
import { formatSize, KINDS, listMedia, MAX_FILE_BYTES, MAX_TOTAL_BYTES } from "@/lib/media";
import { requireUser } from "@/lib/session";
import { CopyLink } from "../sites/copy-link";
import { deleteMediaAction, fileUnderContactAction, renameMediaAction, setPublicLinkAction } from "./actions";
import { Uploader } from "./uploader";

export const metadata: Metadata = { title: "Media Storage" };

export default function MediaPage({ searchParams }: PageProps<"/media">) {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Media Storage</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Shown searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass = "h-9 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground";
const small = "h-9 shrink-0 rounded-md border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent";

async function Shown({ searchParams }: Pick<PageProps<"/media">, "searchParams">) {
  const user = await requireUser();
  const asked = (await searchParams).contact;
  const contactId = typeof asked === "string" ? asked : "";
  const [{ files, usedBytes, count }, contacts] = await Promise.all([
    listMedia(db(), user, { contactId }),
    listContactOptions(db(), user),
  ]);
  const admin = user.role === "admin";
  const of = contacts.find((contact) => contact.id === contactId);
  const usedPercent = Math.min(100, Math.round((usedBytes / MAX_TOTAL_BYTES) * 100));

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section className="min-w-0" aria-label="Files">
        {of ? (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span>
              Files for{" "}
              <Link href={`/contacts/${of.id}`} className="font-semibold text-accent hover:underline">
                {of.label}
              </Link>
            </span>
            <Link href="/media" className="text-xs text-muted underline">
              Show all files
            </Link>
          </p>
        ) : null}
        {files.length ? (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-4">
            {files.map((file) => {
              const picture = file.contentType.startsWith("image/");
              return (
                <li key={file.id} className={`${card} flex min-w-0 flex-col overflow-hidden`}>
                  <a href={`/api/media/${file.id}`} target="_blank" rel="noreferrer" className="block aspect-[4/3] bg-surface" aria-label={`Open ${file.name}`}>
                    {picture ? (
                      // Served by this site to signed-in people only, so the plain tag is right here.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/media/${file.id}`} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-sm font-semibold text-muted">PDF</span>
                    )}
                  </a>
                  <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
                    <p className="truncate text-sm font-medium" title={file.name}>
                      {file.name}
                    </p>
                    <p className="text-xs text-muted">
                      {KINDS[file.contentType]?.label ?? "File"} · {formatSize(file.sizeBytes)} · {formatAgo(file.dateAdded)}
                    </p>
                    {file.contactId && !of ? (
                      <Link href={`/media?contact=${file.contactId}`} className="truncate text-xs text-accent hover:underline">
                        {file.contactName ?? "Contact"}
                      </Link>
                    ) : null}
                    {file.publicSlug ? <span className="w-fit rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-on-accent">Link is on</span> : null}
                    <details className="mt-auto pt-1 text-sm">
                      <summary className="cursor-pointer text-xs text-muted">Rename, share, more</summary>
                      <div className="mt-3 flex flex-col gap-3">
                        <form action={renameMediaAction} className="flex gap-2">
                          <input type="hidden" name="id" value={file.id} />
                          <input name="name" defaultValue={file.name} aria-label="File name" autoComplete="off" className={inputClass} />
                          <button type="submit" className={small}>
                            Rename
                          </button>
                        </form>
                        <form action={fileUnderContactAction} className="flex gap-2">
                          <input type="hidden" name="id" value={file.id} />
                          <select name="contactId" defaultValue={file.contactId ?? ""} aria-label="File under" className={inputClass}>
                            <option value="">No contact</option>
                            {contacts.map((contact) => (
                              <option key={contact.id} value={contact.id}>
                                {contact.label}
                              </option>
                            ))}
                          </select>
                          <button type="submit" className={small}>
                            File
                          </button>
                        </form>
                        {file.publicSlug ? <CopyLink path={`/m/${file.publicSlug}`} /> : null}
                        <form action={setPublicLinkAction}>
                          <input type="hidden" name="id" value={file.id} />
                          <input type="hidden" name="on" value={file.publicSlug ? "false" : "true"} />
                          <button type="submit" className={small}>
                            {file.publicSlug ? "Switch the link off" : "Make a link to send a customer"}
                          </button>
                          <p className="mt-1 text-xs text-muted">
                            {file.publicSlug ? "Anyone holding the link can open this file until you switch it off." : "Only your team can open this file right now."}
                          </p>
                        </form>
                        <div className="flex flex-wrap gap-2">
                          <a href={`/api/media/${file.id}?download`} className={`${small} flex items-center`}>
                            Download
                          </a>
                          {admin ? (
                            <form action={deleteMediaAction}>
                              <input type="hidden" name="id" value={file.id} />
                              <button type="submit" className="h-9 rounded-md border border-danger px-3 text-xs font-medium text-danger">
                                Delete for good
                              </button>
                            </form>
                          ) : null}
                        </div>
                      </div>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={`${card} p-10 text-center text-sm text-muted`}>
            {of ? "Nothing filed under this contact yet." : "No files yet. Add job photos, signed estimates or anything else you want to keep with your customers."}
          </p>
        )}
      </section>

      <aside className="flex flex-col gap-4">
        <section className={`${card} p-5`} aria-label="Add files">
          <h2 className="mb-3 text-base font-semibold">Add files</h2>
          <Uploader key={contactId} contacts={contacts} contactId={of ? of.id : ""} maxLabel={formatSize(MAX_FILE_BYTES)} />
        </section>
        <section className={`${card} p-5`} aria-label="Storage used">
          <h2 className="text-sm font-semibold">Storage</h2>
          <p className="mt-1 text-sm text-muted">
            {count} {count === 1 ? "file" : "files"} · {formatSize(usedBytes)} of {formatSize(MAX_TOTAL_BYTES)} used
          </p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface" role="img" aria-label={`${usedPercent}% of storage used`}>
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(usedBytes ? 2 : 0, usedPercent)}%` }} />
          </div>
        </section>
      </aside>
    </div>
  );
}
