import { after } from "next/server";
import { db } from "./db";
import { runDueWorkflows } from "./workflows";

/**
 * Does any workflow steps that are due, once the page or reply has gone out,
 * so nobody waits on it. Best effort: a miss is picked up by the next visit
 * or by the timer that calls /api/workflows/run.
 */
export function kickWorkflows(): void {
  after(async () => {
    try {
      await runDueWorkflows(db());
    } catch (error) {
      console.error("workflow steps failed to run", error);
    }
  });
}
