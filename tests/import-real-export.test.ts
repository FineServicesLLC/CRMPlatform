import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/lib/db";
import { applyImport, EXPORT_FILES, readExport, reconcile, type ExportFileKey, type ExportFiles } from "../src/lib/import/ghl-export";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

// Runs only where the real export is available (it holds customer details,
// so it is never in this repository). Point GHL_EXPORT_DIR at the folder.
const dir = process.env.GHL_EXPORT_DIR;
const available = !!dir && existsSync(join(dir, EXPORT_FILES.contacts));

describe.skipIf(!available)("the real export", () => {
  let test: TestDb;
  let db: Db;
  let s: Seed;
  let files: ExportFiles;

  beforeAll(async () => {
    test = await createTestDb();
    s = await seed(test);
    db = createDb(test.url);
    files = Object.fromEntries(
      (Object.keys(EXPORT_FILES) as ExportFileKey[]).map((key) => [key, readFileSync(join(dir!, EXPORT_FILES[key]), "utf8")]),
    );
  });

  afterAll(async () => {
    await db.end();
    await test.close();
  });

  it("imports and every count matches the files and the old board", async () => {
    const plan = readExport(files);
    const actor = { userId: s.owner, locationId: s.locationB };
    await test.admin.query("insert into location_users (location_id, user_id, role) values ($1, $2, 'admin')", [s.locationB, s.owner]);
    const result = await applyImport(db, actor, plan);
    const checks = await reconcile(db, actor, plan);
    if (process.env.GHL_EXPORT_REPORT) {
      console.log(JSON.stringify({ result, checks, warnings: plan.warnings, builtIn: plan.builtInFields.length, missing: plan.missingFiles }, null, 1));
    }
    expect(checks.filter((check) => !check.ok)).toEqual([]);

    const again = await applyImport(db, actor, plan);
    expect(again.created).toEqual({});
    expect((await reconcile(db, actor, plan)).filter((check) => !check.ok)).toEqual([]);
  });
});
