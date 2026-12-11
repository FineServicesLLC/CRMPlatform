import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

let db: TestDb;
let accounts: typeof import("../src/lib/accounts");
let team: typeof import("../src/lib/team");
let authModule: typeof import("../src/lib/auth");
let appDb: typeof import("../src/lib/db");
let owner: { userId: string; locationId: string };
let demo: { userId: string; locationId: string };



beforeAll(async () => {
  db = await createTestDb();
  process.env.DATABASE_URL = db.url;
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  accounts = await import("../src/lib/accounts");
  team = await import("../src/lib/team");
  authModule = await import("../src/lib/auth");
  appDb = await import("../src/lib/db");
  owner = await accounts.createOwner({
    name: "Pat Owner",
    email: "pat@example.test",
    password: "correct horse battery",
    businessName: "Example Floors",
  });
  demo = await accounts.createDemoAccount(owner.userId, { email: "demo@example.test", password: "practice only 1234" });
  await db.admin.query("insert into contacts (location_id, first_name, last_name) values ($1, 'Real', 'Customer')", [
    owner.locationId,
  ]);
});

afterAll(async () => {
  await authModule.closeAuth();
  await appDb.db().end();
  await db.close();
});

describe("team members", () => {
  let crew: { userId: string; token: string };
  const invite = async (input: { name: string; email: string; role: string }) => {
    const made = await team.inviteMember(appDb.db(), owner, input);
    if (!made.token) throw new Error("expected an invite link");
    return { userId: made.userId, token: made.token };
  };

  it("starts with just the owner, as admin", async () => {
    const list = await team.listTeam(appDb.db(), owner);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ email: "pat@example.test", role: "admin", status: "active", isYou: true });
  });

  it("checks what is typed", async () => {
    const add = (input: Partial<{ name: string; email: string; role: string }>) =>
      team.inviteMember(appDb.db(), owner, { name: "Sam Crew", email: "sam@example.test", role: "user", ...input });
    await expect(add({ name: "  " })).rejects.toThrow(/name/);
    await expect(add({ email: "nope" })).rejects.toThrow(/valid email/);
    await expect(add({ role: "owner" })).rejects.toThrow(/Choose/);
    await expect(add({ email: "Pat@Example.test" })).rejects.toThrow(/already on your team/);
  });

  it("refuses an email that signs in to another business, like the demo", async () => {
    await expect(
      team.inviteMember(appDb.db(), owner, { name: "Demo", email: "demo@example.test", role: "user" }),
    ).rejects.toThrow(/different business/);
  });

  it("adds someone as invited, and their link sets a password and signs them in to this business only", async () => {
    crew = await invite({ name: "Sam Crew", email: "Sam@Example.test", role: "user" });
    const listed = (await team.listTeam(appDb.db(), owner)).find((member) => member.userId === crew.userId);
    expect(listed).toMatchObject({ name: "Sam Crew", email: "sam@example.test", role: "user", status: "invited" });
    expect(listed?.inviteExpiresAt).toBeInstanceOf(Date);

    expect(await team.findInvite(appDb.db(), crew.token)).toEqual({
      name: "Sam Crew",
      email: "sam@example.test",
      businessName: "Example Floors",
    });
    // Only a fingerprint is kept.
    const stored = await db.admin.query("select token_hash from team_invites where user_id = $1", [crew.userId]);
    expect(stored.rows[0].token_hash).not.toContain(crew.token);

    await expect(team.acceptInvite(appDb.db(), crew.token, "short")).rejects.toThrow(/at least 12/);
    expect(await team.acceptInvite(appDb.db(), crew.token, "crew password 1234")).toBe("sam@example.test");
    const session = await authModule.auth().api.signInEmail({ body: { email: "sam@example.test", password: "crew password 1234" } });
    expect(session.user.id).toBe(crew.userId);

    const seen = await appDb.db().withUser(crew.userId, async (client) => {
      const contacts = await client.query("select last_name from contacts");
      const businesses = await client.query("select id from locations");
      return { contacts: contacts.rows.map((row) => row.last_name), businesses: businesses.rows.map((row) => row.id) };
    });
    expect(seen).toEqual({ contacts: ["Customer"], businesses: [owner.locationId] });
    expect((await team.getMember(appDb.db(), owner, crew.userId))?.status).toBe("active");
  });

  it("never lets a link be used twice, or reset a password once someone has signed in", async () => {
    expect(await team.findInvite(appDb.db(), crew.token)).toBeUndefined();
    await expect(team.acceptInvite(appDb.db(), crew.token, "someone else 12345")).rejects.toThrow(/does not work/);
    await expect(team.newInviteLink(appDb.db(), owner, crew.userId)).rejects.toThrow(/already signed in/);
    await expect(team.findInvite(appDb.db(), "not-a-real-token")).resolves.toBeUndefined();
  });

  it("lets a link run out after 7 days, and a new link replace the old one", async () => {
    const later = await invite({ name: "Lee Later", email: "lee@example.test", role: "user" });
    const eightDays = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    expect(await team.findInvite(appDb.db(), later.token, eightDays)).toBeUndefined();
    const fresh = await team.newInviteLink(appDb.db(), owner, later.userId);
    expect(await team.findInvite(appDb.db(), later.token)).toBeUndefined();
    expect((await team.findInvite(appDb.db(), fresh))?.email).toBe("lee@example.test");
  });

  it("keeps team members out of team changes", async () => {
    const crewActor = { userId: crew.userId, locationId: owner.locationId };
    await expect(
      team.inviteMember(appDb.db(), crewActor, { name: "X", email: "x@example.test", role: "admin" }),
    ).rejects.toThrow(/Only an admin/);
    await expect(team.setRole(appDb.db(), crewActor, crew.userId, "admin")).rejects.toThrow(/Only an admin/);
    await expect(team.removeMember(appDb.db(), crewActor, owner.userId)).rejects.toThrow(/Only an admin/);
    // They can still see who is on the team.
    expect((await team.listTeam(appDb.db(), crewActor)).length).toBeGreaterThan(1);
    // The demo business cannot see or touch this team.
    await expect(team.listTeam(appDb.db(), { userId: demo.userId, locationId: owner.locationId })).rejects.toThrow(/not on this team/);
    await expect(team.getMember(appDb.db(), demo, crew.userId)).resolves.toBeUndefined();
    await expect(team.removeMember(appDb.db(), demo, crew.userId)).rejects.toThrow(/not on your team/);
  });

  it("changes roles, but never the admin's own", async () => {
    await team.setRole(appDb.db(), owner, crew.userId, "admin");
    expect((await team.getMember(appDb.db(), owner, crew.userId))?.role).toBe("admin");
    await expect(team.setRole(appDb.db(), owner, owner.userId, "user")).rejects.toThrow(/another admin/);
    await team.setRole(appDb.db(), owner, crew.userId, "user");
  });

  it("removes someone: signed out at once, locked out, and can be added back", async () => {
    await expect(team.removeMember(appDb.db(), owner, owner.userId)).rejects.toThrow(/cannot remove yourself/);
    await team.removeMember(appDb.db(), owner, crew.userId);
    const sessions = await db.admin.query(`select count(*)::int as n from auth.sessions where "userId" = $1`, [crew.userId]);
    expect(sessions.rows[0].n).toBe(0);
    const seen = await appDb.db().withUser(crew.userId, (client) => client.query("select 1 from contacts"));
    expect(seen.rowCount).toBe(0);
    const back = await team.inviteMember(appDb.db(), owner, { name: "Sam Crew", email: "sam@example.test", role: "user" });
    expect(back).toEqual({ userId: crew.userId, token: null });
    expect((await team.getMember(appDb.db(), owner, crew.userId))?.status).toBe("active");
  });
});
