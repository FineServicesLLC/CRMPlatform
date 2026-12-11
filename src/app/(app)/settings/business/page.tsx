import type { Metadata } from "next";
import { Suspense } from "react";
import { getBusiness, TIME_ZONES } from "@/lib/business";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { BusinessForm } from "./business-form";

export const metadata: Metadata = { title: "Business" };

export default function BusinessPage() {
  return (
    <>
      <SettingsHeader active="Business" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="max-w-xl rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">Your business</h2>
          <p className="mb-5 mt-1 text-sm text-muted">Your business name shows across the app for everyone on your team.</p>
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <Details />
          </Suspense>
        </section>
      </div>
    </>
  );
}

async function Details() {
  const user = await requireUser();
  const business = await getBusiness(db(), { userId: user.userId, locationId: user.locationId });
  if (!business) return null;
  const zones = TIME_ZONES.includes(business.timezone) ? TIME_ZONES : [business.timezone, ...TIME_ZONES];
  return <BusinessForm business={business} timeZones={zones} canEdit={user.role === "admin"} />;
}
