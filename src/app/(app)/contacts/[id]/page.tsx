import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import * as contacts from "@/lib/contacts";
import { getContactValues, listFields } from "@/lib/custom-fields";
import { db } from "@/lib/db";
import { formatDateTime, initials } from "@/lib/format";
import { requireUser } from "@/lib/session";
import {
  addNoteAction,
  addTagAction,
  addTaskAction,
  deleteContactAction,
  deleteNoteAction,
  deleteTaskAction,
  removeTagAction,
  setDndAction,
  setTaskCompletedAction,
  updateContactAction,
} from "../actions";
import { ContactForm } from "../contact-form";
import { CustomFieldsForm } from "../custom-fields-form";
import { SectionHeader } from "../section-header";
import { SmallForm } from "../small-form";

export const metadata: Metadata = { title: "Contact" };

const PANELS = ["activity", "notes", "tasks"] as const;
type Panel = (typeof PANELS)[number];
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const inputClass =
  "h-9 min-w-0 flex-1 rounded-md border border-line bg-background px-3 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const card = "rounded-lg border border-line bg-background";
const contactButton =
  "flex h-10 items-center rounded-md border border-line px-4 text-sm font-semibold text-accent hover:bg-surface";

export default function ContactPage(props: PageProps<"/contacts/[id]">) {
  return (
    <>
      <SectionHeader />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading contact…</p>}>
          <ContactView {...props} />
        </Suspense>
      </div>
    </>
  );
}

async function ContactView({ params, searchParams }: PageProps<"/contacts/[id]">) {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const { id } = await params;
  const contact = await contacts.getContact(db(), actor, id);
  if (!contact) notFound();

  const [fields, values] = await Promise.all([
    listFields(db(), actor, "contact"),
    getContactValues(db(), actor, contact.id),
  ]);

  const asked = first((await searchParams).panel);
  const panel: Panel = (PANELS as readonly string[]).includes(asked) ? (asked as Panel) : "activity";

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[20rem_minmax(0,1fr)_22rem]">
      <section className={`${card} p-4`} aria-label="Contact details">
        <Link href="/contacts" className="text-sm text-muted">
          ← Contact details
        </Link>
        <div className="mt-3 flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold text-accent"
          >
            {initials(contact.name)}
          </span>
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{contact.name ?? "(no name)"}</h2>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {contact.phone ? (
            <a href={`tel:${contact.phone}`} className={contactButton}>
              Call
            </a>
          ) : null}
          {contact.phone ? (
            <Link prefetch={false} href={`/conversations?contact=${contact.id}&view=text`} className={contactButton}>
              Text
            </Link>
          ) : null}
          {contact.email ? (
            <Link prefetch={false} href={`/conversations?contact=${contact.id}&view=email`} className={contactButton}>
              Email
            </Link>
          ) : null}
          <Link prefetch={false} href={`/conversations?contact=${contact.id}&view=all`} className={contactButton}>
            Notes and history
          </Link>
        </div>

        <h3 className="mb-2 mt-5 text-xs font-semibold text-muted">Tags ({contact.tags.length})</h3>
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {contact.tags.map((tag) => (
            <li key={tag} className="flex items-center gap-1 rounded-full bg-surface py-0.5 pl-2.5 pr-1 text-xs">
              {tag}
              <form action={removeTagAction}>
                <input type="hidden" name="id" value={contact.id} />
                <input type="hidden" name="tag" value={tag} />
                <button type="submit" aria-label={`Remove tag ${tag}`} className="rounded-full px-1 text-muted hover:text-danger">
                  ×
                </button>
              </form>
            </li>
          ))}
        </ul>
        <SmallForm action={addTagAction} contactId={contact.id} submitLabel="Add" className="flex flex-wrap gap-2">
          <input name="tag" aria-label="New tag" placeholder="Add a tag" autoComplete="off" className={inputClass} />
        </SmallForm>

        <form action={setDndAction} className="mt-5 flex items-center justify-between gap-3 rounded-md bg-surface p-3">
          <input type="hidden" name="id" value={contact.id} />
          <input type="hidden" name="dnd" value={contact.dnd ? "off" : "on"} />
          <span className="text-sm">
            <span className="font-medium">DND</span>{" "}
            <span className="text-muted">{contact.dnd ? "is on: no messages or calls go out" : "is off"}</span>
          </span>
          <button type="submit" className="h-8 shrink-0 rounded-md border border-line bg-background px-3 text-xs font-medium">
            {contact.dnd ? "Turn off" : "Turn on"}
          </button>
        </form>

        <Link
          href={`/calendars/new?contact=${contact.id}`}
          className="mt-3 flex h-9 items-center justify-center rounded-md border border-line text-sm font-medium hover:border-accent hover:text-accent"
        >
          Book an appointment
        </Link>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Link
            href={`/payments?contact=${contact.id}`}
            className="flex h-9 items-center justify-center rounded-md border border-line px-2 text-center text-sm font-medium hover:border-accent hover:text-accent"
          >
            Estimate or invoice
          </Link>
          <Link
            href={`/media?contact=${contact.id}`}
            className="flex h-9 items-center justify-center rounded-md border border-line px-2 text-center text-sm font-medium hover:border-accent hover:text-accent"
          >
            Photos and files
          </Link>
        </div>

        <h3 className="mb-3 mt-6 text-xs font-semibold text-muted">Contact</h3>
        <ContactForm
          action={updateContactAction}
          contactId={contact.id}
          submitLabel="Save"
          initial={{
            firstName: contact.firstName ?? "",
            lastName: contact.lastName ?? "",
            email: contact.email ?? "",
            phone: contacts.formatPhone(contact.phone),
            companyName: contact.companyName ?? "",
            type: contact.type,
            source: contact.source ?? "",
            dateOfBirth: contact.dateOfBirth ?? "",
            address1: contact.address1 ?? "",
            city: contact.city ?? "",
            state: contact.state ?? "",
            postalCode: contact.postalCode ?? "",
            country: contact.country ?? "",
            website: contact.website ?? "",
            timezone: contact.timezone ?? "",
          }}
        />

        {fields.length ? <CustomFieldsForm contactId={contact.id} fields={fields} values={values} /> : null}

        <details className="mt-4 border-t border-line pt-4 text-sm">
          <summary className="cursor-pointer text-muted">Delete this contact</summary>
          <form action={deleteContactAction} className="mt-3">
            <input type="hidden" name="id" value={contact.id} />
            <p className="mb-3 text-muted">It disappears from every screen. Its history is kept so it can be restored.</p>
            <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
              Delete contact
            </button>
          </form>
        </details>
      </section>

      <section className={`${card} flex min-h-64 flex-col`} aria-label="Conversations">
        <h3 className="border-b border-line px-4 py-3 text-sm font-semibold text-accent">Conversations</h3>
        <p className="m-auto max-w-xs p-6 text-center text-sm text-muted">
          Texts, emails and calls with {contact.firstName ?? "this contact"} will show here once the inbox is built.
        </p>
      </section>

      <section className={card} aria-label="Activity, notes and tasks">
        <nav className="flex gap-4 border-b border-line px-4 text-sm" aria-label="Side panel">
          {PANELS.map((name) => (
            <Link
              key={name}
              href={`/contacts/${contact.id}?panel=${name}`}
              aria-current={name === panel ? "page" : undefined}
              className={`py-3 capitalize ${name === panel ? "border-b-2 border-accent font-medium text-accent" : "text-muted"}`}
            >
              {name}
            </Link>
          ))}
        </nav>
        <div className="p-4">
          {panel === "activity" ? <ActivityPanel contactId={contact.id} actor={actor} timezone={user.timezone} /> : null}
          {panel === "notes" ? <NotesPanel contactId={contact.id} actor={actor} timezone={user.timezone} /> : null}
          {panel === "tasks" ? <TasksPanel contactId={contact.id} actor={actor} timezone={user.timezone} /> : null}
        </div>
      </section>
    </div>
  );
}

type PanelProps = { contactId: string; actor: contacts.Actor; timezone: string };
const empty = "py-6 text-center text-sm text-muted";

async function ActivityPanel({ contactId, actor, timezone }: PanelProps) {
  const activity = await contacts.listActivity(db(), actor, contactId);
  if (!activity.length) return <p className={empty}>Nothing has happened yet.</p>;
  return (
    <ol className="flex flex-col gap-4 border-l border-line pl-4">
      {activity.map((entry) => (
        <li key={entry.id} className="text-sm">
          <p className="font-medium">{entry.label}</p>
          {entry.detail ? <p className="text-muted">{entry.detail}</p> : null}
          <p className="text-xs text-muted">
            {formatDateTime(entry.at, timezone)}
            {entry.by ? ` · ${entry.by}` : ""}
          </p>
        </li>
      ))}
    </ol>
  );
}

async function NotesPanel({ contactId, actor, timezone }: PanelProps) {
  const notes = await contacts.listNotes(db(), actor, contactId);
  return (
    <>
      <SmallForm action={addNoteAction} contactId={contactId} submitLabel="Add note" className="mb-4 flex flex-col items-start gap-2">
        <textarea
          name="body"
          aria-label="New note"
          placeholder="Write a note"
          rows={3}
          className="w-full rounded-md border border-line bg-background p-3 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
        />
      </SmallForm>
      {notes.length ? (
        <ul className="flex flex-col gap-3">
          {notes.map((note) => (
            <li key={note.id} className="rounded-md bg-surface p-3 text-sm">
              <p className="whitespace-pre-wrap break-words">{note.body}</p>
              <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                <span>
                  {formatDateTime(note.dateAdded, timezone)}
                  {note.author ? ` · ${note.author}` : ""}
                </span>
                <form action={deleteNoteAction}>
                  <input type="hidden" name="noteId" value={note.id} />
                  <button type="submit" className="hover:text-danger">
                    Delete
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className={empty}>No notes yet.</p>
      )}
    </>
  );
}

async function TasksPanel({ contactId, actor, timezone }: PanelProps) {
  const tasks = await contacts.listTasks(db(), actor, contactId);
  return (
    <>
      <SmallForm action={addTaskAction} contactId={contactId} submitLabel="Add task" className="mb-4 flex flex-col items-start gap-2">
        <input name="title" aria-label="Task title" placeholder="Task title" autoComplete="off" className={`${inputClass} w-full flex-none`} />
        <input name="body" aria-label="Task description" placeholder="Description (optional)" autoComplete="off" className={`${inputClass} w-full flex-none`} />
        <label className="flex w-full flex-col gap-1 text-xs text-muted">
          Due
          <input name="dueDate" type="datetime-local" className={`${inputClass} w-full flex-none text-foreground`} />
        </label>
      </SmallForm>
      {tasks.length ? (
        <ul className="flex flex-col gap-3">
          {tasks.map((task) => (
            <li key={task.id} className="flex items-start gap-3 rounded-md bg-surface p-3 text-sm">
              <form action={setTaskCompletedAction}>
                <input type="hidden" name="taskId" value={task.id} />
                <input type="hidden" name="completed" value={String(!task.completed)} />
                <button
                  type="submit"
                  aria-label={task.completed ? `Mark "${task.title}" not done` : `Mark "${task.title}" done`}
                  className={`mt-0.5 flex size-5 items-center justify-center rounded border text-xs ${
                    task.completed ? "border-accent bg-accent text-on-accent" : "border-line bg-background"
                  }`}
                >
                  {task.completed ? "✓" : ""}
                </button>
              </form>
              <div className="min-w-0 flex-1">
                <p className={`break-words font-medium ${task.completed ? "text-muted line-through" : ""}`}>{task.title}</p>
                {task.body ? <p className="break-words text-muted">{task.body}</p> : null}
                {task.dueDate ? <p className="text-xs text-muted">Due {formatDateTime(task.dueDate, timezone)}</p> : null}
              </div>
              <form action={deleteTaskAction}>
                <input type="hidden" name="taskId" value={task.id} />
                <button type="submit" className="text-xs text-muted hover:text-danger">
                  Delete
                </button>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p className={empty}>No tasks yet.</p>
      )}
    </>
  );
}
