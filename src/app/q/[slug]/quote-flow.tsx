"use client";

import { useMemo, useState, useTransition } from "react";
import { priceFor, ROOMS, type RoomKey } from "@/lib/quote-pricing";
import type { PublicQuote, Slot } from "@/lib/quotes";
import { bookQuoteAction } from "./actions";

const inputClass =
  "h-12 w-full rounded-md border border-line bg-background px-3 text-base text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const smallInput =
  "h-12 w-24 rounded-md border border-line bg-background px-3 text-base text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex flex-col gap-1 text-sm font-medium";
const money = (value: number) => `$${value.toLocaleString("en-US")}`;
const stepTitle = "text-lg font-semibold";
const DAYS_SHOWN = 5;

type Booked = { when: string; visitName: string; packageName: string; low: number; high: number; thanks: string | null };

export function QuoteFlow({ quote, token }: { quote: PublicQuote; token: string }) {
  const [room, setRoom] = useState<RoomKey | "">("");
  const [feet, setFeet] = useState("");
  const [length, setLength] = useState("");
  const [width, setWidth] = useState("");
  const [packageKey, setPackageKey] = useState("");
  const [slots, setSlots] = useState<Slot[]>(quote.slots);
  const [start, setStart] = useState("");
  const [moreDays, setMoreDays] = useState(false);
  const [error, setError] = useState("");
  const [booked, setBooked] = useState<Booked | null>(null);
  const [pending, startTransition] = useTransition();

  const squareFeet = Number(feet);
  const sizeOk = Number.isInteger(squareFeet) && squareFeet >= 50 && squareFeet <= 20000;
  const chosen = quote.packages.find((pack) => pack.key === packageKey);
  const chosenSlot = slots.find((slot) => slot.start === start);

  const days = useMemo(() => {
    const grouped = new Map<string, Slot[]>();
    for (const slot of slots) grouped.set(slot.day, [...(grouped.get(slot.day) ?? []), slot]);
    return [...grouped.entries()];
  }, [slots]);

  function pickRoom(key: RoomKey) {
    setRoom(key);
    const typical = ROOMS[key].squareFeet;
    setFeet(typical ? String(typical) : "");
    setLength("");
    setWidth("");
  }

  function measure(nextLength: string, nextWidth: string) {
    setLength(nextLength);
    setWidth(nextWidth);
    const area = Math.round(Number(nextLength) * Number(nextWidth));
    if (area > 0) setFeet(String(area));
  }

  function submit(form: FormData) {
    setError("");
    const values: Record<string, string> = { slug: quote.slug, token, room, squareFeet: feet, package: packageKey, start };
    for (const [key, value] of form.entries()) if (typeof value === "string") values[key] = value;
    startTransition(async () => {
      const answer = await bookQuoteAction(values);
      if (answer.ok) {
        setBooked(answer);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setError(answer.error);
      if (answer.slots) {
        setSlots(answer.slots);
        setStart("");
      }
    });
  }

  if (booked) {
    return (
      <section role="status" className="rounded-lg border border-accent bg-accent/10 p-5">
        <p className="text-lg font-semibold">You&apos;re booked: {booked.when}</p>
        <p className="mt-2 text-base">
          {booked.visitName} for a {booked.packageName.toLowerCase()} floor, about {money(booked.low)} to {money(booked.high)}.
        </p>
        <p className="mt-2 text-base text-muted">
          {booked.thanks ?? "We'll text you before we head over. Your exact price is set at the visit, once we've measured and checked your concrete."}
        </p>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="step-room" className="flex flex-col gap-3">
        <h2 id="step-room" className={stepTitle}>
          1. What floor is it?
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(Object.keys(ROOMS) as RoomKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => pickRoom(key)}
              aria-pressed={room === key}
              className={`min-h-12 rounded-md border px-3 py-2 text-left text-sm font-medium ${
                room === key ? "border-accent bg-accent/10 text-foreground" : "border-line bg-background"
              }`}
            >
              {ROOMS[key].label}
            </button>
          ))}
        </div>
        {room ? (
          <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
            <label className={labelClass}>
              About how many square feet?
              <input
                value={feet}
                onChange={(event) => setFeet(event.target.value.replace(/\D/g, "").slice(0, 5))}
                inputMode="numeric"
                placeholder="e.g. 600"
                className={inputClass}
              />
            </label>
            {ROOMS[room].squareFeet ? (
              <p className="text-xs text-muted">That&apos;s a typical {ROOMS[room].label.toLowerCase()}. Change it if yours is bigger or smaller.</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-full text-xs text-muted">Not sure? Type the length and width in feet:</span>
              <input
                value={length}
                onChange={(event) => measure(event.target.value.replace(/[^\d.]/g, "").slice(0, 5), width)}
                inputMode="decimal"
                aria-label="Length in feet"
                placeholder="Length"
                className={smallInput}
              />
              <span>×</span>
              <input
                value={width}
                onChange={(event) => measure(length, event.target.value.replace(/[^\d.]/g, "").slice(0, 5))}
                inputMode="decimal"
                aria-label="Width in feet"
                placeholder="Width"
                className={smallInput}
              />
            </div>
          </div>
        ) : null}
      </section>

      {room && sizeOk ? (
        <section aria-labelledby="step-price" className="flex flex-col gap-3">
          <h2 id="step-price" className={stepTitle}>
            2. Your price for about {squareFeet.toLocaleString("en-US")} sq ft
          </h2>
          <div className="flex flex-col gap-3">
            {quote.packages.map((pack) => {
              const price = priceFor(squareFeet, pack, quote.minimumJob);
              const picked = pack.key === packageKey;
              return (
                <button
                  key={pack.key}
                  type="button"
                  onClick={() => setPackageKey(pack.key)}
                  aria-pressed={picked}
                  className={`flex flex-col gap-1 rounded-lg border p-4 text-left ${picked ? "border-accent bg-accent/10" : "border-line bg-background"}`}
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-base font-semibold">{pack.name}</span>
                    <span className="text-xl font-semibold tabular-nums">
                      {money(price.low)} to {money(price.high)}
                    </span>
                  </span>
                  {pack.blurb ? <span className="text-sm text-muted">{pack.blurb}</span> : null}
                  <span className="text-xs text-muted">
                    ${pack.low} to ${pack.high} a sq ft{quote.minimumJob ? `, ${money(quote.minimumJob)} minimum` : ""}
                  </span>
                  <span className={`mt-1 text-sm font-semibold ${picked ? "text-accent" : "text-foreground"}`}>
                    {picked ? "✓ Picked" : `Pick ${pack.name}`}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {chosen ? (
        <section aria-labelledby="step-time" className="flex flex-col gap-3">
          <h2 id="step-time" className={stepTitle}>
            3. Pick a time for your {quote.visitName.toLowerCase()}
          </h2>
          {days.length ? (
            <>
              {(moreDays ? days : days.slice(0, DAYS_SHOWN)).map(([day, daySlots]) => (
                <div key={day} className="flex flex-col gap-2">
                  <p className="text-sm font-semibold">{day}</p>
                  <div className="flex flex-wrap gap-2">
                    {daySlots.map((slot) => (
                      <button
                        key={slot.start}
                        type="button"
                        onClick={() => setStart(slot.start)}
                        aria-pressed={slot.start === start}
                        className={`h-11 min-w-20 rounded-md border px-3 text-sm font-medium ${
                          slot.start === start ? "border-accent bg-accent text-on-accent" : "border-line bg-background"
                        }`}
                      >
                        {slot.time}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {days.length > DAYS_SHOWN && !moreDays ? (
                <button type="button" onClick={() => setMoreDays(true)} className="self-start text-sm font-semibold text-accent underline">
                  Show more days
                </button>
              ) : null}
            </>
          ) : (
            <p className="rounded-md bg-surface p-4 text-sm">The calendar is full right now. Please call us and we&apos;ll fit you in.</p>
          )}
        </section>
      ) : null}

      {chosen && chosenSlot ? (
        <form action={submit} aria-labelledby="step-details" className="flex flex-col gap-4">
          <h2 id="step-details" className={stepTitle}>
            4. {quote.known ? "Where's the job?" : "Where's the job, and how do we reach you?"}
          </h2>
          <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>
              Website
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
          {quote.known ? null : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className={labelClass}>
                  First name
                  <input name="firstName" required autoComplete="given-name" className={inputClass} />
                </label>
                <label className={labelClass}>
                  Last name
                  <input name="lastName" autoComplete="family-name" className={inputClass} />
                </label>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className={labelClass}>
                  Phone
                  <input name="phone" type="tel" required inputMode="tel" autoComplete="tel" className={inputClass} />
                </label>
                <label className={labelClass}>
                  <span>
                    Email <span className="font-normal text-muted">(optional)</span>
                  </span>
                  <input name="email" type="email" autoComplete="email" className={inputClass} />
                </label>
              </div>
            </>
          )}
          <label className={labelClass}>
            Street address
            <input name="address" required autoComplete="street-address" className={inputClass} />
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-4">
            <label className={labelClass}>
              City
              <input name="city" autoComplete="address-level2" className={inputClass} />
            </label>
            <label className={labelClass}>
              ZIP
              <input name="zip" inputMode="numeric" autoComplete="postal-code" className={inputClass} />
            </label>
          </div>
          <label className={labelClass}>
            <span>
              Anything we should know? <span className="font-normal text-muted">(optional)</span>
            </span>
            <textarea name="notes" rows={3} placeholder="Cracks, old coating, when you'd like it done…" className={`${inputClass} h-auto py-2`} />
          </label>
          {quote.known ? null : (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="textOk" className="mt-1" />
              <span>It&apos;s OK to text me about my visit. Message and data rates may apply. Reply STOP to opt out.</span>
            </label>
          )}
          {quote.terms ? (
            <label className="flex items-start gap-2 rounded-md bg-surface p-3 text-sm">
              <input type="checkbox" name="agree" required className="mt-1" />
              <span>{quote.terms}</span>
            </label>
          ) : null}
          <div className="rounded-md border border-line p-3 text-sm">
            <p className="font-semibold">
              {chosen.name}, about {money(priceFor(squareFeet, chosen, quote.minimumJob).low)} to{" "}
              {money(priceFor(squareFeet, chosen, quote.minimumJob).high)}
            </p>
            <p className="text-muted">
              {quote.visitName}: {chosenSlot.day} at {chosenSlot.time}
            </p>
          </div>
          {error ? (
            <p role="alert" className="rounded-md bg-danger/10 p-3 text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={pending} className="h-12 rounded-md bg-accent px-5 text-base font-semibold text-on-accent disabled:opacity-60">
            {pending ? "Booking…" : "Book my visit"}
          </button>
        </form>
      ) : error ? (
        <p role="alert" className="rounded-md bg-danger/10 p-3 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
