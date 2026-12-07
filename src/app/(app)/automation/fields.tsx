"use client";

import { useState } from "react";

type Choice = { id: string; label: string };
type Values = Record<string, string | number | undefined>;

const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";

const OPPORTUNITY_STATUSES: [string, string][] = [
  ["won", "Won"],
  ["lost", "Lost"],
  ["open", "Open"],
  ["abandoned", "Abandoned"],
];
const APPOINTMENT_STATUSES: [string, string][] = [
  ["confirmed", "Confirmed"],
  ["new", "Unconfirmed"],
  ["showed", "Showed"],
  ["noshow", "No-show"],
  ["cancelled", "Cancelled"],
];

function StageSelect({ stages, value, any }: { stages: Choice[]; value?: string; any?: boolean }) {
  return (
    <label className={labelClass}>
      Which stage
      <select name="stage_id" defaultValue={value ?? ""} className={inputClass}>
        {any ? <option value="">Any stage</option> : <option value="">Pick a stage</option>}
        {stages.map((stage) => (
          <option key={stage.id} value={stage.id}>
            {stage.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function StatusSelect({ options, value, any }: { options: [string, string][]; value?: string; any?: boolean }) {
  return (
    <label className={labelClass}>
      Which status
      <select name="status" defaultValue={value ?? (any ? "" : options[0][0])} className={inputClass}>
        {any ? <option value="">Any status</option> : null}
        {options.map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "When this happens": the trigger and the one setting some triggers have. */
export function TriggerFields({
  triggers,
  stages,
  initial,
  values = {},
}: {
  triggers: Record<string, string>;
  stages: Choice[];
  initial?: string;
  values?: Values;
}) {
  const [trigger, setTrigger] = useState(initial ?? "contact_created");
  const str = (key: string) => (values[key] === undefined ? undefined : String(values[key]));
  return (
    <>
      <label className={labelClass}>
        When this happens
        <select name="trigger" value={trigger} onChange={(event) => setTrigger(event.target.value)} className={inputClass}>
          {Object.entries(triggers).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {trigger === "tag_added" ? (
        <label className={labelClass}>
          Which tag (leave empty for any tag)
          <input name="tag" defaultValue={str("tag")} autoComplete="off" className={inputClass} />
        </label>
      ) : null}
      {trigger === "stage_changed" ? <StageSelect stages={stages} value={str("stage_id")} any /> : null}
      {trigger === "status_changed" ? <StatusSelect options={OPPORTUNITY_STATUSES} value={str("status")} any /> : null}
      {trigger === "appointment_status" ? <StatusSelect options={APPOINTMENT_STATUSES} value={str("status")} any /> : null}
    </>
  );
}

/** "Then do this": the kind of step and what that kind needs. */
function AiFields({ blanks }: { blanks: React.ReactNode }) {
  const [deliver, setDeliver] = useState("sms");
  return (
    <>
      <label className={labelClass}>
        Which AI
        <select name="provider" defaultValue="claude" className={inputClass}>
          <option value="claude">Claude</option>
          <option value="chatgpt">ChatGPT</option>
        </select>
      </label>
      <label className={labelClass}>
        What it does with the message
        <select name="deliver" value={deliver} onChange={(event) => setDeliver(event.target.value)} className={inputClass}>
          <option value="sms">Send it as a text</option>
          <option value="email">Send it as an email</option>
          <option value="note">Save it as a note for my team to review</option>
        </select>
      </label>
      {deliver === "email" ? (
        <label className={labelClass}>
          Subject
          <input name="subject" autoComplete="off" className={inputClass} />
          {blanks}
        </label>
      ) : null}
      <label className={labelClass}>
        What should the message do
        <textarea
          name="instruction"
          rows={4}
          placeholder="Thank them for asking about a garage floor and ask what day works for a free estimate."
          className={`${inputClass} h-auto py-2`}
        />
      </label>
      <p className="rounded-md bg-surface p-2 text-xs text-muted">
        The AI writes a fresh message for each contact from their name, tags and recent messages. It uses the Claude or
        ChatGPT account connected in Settings, Integrations. Until one is connected the step is skipped, and the history
        says so. Start with &quot;Save it as a note&quot; to see what it writes before letting it send.
      </p>
    </>
  );
}

export function StepFields({ actions, stages }: { actions: Record<string, string>; stages: Choice[] }) {
  const [action, setAction] = useState("create_task");
  const blanks = (
    <span className="text-[11px] text-muted">
      Type {"{{contact.first_name}}"} where the contact&apos;s first name should go.
    </span>
  );
  return (
    <>
      <label className={labelClass}>
        Then do this
        <select name="action" value={action} onChange={(event) => setAction(event.target.value)} className={inputClass}>
          {Object.entries(actions).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {action === "wait" ? (
        <div className="grid grid-cols-2 gap-2">
          <label className={labelClass}>
            How long
            <input name="amount" type="number" min={1} defaultValue={1} className={inputClass} />
          </label>
          <label className={labelClass}>
            Unit
            <select name="unit" defaultValue="days" className={inputClass}>
              <option value="minutes">Minutes</option>
              <option value="hours">Hours</option>
              <option value="days">Days</option>
            </select>
          </label>
        </div>
      ) : null}
      {action === "add_tag" || action === "remove_tag" ? (
        <label className={labelClass}>
          Tag
          <input name="tag" autoComplete="off" className={inputClass} />
        </label>
      ) : null}
      {action === "create_task" ? (
        <>
          <label className={labelClass}>
            Task title
            <input name="title" placeholder="Call {{contact.first_name}}" autoComplete="off" className={inputClass} />
            {blanks}
          </label>
          <label className={labelClass}>
            Due in how many days (0 means the same day)
            <input name="due_days" type="number" min={0} max={365} defaultValue={0} className={inputClass} />
          </label>
        </>
      ) : null}
      {action === "add_note" ? (
        <label className={labelClass}>
          Note
          <textarea name="body" rows={3} className={`${inputClass} h-auto py-2`} />
          {blanks}
        </label>
      ) : null}
      {action === "move_stage" ? <StageSelect stages={stages} /> : null}
      {action === "set_status" ? <StatusSelect options={OPPORTUNITY_STATUSES} /> : null}
      {action === "send_sms" ? (
        <label className={labelClass}>
          Text message
          <textarea name="body" rows={3} className={`${inputClass} h-auto py-2`} />
          {blanks}
        </label>
      ) : null}
      {action === "send_email" ? (
        <>
          <label className={labelClass}>
            Subject
            <input name="subject" autoComplete="off" className={inputClass} />
          </label>
          <label className={labelClass}>
            Message
            <textarea name="body" rows={5} className={`${inputClass} h-auto py-2`} />
            {blanks}
          </label>
        </>
      ) : null}
      {action === "ai_message" ? <AiFields blanks={blanks} /> : null}
      {action === "review_request" ? (
        <>
          <label className={labelClass}>
            Send it by
            <select name="channel" defaultValue="sms" className={inputClass}>
              <option value="sms">Text</option>
              <option value="email">Email</option>
            </select>
          </label>
          <p className="rounded-md bg-surface p-2 text-xs text-muted">
            Uses the review link and wording saved under Reputation. Each request has its own link, so you can see who
            tapped it.
          </p>
        </>
      ) : null}
      {action === "send_sms" || action === "send_email" ? (
        <p className="rounded-md bg-surface p-2 text-xs text-muted">
          This goes out through your Quo number or your connected mailbox. Until one is connected in Settings the step is
          skipped, and the history says so.
        </p>
      ) : null}
    </>
  );
}
