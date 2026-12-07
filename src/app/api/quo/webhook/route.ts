import { ConversationError, receiveMessage, updateDeliveryStatus } from "@/lib/conversations";
import { db } from "@/lib/db";
import { quoListener, quoSignatureMatches } from "@/lib/message-services";
import { kickWorkflows } from "@/lib/workflow-kick";

const MAX_BODY = 512 * 1024;
const text = (value: unknown) => (typeof value === "string" ? value : "");

const STATUS: Record<string, string> = {
  "message.delivered": "delivered",
  "message.failed": "failed",
  "message.undelivered": "undelivered",
};

/**
 * Quo reports incoming texts and delivery results here. A report is believed
 * only when it is signed with the key Quo gave this business's listener.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  let event: { type?: unknown; data?: { resource?: Record<string, unknown>; context?: Record<string, unknown> } };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const resource = event.data?.resource ?? {};
  const context = event.data?.context ?? {};
  const database = db();
  const listener = await quoListener(database, text(context.phoneNumberId));
  const signed =
    listener &&
    quoSignatureMatches(
      listener.key,
      {
        id: request.headers.get("webhook-id"),
        timestamp: request.headers.get("webhook-timestamp"),
        signature: request.headers.get("webhook-signature"),
      },
      raw,
    );
  if (!listener || !signed) return new Response("Forbidden", { status: 403 });

  const type = text(event.type);
  const messageId = text(resource.id);
  if (!messageId) return new Response("ok");

  if (type === "message.received") {
    const received = new Date(text(resource.createdAt));
    const media = Array.isArray(resource.media) ? resource.media.length : 0;
    try {
      await receiveMessage(database, {
        locationId: listener.locationId,
        channel: "SMS",
        from: text(context.senderIdentifier),
        body: text(resource.text) || (media ? "(Sent a picture. Open Quo to see it.)" : ""),
        provider: "quo",
        providerMessageId: messageId,
        receivedAt: Number.isNaN(received.getTime()) ? undefined : received,
      });
    } catch (error) {
      // A sender that is not a phone number (a short code) is acknowledged, not retried.
      if (!(error instanceof ConversationError)) throw error;
    }
    kickWorkflows();
  } else if (STATUS[type]) {
    const code = text(resource.errorCode);
    await updateDeliveryStatus(database, "quo", messageId, STATUS[type], code ? `The carrier did not deliver it (code ${code}).` : undefined);
  }
  return new Response("ok");
}
