import { afterEach, describe, expect, it } from "vitest";
import { signingSecret } from "../src/lib/auth";

const saved = process.env.BETTER_AUTH_SECRET;
afterEach(() => {
  if (saved === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = saved;
});

describe("session signing secret", () => {
  it("uses the chosen secret when one is set", () => {
    process.env.BETTER_AUTH_SECRET = "chosen-secret-chosen-secret-chosen-1234";
    expect(signingSecret("postgres://a:b@host/db")).toBe("chosen-secret-chosen-secret-chosen-1234");
  });

  it("derives a stable 64 character secret from the database address otherwise", () => {
    delete process.env.BETTER_AUTH_SECRET;
    const first = signingSecret("postgres://a:b@host/db");
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(signingSecret("postgres://a:b@host/db")).toBe(first);
    expect(first).not.toContain("b@host");
  });

  it("changes when the database password changes", () => {
    delete process.env.BETTER_AUTH_SECRET;
    expect(signingSecret("postgres://a:b@host/db")).not.toBe(signingSecret("postgres://a:c@host/db"));
  });
});
