import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { agentStatus, listAgents, type Agent } from "@/lib/agents";
import { AI_PROVIDERS, type AiProvider } from "@/lib/ai";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { createAgentAction, deleteAgentAction, setMainAgentAction, updateAgentAction } from "./actions";
import { TryAgent } from "./try-agent";

export const metadata: Metadata = { title: "AI Agents" };

export default function AgentsPage() {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">AI Agents</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Shown />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";
const small = "h-9 rounded-md border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent";

function Fields({ agent, connected }: { agent?: Agent; connected: AiProvider[] }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelClass}>
          Agent name
          <input name="name" defaultValue={agent?.name ?? ""} placeholder="Lead helper" autoComplete="off" maxLength={80} className={inputClass} />
        </label>
        <label className={labelClass}>
          Written by
          <select name="provider" defaultValue={agent?.provider ?? connected[0] ?? "claude"} className={inputClass}>
            {(Object.keys(AI_PROVIDERS) as AiProvider[]).map((provider) => (
              <option key={provider} value={provider}>
                {AI_PROVIDERS[provider].label}
                {connected.includes(provider) ? "" : " (not connected)"}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={labelClass}>
        What is this agent for, and how should it sound?
        <textarea
          name="job"
          rows={3}
          maxLength={4000}
          defaultValue={agent?.job ?? ""}
          placeholder="Answer new leads about floor coatings. Friendly and short, like a contractor texting. Always try to book a free estimate."
          className={`${inputClass} h-auto py-2`}
        />
      </label>
      <label className={labelClass}>
        Facts it may use (prices, hours, service area, offers)
        <textarea
          name="facts"
          rows={5}
          maxLength={8000}
          defaultValue={agent?.facts ?? ""}
          placeholder={"Free estimates, Monday to Saturday.\nWe serve Chicago and the suburbs.\nMost garage floors are done in one day."}
          className={`${inputClass} h-auto py-2`}
        />
        <span>It will not state anything that is not written here. For anything else it says the team will follow up.</span>
      </label>
    </>
  );
}

async function Shown() {
  const user = await requireUser();
  const [agents, status] = await Promise.all([listAgents(db(), user), agentStatus(db(), user)]);
  const admin = user.role === "admin";
  const blocked = !status.pro
    ? "AI Agents are part of the Pro plan."
    : status.connected.length === 0
      ? "Connect Claude or ChatGPT first."
      : null;
  const whyNot = (agent: Agent) =>
    !status.pro ? "Part of the Pro plan." : status.connected.includes(agent.provider) ? undefined : `${AI_PROVIDERS[agent.provider].label} is not connected yet.`;

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-4">
        {blocked ? (
          <div className={`${card} flex flex-wrap items-center gap-3 p-4`}>
            <p className="min-w-0 flex-1 text-sm">{blocked} Agents can be set up now and start working once that is done.</p>
            {admin && status.pro ? (
              <Link href="/settings/integrations" className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-semibold text-on-accent">
                Open Integrations
              </Link>
            ) : null}
          </div>
        ) : null}

        {agents.length === 0 ? (
          <div className={`${card} p-8 text-center`}>
            <h2 className="text-base font-semibold">No agents yet</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">
              An agent drafts replies to your customers from the conversation so far. You read each one and press send, so nothing goes out
              without you.
            </p>
            {admin ? null : <p className="mt-2 text-sm text-muted">An admin can set one up.</p>}
          </div>
        ) : (
          agents.map((agent) => (
            <section key={agent.id} className={`${card} p-4`} aria-label={agent.name}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="w-full min-w-0 break-words text-base font-semibold sm:w-auto sm:flex-1">{agent.name}</h2>
                <span className="rounded-full bg-surface px-2 py-0.5 text-xs text-muted">{AI_PROVIDERS[agent.provider].label}</span>
                {agent.main ? (
                  <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-on-accent">Used in Conversations</span>
                ) : admin ? (
                  <form action={setMainAgentAction}>
                    <input type="hidden" name="id" value={agent.id} />
                    <button type="submit" className={small}>
                      Use in Conversations
                    </button>
                  </form>
                ) : null}
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{agent.job}</p>
              <div className="mt-4 border-t border-line pt-4">
                <TryAgent agentId={agent.id} disabled={whyNot(agent)} />
              </div>
              {admin ? (
                <details className="mt-4 border-t border-line pt-3">
                  <summary className="cursor-pointer text-sm font-medium">Edit this agent</summary>
                  <ActionForm action={updateAgentAction} submitLabel="Save changes" className="mt-3 flex flex-col gap-3">
                    <input type="hidden" name="id" value={agent.id} />
                    <Fields agent={agent} connected={status.connected} />
                  </ActionForm>
                  <ActionForm action={deleteAgentAction} submitLabel="Delete agent" className="mt-3">
                    <input type="hidden" name="id" value={agent.id} />
                  </ActionForm>
                </details>
              ) : null}
            </section>
          ))
        )}
      </div>

      <aside className="flex min-w-0 flex-col gap-4">
        {admin ? (
          <section className={`${card} p-4`} aria-label="New agent">
            <h2 className="text-base font-semibold">New agent</h2>
            <ActionForm action={createAgentAction} submitLabel="Create agent" className="mt-3 flex flex-col gap-3">
              <Fields connected={status.connected} />
            </ActionForm>
          </section>
        ) : null}
        <section className={`${card} p-4 text-sm`} aria-label="How it works">
          <h2 className="text-base font-semibold">How it works</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
            <li>Set up an agent with its job and your facts.</li>
            <li>Open a conversation and press Suggest a reply.</li>
            <li>Read the draft, change what you like, and send it.</li>
          </ol>
        </section>
      </aside>
    </div>
  );
}
