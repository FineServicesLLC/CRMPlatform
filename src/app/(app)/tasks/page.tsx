import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { contactChoices, listAllTasks, type TaskFilter } from "@/lib/tasks";
import { deleteTaskAction, setTaskCompletedAction } from "../contacts/actions";
import { SectionHeader } from "../contacts/section-header";
import { createTaskAction } from "./actions";

export const metadata: Metadata = { title: "Tasks" };

export default function TasksPage({ searchParams }: PageProps<"/tasks">) {
  return (
    <>
      <SectionHeader active="Tasks" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading tasks…</p>}>
          <TaskList searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const inputClass =
  "h-9 min-w-0 rounded-md border border-line bg-background px-3 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

const FILTERS: { key: TaskFilter; label: string }[] = [
  { key: "open", label: "To do" },
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Due today" },
  { key: "done", label: "Done" },
];

const EMPTY: Record<TaskFilter, string> = {
  open: "Nothing to do. Add a task above when something needs a follow-up.",
  overdue: "Nothing is overdue.",
  today: "Nothing is due today.",
  done: "No finished tasks yet.",
  all: "No tasks yet.",
};

async function TaskList({ searchParams }: Pick<PageProps<"/tasks">, "searchParams">) {
  const user = await requireUser();
  const params = await searchParams;
  const actor = { userId: user.userId, locationId: user.locationId };
  const search = first(params.q);
  const now = new Date();
  const [{ rows, counts, filter }, choices] = await Promise.all([
    listAllTasks(db(), actor, { filter: first(params.show), search, timeZone: user.timezone, now }),
    contactChoices(db(), actor),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-lg border border-line bg-background p-4" aria-label="Add a task">
        <ActionForm action={createTaskAction} submitLabel="Add task" className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-48 flex-[2] flex-col gap-1 text-xs text-muted">
            What needs doing
            <input name="title" placeholder="Call back about the garage quote" autoComplete="off" className={`${inputClass} text-foreground`} />
          </label>
          <label className="flex min-w-44 flex-1 flex-col gap-1 text-xs text-muted">
            Due
            <input name="dueDate" type="datetime-local" className={`${inputClass} text-foreground`} />
          </label>
          <label className="flex min-w-44 flex-1 flex-col gap-1 text-xs text-muted">
            Contact (optional)
            <select name="contactId" defaultValue="" className={`${inputClass} text-foreground`}>
              <option value="">No contact</option>
              {choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
        </ActionForm>
      </section>

      <section className="rounded-lg border border-line bg-background">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          {FILTERS.map((item) => {
            const active = item.key === filter;
            const count = counts[item.key as keyof typeof counts];
            return (
              <Link
                key={item.key}
                href={`/tasks?${new URLSearchParams({ show: item.key, ...(search && { q: search }) })}`}
                aria-current={active ? "page" : undefined}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  active
                    ? "bg-accent text-on-accent"
                    : item.key === "overdue" && count
                      ? "bg-danger/10 text-danger"
                      : "bg-surface text-muted hover:text-foreground"
                }`}
              >
                {item.label} · {count}
              </Link>
            );
          })}
          <form className="ml-auto flex min-w-0 gap-2" role="search">
            <input type="hidden" name="show" value={filter} />
            <input
              type="search"
              name="q"
              defaultValue={search}
              placeholder="Search tasks"
              aria-label="Search tasks"
              className={`${inputClass} w-44`}
            />
            <button type="submit" className="h-9 rounded-md border border-line px-3 text-sm font-medium">
              Search
            </button>
          </form>
        </div>

        {rows.length ? (
          <ul className="divide-y divide-line">
            {rows.map((task) => {
              const overdue = !task.completed && task.dueDate !== null && task.dueDate < now;
              return (
                <li key={task.id} className="flex items-start gap-3 px-3 py-3 text-sm">
                  <form action={setTaskCompletedAction}>
                    <input type="hidden" name="taskId" value={task.id} />
                    <input type="hidden" name="completed" value={task.completed ? "false" : "true"} />
                    <button
                      type="submit"
                      aria-label={task.completed ? `Mark "${task.title}" not done` : `Mark "${task.title}" done`}
                      className={`mt-0.5 flex h-6 w-6 items-center justify-center rounded border text-xs font-bold ${
                        task.completed ? "border-accent bg-accent text-on-accent" : "border-line bg-background text-transparent hover:border-accent"
                      }`}
                    >
                      ✓
                    </button>
                  </form>
                  <div className="min-w-0 flex-1">
                    <p className={`break-words font-medium ${task.completed ? "text-muted line-through" : ""}`}>{task.title}</p>
                    {task.body ? <p className="break-words text-muted">{task.body}</p> : null}
                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                      {task.contactId ? (
                        <Link href={`/contacts/${task.contactId}?panel=tasks`} className="font-medium text-accent hover:underline">
                          {task.contactName ?? "Contact"}
                        </Link>
                      ) : null}
                      {task.dueDate ? (
                        <span className={overdue ? "font-semibold text-danger" : ""}>
                          {overdue ? "Overdue: " : "Due "}
                          {formatDateTime(task.dueDate, user.timezone)}
                        </span>
                      ) : (
                        <span>No due date</span>
                      )}
                    </p>
                  </div>
                  <form action={deleteTaskAction}>
                    <input type="hidden" name="taskId" value={task.id} />
                    <button type="submit" className="text-xs text-muted hover:text-danger">
                      Delete
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="p-8 text-center text-sm text-muted">{search ? "No tasks match that search." : EMPTY[filter]}</p>
        )}
      </section>
    </div>
  );
}
