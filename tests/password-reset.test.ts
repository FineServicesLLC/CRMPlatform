import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

// Catches the reset email instead of sending it.
const outbox: { to: string; token: string }[] = [];
vi.mock("../src/lib/password-reset", async (load) => {
  const real = await load<typeof import("../src/lib/password-reset")>();
  return { ...real, sendResetEmail: async (to: string, token: string) => (outbox.push({ to, token }), true) };
});

let db: TestDb;
let accounts: typeof import("../src/lib/accounts");
let authModule: typeof import("../src/lib/auth");
let appDb: typeof import("../src/lib/db");
let signIn: typeof import("../src/lib/sign-in");
let reset: typeof import("../src/lib/password-reset");

const owner = { name: "Pat Owner", email: "pat@example.test", password: "correct horse battery", businessName: "Example Floors" };
const jar = { set() {} };
const fresh = (ip: string) => new Headers({ "x-forwarded-for": ip });

beforeAll(async () => {
  db = await createTestDb();
  process.env.DATABASE_URL = db.url;
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  accounts = await import("../src/lib/accounts");
  authModule = await import("../src/lib/auth");
  appDb = await import("../src/lib/db");
  signIn = await import("../src/lib/sign-in");
  reset = await vi.importActual<typeof import("../src/lib/password-reset")>("../src/lib/password-reset");
  await accounts.createOwner(owner);
});

afterAll(async () => {
  await authModule.closeAuth();
  await appDb.db().end();
  await db.close();
});

describe("forgot password", () => {
  it("answers the same for an unknown email and sends nothing", async () => {
    expect(await signIn.requestPasswordReset("nobody@example.test", fresh("10.0.0.1"))).toEqual({ ok: true });
    expect(outbox).toHaveLength(0);
  });

  it("emails a one-time link that sets a new password and works only once", async () => {
    expect(await signIn.requestPasswordReset("PAT@example.test", fresh("10.0.0.2"))).toEqual({ ok: true });
    expect(outbox).toHaveLength(1);
    const { to, token } = outbox[0];
    expect(to).toBe("pat@example.test");

    expect(await signIn.resetPassword(token, "short", fresh("10.0.0.3"))).toMatchObject({ ok: false });
    expect(await signIn.resetPassword(token, "a brand new password", fresh("10.0.0.3"))).toEqual({ ok: true });
    expect(await signIn.resetPassword(token, "another new password", fresh("10.0.0.4"))).toEqual({ ok: false, reason: "expired" });

    expect(await signIn.passwordSignIn(owner.email, owner.password, fresh("10.0.0.5"), jar)).toMatchObject({ ok: false });
    expect(await signIn.passwordSignIn(owner.email, "a brand new password", fresh("10.0.0.6"), jar)).toEqual({ ok: true });
  });

  it("rejects a made-up token", async () => {
    expect(await signIn.resetPassword("not-a-real-token", "a brand new password", fresh("10.0.0.7"))).toEqual({
      ok: false,
      reason: "expired",
    });
  });
});

describe("reset email", () => {
  it("links to this site's reset screen", () => {
    expect(reset.resetLink("abc123", "https://crm.example.test")).toBe("https://crm.example.test/reset-password?token=abc123");
    expect(reset.resetEmail("https://x.test/r").body).toContain("https://x.test/r");
  });

  it("goes out through the site owner's email and says so when none is connected", async () => {
    const sent: unknown[] = [];
    const ok = await reset.sendResetEmail("pat@example.test", "tok", async () => ({
      Email: { provider: "gmail", from: "office@example.test", send: async (m) => (sent.push(m), { id: "1" }) },
    }));
    expect(ok).toBe(true);
    expect(sent[0]).toMatchObject({ to: "pat@example.test", from: "office@example.test", subject: "Reset your Pipeline HQ password" });

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await reset.sendResetEmail("pat@example.test", "tok", async () => ({}))).toBe(false);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
