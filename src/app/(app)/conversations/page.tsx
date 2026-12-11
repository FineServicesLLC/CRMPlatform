import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { agentStatus } from "@/lib/agents";
import { formatPhone, listContactOptions } from "@/lib/contacts";
import * as inbox from "@/lib/conversations";
import { db } from "@/lib/db";
import { formatAgo, formatDate, formatTime, initials } from "@/lib/format";
import { channelsOn, type ChannelsOn } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import { markUnreadAction, openConversationAction, setStarredAction } from "./actions";
import { Composer } from "./composer";
import { ThreadView } from "./thread-view";

export const metadata: Metadata = { title: "Conversations" };

const FILTERS: { key: inbox.ConversationFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "starred", label: "Starred" },
];
type View = "text" | "email" | "all";
const VIEWS: { key: View; label: string }[] = [
  { key: "text", label: "Text" },
  { key: "email", label: "Email" },
  { key: "all", label: "All" },
];
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const inputClass =
  "h-12 min-w-0 rounded-2xl md:rounded-md border border-line bg-background px-3 text-base outline-none md:h-9 md:text-sm focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const smallButton = "h-8 rounded-md border border-line px-3 text-xs font-medium hover:bg-surface";

export default function ConversationsPage({ searchParams }: PageProps<"/conversations">) {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-4">
        <h1 className="text-lg font-semibold">Conversations</h1>
      </header>
      <Suspense fallback={<p className="p-6 text-sm text-muted">Loading conversations…</p>}>
        <Inbox searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Inbox({ searchParams }: Pick<PageProps<"/conversations">, "searchParams">) {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const params = await searchParams;
  const asked = first(params.filter);
  const filter = FILTERS.find((item) => item.key === asked)?.key ?? "all";
  const search = first(params.q);
  const chosenId = first(params.c);
  const askedView = first(params.view);

  // "Text" and "Email" buttons elsewhere point here with the contact; the
  // thread is found (or started) and opened on the tab they asked for.
  const contactId = first(params.contact);
  if (contactId) {
    let id = "";
    try {
      id = await inbox.openConversation(db(), actor, contactId);
    } catch (error) {
      if (!(error instanceof inbox.ConversationError)) throw error;
    }
    redirect(id ? `/conversations?c=${id}${VIEWS.some((item) => item.key === askedView) ? `&view=${askedView}` : ""}` : "/conversations");
  }

  const [threads, chosen, contacts, channels, agents] = await Promise.all([
    inbox.listConversations(db(), actor, { filter, search }),
    chosenId ? inbox.getConversation(db(), actor, chosenId) : null,
    listContactOptions(db(), actor),
    channelsOn(db(), user.locationId),
    agentStatus(db(), actor),
  ]);
  // The agent's name, only when its Suggest a reply button would really work.
  const agent = agents.pro && agents.main && agents.connected.includes(agents.main.provider) ? agents.main.name : undefined;
  // A thread opens on texts when texting is connected, and on email when it is not.
  const view: View = VIEWS.find((item) => item.key === askedView)?.key ?? (channels.sms ? "text" : "email");
  const messages = chosen
    ? await inbox.listMessages(db(), actor, chosen.id, 200, view === "text" ? "SMS" : view === "email" ? "Email" : undefined)
    : [];

  const link = (changes: Record<string, string>) => {
    const query = new URLSearchParams({ filter, q: search, c: chosen?.id ?? "", view: askedView ? view : "", ...changes });
    for (const [key, value] of [...query]) if (!value || (key === "filter" && value === "all")) query.delete(key);
    const text = query.toString();
    return text ? `/conversations?${text}` : "/conversations";
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <section
        aria-label="Conversation list"
        className={`min-h-0 shrink-0 flex-col border-line md:flex md:w-80 md:border-r md:bg-background ${chosen ? "hidden" : "flex"}`}
      >
        <div className="mx-4 flex rounded-md bg-line/80 p-0.5 text-sm md:mx-0 md:gap-4 md:rounded-none md:border-b md:border-line md:bg-transparent md:p-0 md:px-4 md:pt-3">
          {FILTERS.map((item) => (
            <Link
              key={item.key}
              href={link({ filter: item.key })}
              aria-current={filter === item.key ? "page" : undefined}
              className={`flex-1 rounded-[8px] py-1.5 text-center md:flex-none md:rounded-none md:py-0 md:pb-2 ${filter === item.key ? "bg-background font-semibold shadow-sm md:border-b-2 md:border-accent md:bg-transparent md:font-medium md:text-accent md:shadow-none" : "text-foreground hover:text-foreground md:text-muted"}`}
            >
              {item.label}
            </Link>
          ))}
        </div>
        <form className="flex gap-2 px-4 pt-3 md:border-b md:border-line md:p-3">
          {filter !== "all" ? <input type="hidden" name="filter" value={filter} /> : null}
          <input type="search" name="q" defaultValue={search} placeholder="Search name, number or message" aria-label="Search conversations" className={`${inputClass} flex-1`} />
          <button type="submit" className="hidden h-9 rounded-md border border-line px-3 text-sm font-medium md:block">
            Find
          </button>
        </form>
        <form action={openConversationAction} className="flex gap-2 px-4 pt-3 md:border-b md:border-line md:p-3">
          <select name="contactId" required defaultValue="" aria-label="Start a conversation with" className={`${inputClass} flex-1`}>
            <option value="" disabled>
              Start a conversation with…
            </option>
            {contacts.map((contact) => (
              <option key={contact.id} value={contact.id}>
                {contact.label}
              </option>
            ))}
          </select>
          <button type="submit" className="h-12 rounded-2xl md:rounded-md bg-accent px-4 text-sm font-semibold text-on-accent md:h-9 md:px-3">
            Open
          </button>
        </form>
        <ul className="mx-4 mt-4 min-h-0 overflow-hidden rounded-xl border border-line bg-background [&>li:last-child>a]:border-b-0 md:mx-0 md:mt-0 md:flex-1 md:overflow-y-auto md:rounded-none">
          {threads.length === 0 ? (
            <li className="p-6 text-center text-sm text-muted">
              {search || filter !== "all" ? "Nothing matches." : "No conversations yet. Pick a contact above to start one."}
            </li>
          ) : null}
          {threads.map((thread) => (
            <li key={thread.id}>
              <Link
                href={link({ c: thread.id })}
                aria-current={chosen?.id === thread.id ? "true" : undefined}
                className={`flex gap-3 border-b border-line px-4 py-3 ${chosen?.id === thread.id || thread.unreadCount ? "bg-accent/10 md:bg-transparent" : "hover:bg-surface"} ${chosen?.id === thread.id ? "md:bg-accent/10" : ""}`}
              >
                <span aria-hidden="true" className={`relative flex size-12 shrink-0 items-center justify-center rounded-2xl font-bold md:size-9 ${thread.unreadCount ? "bg-accent text-on-accent md:bg-accent/15 md:text-accent" : "bg-accent/15 text-accent"} md:rounded-full md:text-xs`}>
                  {initials(thread.contactName)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className={`min-w-0 flex-1 truncate text-[17px] md:text-sm ${thread.unreadCount ? "font-semibold" : "font-medium"}`}>
                      {thread.starred ? <span aria-label="Starred">★ </span> : null}
                      {thread.contactName === thread.phone ? formatPhone(thread.phone) : thread.contactName}
                    </span>
                    {thread.lastMessageAt ? <span className="shrink-0 text-sm text-muted md:text-xs">{formatAgo(thread.lastMessageAt)}</span> : null}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`min-w-0 flex-1 truncate text-sm md:text-xs ${thread.unreadCount ? "text-foreground" : "text-muted"}`}>
                      {thread.lastMessageBody
                        ? `${thread.lastMessageDirection === "outbound" ? "You: " : ""}${thread.lastMessageBody}`
                        : "No messages yet"}
                    </span>
                    {thread.unreadCount ? (
                      <span className="shrink-0 rounded-full bg-accent px-1.5 text-[11px] font-semibold text-on-accent" aria-label={`${thread.unreadCount} unread`}>
                        {thread.unreadCount}
                      </span>
                    ) : null}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {chosen ? (
        <Thread
          chosen={chosen}
          messages={messages}
          timeZone={user.timezone}
          backHref={link({ c: "", view: "" })}
          view={view}
          viewHref={(key) => link({ view: key })}
          channels={channels}
          agent={agent}
          admin={user.role === "admin"}
        />
      ) : (
        <div className="hidden flex-1 items-center justify-center bg-surface p-10 text-sm text-muted md:flex">
          {chosenId ? "That conversation was not found." : "Pick a conversation on the left to read it."}
        </div>
      )}
    </div>
  );
}

const KIND: Record<string, string> = {
  TYPE_SMS: "Text",
  TYPE_EMAIL: "Email",
  TYPE_CALL: "Call",
  TYPE_INTERNAL_COMMENT: "Team note",
};
const STATUS: Record<string, string> = {
  pending: "Sending",
  queued: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  opened: "Opened",
  clicked: "Opened",
  read: "Read",
  failed: "Not delivered",
  undelivered: "Not delivered",
  opt_out: "Opted out",
};

const EMPTY: Record<View, string> = {
  text: "No texts with this person yet.",
  email: "No emails with this person yet.",
  all: "Nothing here yet.",
};

function Thread({
  chosen,
  messages,
  timeZone,
  backHref,
  view,
  viewHref,
  channels,
  admin,
  agent,
}: {
  chosen: inbox.Conversation;
  messages: inbox.Message[];
  timeZone: string;
  backHref: string;
  view: View;
  viewHref: (view: View) => string;
  channels: ChannelsOn;
  admin: boolean;
  agent?: string;
}) {
  // Why this tab's box cannot be used for this person, when it cannot.
  const refusal = (channel: inbox.Channel, address: string | null, noun: string, missing: string) =>
    chosen.dnd
      ? "This contact is on do not disturb."
      : chosen.blocked.includes(channel)
        ? `This contact has opted out of ${noun}.`
        : !address
          ? missing
          : undefined;
  const textRefusal = refusal("SMS", chosen.phone, "texts", "This contact has no phone number. Add one on their contact page to text them.");
  const emailRefusal = !channels.email
    ? `Email sending is not connected yet.${admin ? " Connect it in Settings, Texting and email." : " An admin can connect it in Settings."}`
    : refusal("Email", chosen.email, "emails", "This contact has no email address. Add one on their contact page to email them.");

  const days = messages.map((message) => formatDate(message.at, timeZone));
  return (
    <section aria-label={`Conversation with ${chosen.contactName}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-background px-4 py-3">
        <Link href={backHref} className="text-sm text-muted md:hidden">
          ← All
        </Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">
            <Link href={`/contacts/${chosen.contactId}`} className="hover:text-accent">
              {chosen.contactName === chosen.phone ? formatPhone(chosen.phone) : chosen.contactName}
            </Link>
          </h2>
          <p className="truncate text-xs text-muted">
            {[formatPhone(chosen.phone), chosen.email].filter(Boolean).join(" · ") || "No phone or email on file"}
            {chosen.dnd ? " · Do not disturb" : ""}
          </p>
        </div>
        <form action={setStarredAction}>
          <input type="hidden" name="id" value={chosen.id} />
          <input type="hidden" name="starred" value={String(!chosen.starred)} />
          <button type="submit" className={smallButton}>
            {chosen.starred ? "★ Starred" : "☆ Star"}
          </button>
        </form>
        <form action={markUnreadAction}>
          <input type="hidden" name="id" value={chosen.id} />
          <button type="submit" className={smallButton}>
            Mark unread
          </button>
        </form>
      </div>

      <nav aria-label="Kind of message" className="flex gap-1 border-b border-line bg-background px-3 py-2 text-sm">
        {VIEWS.map((item) => (
          <Link
            key={item.key}
            href={viewHref(item.key)}
            aria-current={view === item.key ? "page" : undefined}
            className={`rounded-md px-4 py-1.5 font-medium ${view === item.key ? "bg-accent/10 text-accent" : "text-muted hover:text-foreground"}`}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <ThreadView conversationId={chosen.id} unread={chosen.unreadCount > 0} messageCount={messages.length}>
        {messages.length === 0 ? <p className="py-10 text-center text-sm text-muted">{EMPTY[view]}</p> : null}
        <ol className="flex flex-col gap-3">
          {messages.map((message, index) => {
            const day = days[index];
            const showDay = day !== days[index - 1];
            const internal = message.type === "TYPE_INTERNAL_COMMENT";
            const outbound = message.direction === "outbound";
            const failed = message.status === "failed" || message.status === "undelivered";
            return (
              <li key={message.id} className="flex flex-col gap-3">
                {showDay ? <p className="text-center text-xs text-muted">{day}</p> : null}
                <div className={`flex max-w-[80%] flex-col gap-1 ${internal ? "self-center" : outbound ? "self-end items-end" : "self-start"}`}>
                  <div
                    className={`whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm ${
                      internal
                        ? "border border-amber-500/30 bg-amber-400/15"
                        : outbound
                          ? "bg-accent text-on-accent"
                          : "border border-line bg-background"
                    }`}
                  >
                    {message.subject ? <p className="mb-1 font-semibold">{message.subject}</p> : null}
                    {message.body}
                  </div>
                  <p className={`text-[11px] ${failed ? "text-danger" : "text-muted"}`}>
                    {[
                      KIND[message.type] ?? "Message",
                      outbound ? message.author : null,
                      formatTime(message.at, timeZone),
                      internal || !outbound ? null : (STATUS[message.status] ?? message.status),
                      failed ? message.error : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </ThreadView>

      {view === "text" && !channels.sms ? (
        <div className="border-t border-line bg-background p-4">
          <p className="text-sm font-semibold">Texting is not connected yet.</p>
          <p className="mt-1 text-sm text-muted">
            Connect your Quo number and you can text this person, and get their replies, right here.
          </p>
          {admin ? (
            <Link
              href="/settings/messaging"
              className="mt-3 flex h-12 w-fit items-center rounded-2xl md:rounded-md bg-accent px-4 text-sm font-semibold text-on-accent"
            >
              Connect texting in Settings
            </Link>
          ) : (
            <p className="mt-2 text-sm text-muted">An admin can connect it in Settings.</p>
          )}
        </div>
      ) : (
        <Composer
          key={view}
          conversationId={chosen.id}
          mode={view === "text" ? "sms" : view === "email" ? "email" : "comment"}
          blocked={view === "text" ? textRefusal : view === "email" ? emailRefusal : undefined}
          agent={agent}
        />
      )}
    </section>
  );
}
