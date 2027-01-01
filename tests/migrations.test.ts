import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../db/migrate";
import { createTestDb, type TestDb } from "./helpers/db";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(() => db.close());

describe("migrations", () => {
  it("records every file it applied", async () => {
    const names = (
      await db.admin.query("select name from schema_migrations order by name")
    ).rows.map((r) => r.name);
    expect(names).toEqual([
      "20261202000000_platform.sql",
      "20261203000000_core.sql",
      "20261203010000_app_role_membership.sql",
      "20261203020000_login.sql",
      "20261203030000_attribution_source.sql",
      "20261204000000_facebook_leads.sql",
      "20261204010000_conversations.sql",
      "20261204020000_facebook_app.sql",
      "20261207000000_calendars.sql",
      "20261207010000_workflows.sql",
      "20261207020000_forms.sql",
      "20261207030000_message_services.sql",
      "20261207040000_integrations.sql",
      "20261207050000_marketing_reputation.sql",
      "20261207060000_payments.sql",
      "20261207070000_google_profile.sql",
      "20261207080000_media.sql",
      "20261207090000_memberships.sql",
      "20261207100000_ai_agents.sql",
      "20261208000000_instant_quotes.sql",
      "20261211000000_api_keys.sql",
      "20261211010000_midnight_default.sql",
      "20261211020000_team_invites.sql",
      "20261211030000_starter_pipeline.sql",
      "20261212000000_site_pages.sql",
      "20261218000000_delete_business_events.sql",
      "20261222000000_light_default.sql",
      "20270101000000_lead_alerts.sql",
      "20270101010000_push_devices.sql",
    ]);
  });

  it("changes nothing when run a second time", async () => {
    expect(await migrate(db.admin)).toEqual([]);
  });

  it("keeps a host's own signed-in user lookup instead of replacing it", async () => {
    // Stand-in for a host such as Supabase that ships its own auth.uid().
    const hosts = "select '00000000-0000-0000-0000-00000000abcd'::uuid";
    await db.admin.query(
      `create or replace function auth.uid() returns uuid language sql stable as $$ ${hosts} $$`,
    );
    await db.admin.query("delete from schema_migrations where name like '%_platform.sql'");
    expect(await migrate(db.admin)).toEqual(["20261202000000_platform.sql"]);
    const uid = (await db.admin.query("select auth.uid() as uid")).rows[0].uid;
    expect(uid).toBe("00000000-0000-0000-0000-00000000abcd");
  });

  it("hides the migration record from signed-in users", async () => {
    const seen = await db
      .as("00000000-0000-0000-0000-000000000001", (c) => c.query("select 1 from schema_migrations"))
      .then((r) => r.rowCount, (error: Error) => error.message);
    expect(seen === 0 || /permission denied/.test(String(seen))).toBe(true);
  });
});
