import type { Actor } from "./contacts";
import type { Db } from "./db";
import { channelsOn } from "./message-services";

export type SetupStep = {
  key: string;
  title: string;
  /** What it gets you, in a sentence. */
  why: string;
  done: boolean;
  /** What is there now, when there is something to say. */
  detail: string;
  href: string;
  action: string;
};

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The setup checklist: what this business has in place and what is left. */
export async function getSetup(db: Db, actor: Actor): Promise<SetupStep[]> {
  const [facts, channels] = await Promise.all([
    db.withUser(actor.userId, async (client) => {
      const row = await client.query(
        `select
           (select count(*)::int from contacts where location_id = $1 and deleted_at is null) as contacts,
           (select count(*)::int from pipelines where location_id = $1) as pipelines,
           (select count(*)::int from opportunities where location_id = $1) as opportunities,
           (select count(*)::int from forms where location_id = $1 and is_active) as forms,
           (select count(*)::int from workflows where location_id = $1 and status = 'published') as workflows,
           (select count(*)::int from appointments where location_id = $1) as appointments`,
        [actor.locationId],
      );
      return row.rows[0] as Record<string, number>;
    }),
    channelsOn(db, actor.locationId),
  ]);
  const facebook = await db.asSystem(async (client) => {
    const row = await client.query("select 1 from facebook_connections where location_id = $1 and enabled", [actor.locationId]);
    return Boolean(row.rowCount);
  });

  return [
    {
      key: "contacts",
      title: "Bring in your contacts",
      why: "Everyone you have worked with or quoted, in one list you can search, tag and message.",
      done: facts.contacts > 0,
      detail: facts.contacts ? count(facts.contacts, "contact", "contacts") : "",
      href: facts.contacts ? "/contacts" : "/settings/import",
      action: facts.contacts ? "Open contacts" : "Import a file",
    },
    {
      key: "pipeline",
      title: "Track jobs in a pipeline",
      why: "See every open job by stage, from new lead to won, with what each is worth.",
      done: facts.pipelines > 0 && facts.opportunities > 0,
      detail: facts.opportunities ? count(facts.opportunities, "opportunity", "opportunities") : "",
      href: "/opportunities",
      action: "Open the pipeline",
    },
    {
      key: "form",
      title: "Make a lead form",
      why: "A link you can put in ads, texts and your website. Whoever fills it in lands in Contacts.",
      done: facts.forms > 0,
      detail: facts.forms ? `${count(facts.forms, "form", "forms")} live` : "",
      href: "/sites",
      action: facts.forms ? "Open forms" : "Make a form",
    },
    {
      key: "facebook",
      title: "Connect Facebook lead ads",
      why: "Leads from your Facebook and Instagram ads arrive on their own, within seconds.",
      done: facebook,
      detail: facebook ? "Connected" : "",
      href: "/settings/facebook",
      action: facebook ? "Open" : "Connect Facebook",
    },
    {
      key: "texting",
      title: "Connect texting",
      why: "Text customers and get their replies inside the app, and let workflows text for you. Until then, the Text button uses your own phone.",
      done: channels.sms,
      detail: channels.sms ? "Connected" : "Using your own phone for now",
      href: "/settings/messaging",
      action: channels.sms ? "Open" : "Connect Quo",
    },
    {
      key: "email",
      title: "Connect email",
      why: "Send emails from the app and from workflows, under your business address.",
      done: channels.email,
      detail: channels.email ? "Connected" : "",
      href: "/settings/messaging",
      action: channels.email ? "Open" : "Connect email",
    },
    {
      key: "workflow",
      title: "Turn on a follow-up workflow",
      why: "New leads get a task, a tag or a message without anyone remembering to do it.",
      done: facts.workflows > 0,
      detail: facts.workflows ? `${count(facts.workflows, "workflow", "workflows")} running` : "",
      href: "/automation",
      action: facts.workflows ? "Open automation" : "Pick a workflow",
    },
    {
      key: "calendar",
      title: "Book your first appointment",
      why: "Estimates and jobs on one calendar, tied to the contact.",
      done: facts.appointments > 0,
      detail: facts.appointments ? count(facts.appointments, "appointment", "appointments") : "",
      href: facts.appointments ? "/calendars" : "/calendars/new",
      action: facts.appointments ? "Open the calendar" : "Book one",
    },
  ];
}
