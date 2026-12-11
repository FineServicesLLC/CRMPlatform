import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getPublicPage, type PublicPage, type Quote } from "@/lib/site-pages";
import { Compare } from "./compare";
import { PageForm } from "./page-form";

// Ad destinations do not need to be in search results.
export const metadata: Metadata = { title: { absolute: "Free quote" }, robots: { index: false, follow: false } };

/** Public: a landing page built in Funnels. No sign-in. */
export default function LandingPage({ params, searchParams }: PageProps<"/p/[slug]">) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-neutral-950 text-white [color-scheme:dark]">
      <Suspense fallback={<p className="p-8 text-sm text-white/60">Loading…</p>}>
        <Shown params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Black or white text, whichever reads better on the page's color. */
function textOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255).map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return light > 0.36 ? "#0a0a0a" : "#ffffff";
}

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

function Stars({ className = "" }: { className?: string }) {
  return (
    <span aria-label="5 stars" className={`tracking-[0.15em] text-amber-400 ${className}`}>
      ★★★★★
    </span>
  );
}

const TRACKED = ["utm_source", "utm_medium", "utm_campaign", "utm_content"] as const;

async function Shown({ params, searchParams }: Pick<PageProps<"/p/[slug]">, "params" | "searchParams">) {
  await connection();
  const { slug } = await params;
  const query = await searchParams;
  const tracking: Record<string, string> = {};
  for (const key of TRACKED) {
    const value = query[key];
    if (typeof value === "string" && value) tracking[key] = value.slice(0, 150);
  }
  const page = await getPublicPage(db(), slug);
  if (!page) notFound();
  const { content: c } = page;
  const onAccent = textOn(c.accent);
  const reviews: Quote[] = c.reviews.length ? c.reviews : (page.google?.reviews ?? []);
  const rating = page.google?.rating && page.google.count ? page.google : null;
  const cta = (
    <a
      href="#quote"
      className="inline-flex h-14 items-center justify-center rounded-xl px-7 text-lg font-extrabold shadow-lg transition-transform active:scale-[0.98]"
      style={{ background: c.accent, color: onAccent }}
    >
      {c.cta}
    </a>
  );

  return (
    <>
      {c.pixelId ? <Pixel id={c.pixelId} /> : null}

      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/10 bg-neutral-950/90 px-4 py-2.5 backdrop-blur">
        {c.logoImage ? (
          // eslint-disable-next-line @next/next/no-img-element -- the owner's own logo link, any host
          <img src={c.logoImage} alt={page.businessName} className="h-9 w-auto max-w-[60%] object-contain" />
        ) : (
          <span className="text-lg font-black tracking-tight">{page.businessName}</span>
        )}
        {c.phone ? (
          <a href={telHref(c.phone)} className="ml-auto rounded-full border border-white/25 px-3.5 py-1.5 text-sm font-bold">
            Call {c.phone}
          </a>
        ) : null}
      </header>

      <main className="flex-1">
        <section className="relative isolate overflow-hidden">
          {c.heroImage ? (
            // eslint-disable-next-line @next/next/no-img-element -- the owner's own photo link, any host
            <img src={c.heroImage} alt="" fetchPriority="high" className="absolute inset-0 -z-10 h-full w-full object-cover" />
          ) : null}
          <div className="absolute inset-0 -z-10 bg-gradient-to-b from-black/35 via-black/55 to-neutral-950" />
          <div className="mx-auto flex min-h-[78svh] max-w-3xl flex-col justify-end px-5 pb-10 pt-24">
            {c.tagline ? (
              <p className="text-sm font-extrabold uppercase tracking-[0.18em]" style={{ color: c.accent }}>
                {c.tagline}
              </p>
            ) : null}
            <h1 className="mt-2 text-balance text-4xl font-black leading-[1.05] tracking-tight sm:text-5xl">{c.headline}</h1>
            {c.subhead ? <p className="mt-4 max-w-xl text-pretty text-lg text-white/85">{c.subhead}</p> : null}
            <div className="mt-6 flex flex-wrap items-center gap-4">
              {cta}
              {rating ? (
                <span className="text-sm font-semibold text-white/90">
                  <Stars /> {rating.rating!.toFixed(1)} on Google
                </span>
              ) : null}
            </div>
            {c.badges.length ? (
              <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-2 text-sm font-semibold text-white/90 sm:flex sm:flex-wrap sm:gap-x-6">
                {c.badges.map((badge) => (
                  <li key={badge} className="flex items-center gap-2">
                    <span aria-hidden className="font-black" style={{ color: c.accent }}>
                      ✓
                    </span>
                    {badge}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>

        {c.beforeAfter.length ? (
          <section className="mx-auto max-w-5xl px-5 py-12">
            <h2 className="text-3xl font-black tracking-tight">Same floor. New look.</h2>
            <p className="mt-2 text-white/70">Real jobs we did, before and after.</p>
            <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {c.beforeAfter.map((pair) => (
                <Compare key={pair.after} before={pair.before} after={pair.after} label={pair.label} />
              ))}
            </div>
          </section>
        ) : null}

        {c.prices.length ? (
          <section className="border-y border-white/10 bg-neutral-900/60">
            <div className="mx-auto max-w-5xl px-5 py-12">
              <h2 className="text-3xl font-black tracking-tight">{c.pricesTitle || "Prices"}</h2>
              <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {c.prices.map((row) => (
                  <div key={row.name} className="rounded-2xl border border-white/10 bg-neutral-950 p-5">
                    <p className="text-sm font-bold uppercase tracking-wider text-white/70">{row.name}</p>
                    <p className="mt-1 text-3xl font-black" style={{ color: c.accent }}>
                      {row.price}
                    </p>
                    {row.note ? <p className="mt-2 text-sm text-white/75">{row.note}</p> : null}
                  </div>
                ))}
              </div>
              {c.priceNote ? <p className="mt-4 text-sm text-white/70">{c.priceNote}</p> : null}
            </div>
          </section>
        ) : null}

        {c.financing ? (
          <section style={{ background: c.accent, color: onAccent }}>
            <div className="mx-auto flex max-w-5xl flex-col items-start gap-4 px-5 py-10 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-balance text-2xl font-black leading-tight sm:text-3xl">{c.financing}</p>
              <a href="#quote" className="shrink-0 rounded-xl bg-neutral-950 px-6 py-3.5 text-base font-extrabold text-white">
                {c.cta}
              </a>
            </div>
          </section>
        ) : null}

        {reviews.length ? (
          <section className="mx-auto max-w-5xl px-5 py-12">
            <h2 className="text-3xl font-black tracking-tight">{c.reviewsTitle || "What customers say"}</h2>
            {rating ? (
              <p className="mt-2 text-white/80">
                <Stars /> {rating.rating!.toFixed(1)} from {rating.count} Google reviews
              </p>
            ) : null}
            <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {reviews.map((review) => (
                <li key={review.text} className="flex flex-col rounded-2xl border border-white/10 bg-neutral-900 p-5">
                  <Stars className="text-base" />
                  <blockquote className="mt-2 flex-1 text-base leading-relaxed text-white/90">“{review.text}”</blockquote>
                  {review.name ? <p className="mt-3 text-sm font-bold text-white/70">{review.name}</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section id="quote" className="scroll-mt-16 bg-neutral-100 text-neutral-900 [color-scheme:light]">
          <div className="mx-auto max-w-xl px-5 py-12">
            <h2 className="text-3xl font-black tracking-tight">{c.formTitle}</h2>
            {c.formIntro ? <p className="mt-2 text-base text-neutral-600">{c.formIntro}</p> : null}
            <div className="mt-6 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-neutral-200">
              {page.form ? (
                <PageForm
                  formSlug={page.form.slug}
                  pageSlug={page.slug}
                  questions={page.form.questions}
                  submitLabel={page.form.submitLabel}
                  accent={c.accent}
                  onAccent={onAccent}
                  tracking={tracking}
                />
              ) : c.phone ? (
                <a href={telHref(c.phone)} className="block text-center text-xl font-black">
                  Call or text {c.phone}
                </a>
              ) : (
                <p className="text-neutral-600">This page is being set up. Please check back soon.</p>
              )}
            </div>
            {c.phone && page.form ? (
              <p className="mt-4 text-center text-sm text-neutral-600">
                Rather talk?{" "}
                <a href={telHref(c.phone)} className="font-bold text-neutral-900 underline">
                  Call or text {c.phone}
                </a>
              </p>
            ) : null}
          </div>
        </section>
      </main>

      <Footer page={page} />

      {/* On a phone the button to the form stays in reach. */}
      <div className="sticky bottom-0 z-20 flex gap-2 border-t border-white/10 bg-neutral-950/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
        <a
          href="#quote"
          className="flex h-12 flex-1 items-center justify-center rounded-xl text-base font-extrabold"
          style={{ background: c.accent, color: onAccent }}
        >
          {c.cta}
        </a>
        {c.phone ? (
          <a href={telHref(c.phone)} aria-label={`Call ${c.phone}`} className="flex h-12 items-center rounded-xl border border-white/25 px-4 text-base font-bold">
            Call
          </a>
        ) : null}
      </div>
    </>
  );
}

function Footer({ page }: { page: PublicPage }) {
  const { content: c } = page;
  return (
    <footer className="border-t border-white/10 px-5 py-8 text-center text-sm text-white/60">
      <p className="font-bold text-white/80">{page.businessName}</p>
      {c.area ? <p className="mt-1">{c.area}</p> : null}
      {c.financing ? <p className="mt-3 text-xs">Payment plans are subject to credit approval.</p> : null}
      <p className="mt-3 text-xs">
        We only use what you send to answer your request.{" "}
        <Link href="/privacy" className="underline">
          Privacy policy
        </Link>
      </p>
    </footer>
  );
}

/** The Facebook Pixel, only on pages whose owner entered one. The ID is digits only, checked when saved. */
function Pixel({ id }: { id: string }) {
  if (!/^\d{8,20}$/.test(id)) return null;
  const code = `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${id}');fbq('track','PageView');`;
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
