/**
 * Instant quote math, shared by the server and the lead's browser so the price
 * on screen is the price that gets saved. No database or secrets in here.
 */

export type QuotePackage = { key: string; name: string; low: number; high: number; blurb: string };

/** The rooms a lead picks from. Garages come with a typical size they can change. */
export const ROOMS = {
  garage1: { label: "1-car garage", squareFeet: 260 },
  garage2: { label: "2-car garage", squareFeet: 480 },
  garage3: { label: "3-car garage", squareFeet: 700 },
  basement: { label: "Basement", squareFeet: null },
  other: { label: "Kitchen or other room", squareFeet: null },
} as const;
export type RoomKey = keyof typeof ROOMS;

const roundDown = (value: number) => Math.floor(value / 50) * 50;
const roundUp = (value: number) => Math.ceil(value / 50) * 50;

/** A floor's price range in whole dollars, to the nearest $50, never under the minimum job. */
export function priceFor(squareFeet: number, pack: Pick<QuotePackage, "low" | "high">, minimumJob = 0): { low: number; high: number } {
  const low = Math.max(roundDown(squareFeet * pack.low), minimumJob);
  const high = Math.max(roundUp(squareFeet * pack.high), low);
  return { low, high };
}

