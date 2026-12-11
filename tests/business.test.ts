import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBusiness, updateBusiness } from "../src/lib/business";
import { createDb, type Db } from "../src/lib/db";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
});

afterAll(async () => {
  await db.end();
  await test.close();
});

const details = { name: "Orion Roofing", email: "Hello@Orion.test", phone: "555-0100", website: "https://orion.test", timezone: "America/Denver" };

describe("business details", () => {
  it("lets an admin rename the business and set its details", async () => {
    const owner = { userId: s.owner, locationId: s.locationA };
    await updateBusiness(db, owner, { ...details, name: "  Orion Roofing " });
    expect(await getBusiness(db, owner)).toEqual({ ...details, email: "hello@orion.test" });
    await updateBusiness(db, owner, { ...details, email: "", phone: "", website: "" });
    expect(await getBusiness(db, owner)).toMatchObject({ email: "", phone: "", website: "" });
  });

  it("explains bad details", async () => {
    const owner = { userId: s.owner, locationId: s.locationA };
    await expect(updateBusiness(db, owner, { ...details, name: " " })).rejects.toThrow(/business name/);
    await expect(updateBusiness(db, owner, { ...details, email: "nope" })).rejects.toThrow(/valid email/);
    await expect(updateBusiness(db, owner, { ...details, timezone: "Mars/Base" })).rejects.toThrow(/time zone/);
  });

  it("refuses team members and other businesses", async () => {
    await expect(updateBusiness(db, { userId: s.rep, locationId: s.locationA }, { ...details, name: "Rep's" })).rejects.toThrow(/Only an admin/);
    await expect(updateBusiness(db, { userId: s.outsider, locationId: s.locationA }, { ...details, name: "Taken" })).rejects.toThrow(/Only an admin/);
    expect((await getBusiness(db, { userId: s.owner, locationId: s.locationA }))!.name).toBe("Orion Roofing");
    expect(await getBusiness(db, { userId: s.outsider, locationId: s.locationA })).toBeNull();
  });
});
