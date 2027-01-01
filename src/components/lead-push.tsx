"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { addPhoneAction, removePhoneAction, testPhoneAction } from "@/app/(app)/push-actions";
import {
  askPermission,
  checkPermission,
  isOnFor,
  onPushTap,
  phoneToken,
  pushPlace,
  rememberOff,
  rememberOn,
  saidLater,
  savedToken,
  sayLater,
  type PushPlace,
} from "@/lib/native-push";

const DENIED = "Notifications are off for Pipeline HQ. On your iPhone open Settings, Apps, Pipeline HQ, Notifications, and switch on Allow Notifications.";

/** Asks iOS, saves this phone, and returns what went wrong or null. */
async function turnOn(userId: string): Promise<string | null> {
  try {
    if ((await askPermission()) !== "granted") return DENIED;
    const token = await phoneToken();
    const problem = await addPhoneAction(token);
    if (!problem) rememberOn(userId, token);
    return problem;
  } catch (error) {
    return error instanceof Error && error.message ? error.message : "That did not work. Try again.";
  }
}

const noSubscription = () => () => {};
const usePlace = () => useSyncExternalStore(noSubscription, () => pushPlace(), () => "web" as PushPlace);

const solid = "h-11 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60";
const outline = "h-11 rounded-md border border-line px-4 text-sm font-semibold disabled:opacity-60";

/**
 * On every screen of the iPhone app: opens the lead when its notification is
 * tapped, keeps this phone's address current, and asks once to turn alerts on.
 */
export function LeadPush({ userId }: { userId: string }) {
  const place = usePlace();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (place !== "ready") return;
    let gone = false;
    const stop = onPushTap((path) => window.location.assign(path));
    (async () => {
      const allowed = await checkPermission();
      if (isOnFor(userId)) {
        // Apple can change the address, and signing in again makes a new sign-in to tie it to.
        if (allowed === "granted") {
          const token = await phoneToken();
          if (!(await addPhoneAction(token))) rememberOn(userId, token);
        }
      } else if (!gone && allowed !== "denied" && !saidLater()) {
        setAsk(true);
      }
    })().catch(() => {});
    return () => {
      gone = true;
      stop();
    };
  }, [place, userId]);

  if (!ask) return null;
  return (
    <section aria-label="Lead alerts" className="mx-4 mt-3 rounded-lg border border-line bg-background p-4">
      <p className="font-semibold">Get a notification for every new lead</p>
      <p className="mt-1 text-sm text-muted">Their name, number and answers, the moment they come in.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy}
          className={solid}
          onClick={async () => {
            setBusy(true);
            const problem = await turnOn(userId);
            setBusy(false);
            setNote(problem);
            if (!problem) setAsk(false);
          }}
        >
          {busy ? "Turning on…" : "Turn on"}
        </button>
        <button
          type="button"
          className={outline}
          onClick={() => {
            sayLater();
            setAsk(false);
          }}
        >
          Not now
        </button>
      </div>
      {note ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {note}
        </p>
      ) : null}
    </section>
  );
}

/** The same switch in Settings, with a test button. */
export function PhoneAlerts({ userId, phones }: { userId: string; phones: number }) {
  const place = usePlace();
  const remembered = useSyncExternalStore(noSubscription, () => isOnFor(userId), () => false);
  const [changed, setChanged] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ problem: string | null; done: string } | null>(null);
  const on = changed ?? (remembered && phones > 0);

  async function run(work: () => Promise<string | null>, done: string, after?: boolean) {
    setBusy(true);
    setResult(null);
    let problem: string | null;
    try {
      problem = await work();
    } catch {
      problem = "That did not work. Check your connection and try again.";
    }
    setBusy(false);
    setResult({ problem, done });
    if (!problem && after !== undefined) setChanged(after);
  }

  const test = (
    <button type="button" disabled={busy} className={outline} onClick={() => run(testPhoneAction, "Test sent. It should be on your iPhone now.")}>
      Test my iPhone
    </button>
  );
  return (
    <div>
      <h3 className="text-sm font-semibold">iPhone notification</h3>
      <p className="mb-3 mt-1 text-xs text-muted">
        {place === "ready"
          ? "Free. Comes from the Pipeline HQ app."
          : place === "old"
            ? "Update Pipeline HQ in TestFlight or the App Store to turn this on."
            : phones > 0
              ? `Free. On for ${phones} iPhone${phones === 1 ? "" : "s"}.`
              : "Free. Open the Pipeline HQ app on your iPhone to turn this on."}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {place === "ready" && !on ? (
          <button type="button" disabled={busy} className={solid} onClick={() => run(() => turnOn(userId), "On for this iPhone.", true)}>
            {busy ? "Working…" : "Turn on for this iPhone"}
          </button>
        ) : null}
        {place === "ready" && on ? (
          <>
            {test}
            <button
              type="button"
              disabled={busy}
              className={outline}
              onClick={() =>
                run(
                  async () => {
                    const problem = await removePhoneAction(savedToken() ?? "");
                    if (!problem) rememberOff();
                    return problem;
                  },
                  "Off for this iPhone.",
                  false,
                )
              }
            >
              Turn off
            </button>
          </>
        ) : null}
        {place === "web" && phones > 0 ? test : null}
      </div>
      {result ? (
        <p role={result.problem ? "alert" : "status"} className={`mt-3 text-sm ${result.problem ? "text-danger" : "text-accent"}`}>
          {result.problem ?? result.done}
        </p>
      ) : null}
    </div>
  );
}
