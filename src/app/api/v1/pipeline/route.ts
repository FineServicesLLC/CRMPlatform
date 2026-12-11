import { withKey } from "@/lib/api-respond";
import { listPipelinesWithJobs } from "@/lib/api-read";
import { db } from "@/lib/db";

/** Every pipeline with its stages and jobs. Read-only. */
export function GET(request: Request) {
  return withKey(request, async (actor) => ({ pipelines: await listPipelinesWithJobs(db(), actor) }));
}
