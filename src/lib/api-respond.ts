import { actorForRequest } from "./api-keys";
import type { Actor } from "./contacts";
import { db } from "./db";

const HEADERS = { "cache-control": "no-store" };

/**
 * Runs a read for whoever holds the key on the request. A missing, unknown
 * or turned-off key gets the same plain refusal and no data.
 */
export async function withKey(request: Request, read: (actor: Actor) => Promise<unknown>): Promise<Response> {
  const actor = await actorForRequest(db(), request);
  if (!actor) {
    return Response.json(
      { error: "A working key is required. Send it as: Authorization: Bearer <key>" },
      { status: 401, headers: { ...HEADERS, "www-authenticate": "Bearer" } },
    );
  }
  return Response.json(await read(actor), { headers: HEADERS });
}
