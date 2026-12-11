import { connection } from "next/server";
import { withKey } from "@/lib/api-respond";
import { listPipelinesWithJobs } from "@/lib/api-read";
import { db } from "@/lib/db";

/** Every pipeline with its stages and jobs. Read-only. */
export async function GET(request: Request) {
  // Answered fresh for every call, never while the site is being built.
  await connection();
  return withKey(request, async (actor) => ({ pipelines: await listPipelinesWithJobs(db(), actor) }));
}
