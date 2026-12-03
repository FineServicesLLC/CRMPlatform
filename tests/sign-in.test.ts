import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

// next/headers only exists inside a running Next.js server.
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

let db: TestDb;
let accounts: typeof import("../src/lib/accounts");
let authModule: typeof import("../src/lib/auth");
let appDb: typeof import("../src/lib/db");

const owner = {
  name: "Pat Owner",
  email: "Pat@Example.test",
  password: "correct horse battery",
  businessName: "Example Floors",
};

beforeAll(async () => {
  db = await createTestDb();
  process.env.DATABASE_URL = db.url;
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  accounts = await import("../src/lib/accounts");
  authModule = await import("../src/lib/auth");
  appDb = await import("../src/lib/db");
});

afterAll(async () => {
  await authModule.closeAuth();
  await appDb.db().end();
  await db.close();
});

const signIn = (email: string, password: string) =>
  authModule.auth().api.signInEmail({ body: { email, password } });

describe("first-time setup", () => {
  it("is open while no account exists", async () => {
    expect(await accounts.needsSetup()).toBe(true);
  });

  it("rejects a short password, a bad email and blank names without creating anything", async () => {
    await expect(accounts.createOwner({ ...owner, password: "short" })).rejects.toThrow(/at least 12/);
    await expect(accounts.createOwner({ ...owner, email: "nope" })).rejects.toThrow(/valid email/);
    await expect(accounts.createOwner({ ...owner, name: "  " })).rejects.toThrow(/your name/);
    await expect(accounts.createOwner({ ...owner, businessName: "" })).rejects.toThrow(/business name/);
    expect(await accounts.needsSetup()).toBe(true);
  });

  it("lets only one of two simultaneous setups win", async () => {
    const results = await Promise.allSettled([
      accounts.createOwner(owner),
      accounts.createOwner({ ...owner, email: "second@example.test" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const people = await db.admin.query("select count(*)::int as n from auth.users");
    expect(people.rows[0].n).toBe(1);
    const businesses = await db.admin.query("select count(*)::int as n from locations");
    expect(businesses.rows[0].n).toBe(1);
  });

  it("closes for good once an account exists", async () => {
    expect(await accounts.needsSetup()).toBe(false);
    await expect(
      accounts.createOwner({ ...owner, email: "later@example.test" }),
    ).rejects.toThrow(/already been completed/);
  });

  it("makes the first person an admin of their business with a staff record", async () => {
    const row = await db.admin.query(
      `select u.name, u.email::text, lu.role, l.name as business
         from users u join location_users lu on lu.user_id = u.id
         join locations l on l.id = lu.location_id`,
    );
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].role).toBe("admin");
    expect(row.rows[0].name).toBeTruthy();
  });
});

describe("signing in", () => {
  let email: string;

  beforeAll(async () => {
    email = (await db.admin.query("select email from auth.users")).rows[0].email;
  });

  it("accepts the right password", async () => {
    const result = await signIn(email, owner.password);
    expect(result.token).toBeTruthy();
    expect(result.user.email).toBe(email);
  });

  it("accepts the email typed in different capitals", async () => {
    const result = await signIn(email.toUpperCase(), owner.password);
    expect(result.token).toBeTruthy();
  });

  it("rejects a wrong password and an unknown email with the same answer", async () => {
    const wrong = await signIn(email, "not the password!").catch((e: Error) => e.message);
    const unknown = await signIn("nobody@example.test", owner.password).catch((e: Error) => e.message);
    expect(wrong).toMatch(/invalid email or password/i);
    expect(unknown).toBe(wrong);
  });

  it("refuses public sign-up", async () => {
    await expect(
      authModule.auth().api.signUpEmail({
        body: { name: "Intruder", email: "intruder@example.test", password: "a long password!" },
      }),
    ).rejects.toThrow();
    const people = await db.admin.query("select count(*)::int as n from auth.users");
    expect(people.rows[0].n).toBe(1);
  });

  it("stores only a one-way hash of the password", async () => {
    const stored = (await db.admin.query("select password from auth.accounts")).rows[0].password;
    expect(stored).not.toContain(owner.password);
    expect(stored.length).toBeGreaterThan(60);
  });

  it("keeps logins, sessions and password hashes unreadable to signed-in users", async () => {
    const userId = (await db.admin.query("select id from auth.users")).rows[0].id;
    for (const table of ["users", "sessions", "accounts", "verifications"]) {
      await expect(
        db.as(userId, (c) => c.query(`select * from auth.${table}`)),
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("starts a session through the sign-in form path", async () => {
    const signInModule = await import("../src/lib/sign-in");
    const from = (ip: string) => new Headers({ "x-forwarded-for": ip });
    const jar = new Map<string, { value: string; options: Record<string, unknown> }>();
    const cookieJar = { set: (name: string, value: string, options: object) => jar.set(name, { value, options: { ...options } }) };
    expect(await signInModule.passwordSignIn(email, owner.password, from("203.0.113.5"), cookieJar)).toEqual({ ok: true });
    const session = [...jar.entries()].find(([name]) => name.includes("session_token"));
    expect(session?.[1].value).toBeTruthy();
    // Not readable by scripts in the page.
    expect(session?.[1].options.httpOnly).toBe(true);
    // The cookie it issued is accepted as that person's session.
    const seen = await authModule.auth().api.getSession({
      headers: new Headers({ cookie: `${session![0]}=${session![1].value}` }),
    });
    expect(seen?.user.email).toBe(email);

    jar.clear();
    expect(await signInModule.passwordSignIn(email, "not the password!", from("203.0.113.6"), cookieJar)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(jar.size).toBe(0);
  });

  it("throttles repeated guesses from one address but not everyone else", async () => {
    const signInModule = await import("../src/lib/sign-in");
    const jar = { set: () => {} };
    const attacker = new Headers({ "x-forwarded-for": "198.51.100.9" });
    const results = [];
    for (let i = 0; i < 6; i++) {
      results.push(await signInModule.passwordSignIn(email, `wrong guess number ${i}`, attacker, jar));
    }
    expect(results.at(-1)).toEqual({ ok: false, reason: "throttled" });
    // Even the right password is refused while throttled.
    expect(await signInModule.passwordSignIn(email, owner.password, attacker, jar)).toEqual({
      ok: false,
      reason: "throttled",
    });
    const other = new Headers({ "x-forwarded-for": "198.51.100.10" });
    expect(await signInModule.passwordSignIn(email, owner.password, other, jar)).toEqual({ ok: true });
  });
});
