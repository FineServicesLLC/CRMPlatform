import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { listForms } from "@/lib/forms";
import { getPage, LIMITS } from "@/lib/site-pages";
import { requireUser } from "@/lib/session";
import { CopyLink } from "../../copy-link";
import { deletePageAction, updatePageAction } from "../actions";

export const metadata: Metadata = { title: "Landing page" };

export default function PageEditor({ params }: PageProps<"/sites/pages/[id]">) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <Link href="/sites/pages" className="text-sm text-muted hover:text-foreground">
          ‹ Funnels
        </Link>
        <h1 className="text-lg font-semibold">Landing page</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Editor params={params} />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";
const PHOTO_HINT = "Paste a photo link: from Media (switch its link on and copy it) or from your website.";

function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className={`${card} flex min-w-0 flex-col gap-3 p-4`}>
      <legend className="sr-only">{title}</legend>
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      </div>
      {children}
    </fieldset>
  );
}

function Box({ label, name, value, placeholder, long }: { label: string; name: string; value: string; placeholder?: string; long?: boolean }) {
  return (
    <label className={labelClass}>
      {label}
      {long ? (
        <textarea name={name} rows={3} defaultValue={value} placeholder={placeholder} className={`${inputClass} h-auto py-2`} />
      ) : (
        <input name={name} defaultValue={value} placeholder={placeholder} autoComplete="off" className={inputClass} />
      )}
    </label>
  );
}

async function Editor({ params }: Pick<PageProps<"/sites/pages/[id]">, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const actor = { userId: user.userId, locationId: user.locationId };
  const page = await getPage(db(), actor, id);
  if (!page) notFound();
  const forms = await listForms(db(), actor);
  const admin = user.role === "admin";
  const c = page.content;
  const form = forms.find((each) => each.id === page.formId);

  const status = (
    <section className={`${card} p-4`}>
      <h2 className="break-words text-base font-semibold">{page.name}</h2>
      <p className="mb-2 text-xs text-muted">
        {page.isActive
          ? "On. Use this link as your ad's destination, or share it in a text, on your website or a QR code."
          : "Off: the link shows nothing until you switch the page back on."}
      </p>
      <CopyLink path={`/p/${page.slug}`} />
      {form ? (
        <p className="mt-3 text-xs text-muted">
          Leads come in through the form{" "}
          <Link href={`/sites/${form.id}`} className="font-medium text-accent hover:underline">
            {form.name}
          </Link>
          {form.isActive ? "" : " (switched off: switch it on so the page can take leads)"}. Change its questions there.
        </p>
      ) : (
        <p className="mt-3 text-xs text-danger">No form is built in, so the page shows only your phone number. Pick one below.</p>
      )}
    </section>
  );

  if (!admin) {
    return <div className="flex flex-col gap-4">{status}</div>;
  }

  const pairs = Array.from({ length: LIMITS.beforeAfter }, (_, index) => c.beforeAfter[index] ?? { before: "", after: "", label: "" });
  const prices = Array.from({ length: LIMITS.prices }, (_, index) => c.prices[index] ?? { name: "", price: "", note: "" });
  const reviews = Array.from({ length: LIMITS.reviews }, (_, index) => c.reviews[index] ?? { text: "", name: "" });
  const badges = Array.from({ length: LIMITS.badges }, (_, index) => c.badges[index] ?? "");

  return (
    <div className="flex flex-col gap-4">
      {status}
      <ActionForm action={updatePageAction} submitLabel="Save page" className="flex flex-col gap-4">
        <input type="hidden" name="id" value={page.id} />

        <Part title="Page">
          <div className="grid gap-3 md:grid-cols-2">
            <Box label="Name (only you see this)" name="name" value={page.name} />
            <label className={labelClass}>
              Form built into the page
              <select name="formId" defaultValue={page.formId ?? ""} className={inputClass}>
                <option value="">No form (show the phone number)</option>
                {forms.map((each) => (
                  <option key={each.id} value={each.id}>
                    {each.name}
                    {each.isActive ? "" : " (off)"}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="isActive" defaultChecked={page.isActive} /> Page is on
            </label>
          </div>
        </Part>

        <Part title="Top of the page" hint="The first thing people see after tapping your ad.">
          <div className="grid gap-3 md:grid-cols-2">
            <Box label="Short line above the headline (your slogan)" name="tagline" value={c.tagline} />
            <Box label="Headline" name="headline" value={c.headline} />
            <div className="md:col-span-2">
              <Box label="A sentence under the headline" name="subhead" value={c.subhead} long />
            </div>
            <Box label="Top photo link" name="heroImage" value={c.heroImage} placeholder="https://..." />
            <Box label="Logo link (light logo, it sits on black)" name="logoImage" value={c.logoImage} placeholder="https://..." />
            <Box label="Button words" name="cta" value={c.cta} />
            <label className={labelClass}>
              Button color
              <span className="flex items-center gap-2">
                <input type="color" name="accent" defaultValue={c.accent} className="h-10 w-14 rounded-md border border-line bg-background" />
                <span className="text-xs">Buttons and highlights</span>
              </span>
            </label>
            <Box label="Phone number shown" name="phone" value={c.phone} />
            <Box label="Where you work" name="area" value={c.area} placeholder="Chicago and 50 miles around" />
          </div>
          <p className="text-xs text-muted">{PHOTO_HINT}</p>
          <div className="grid gap-3 md:grid-cols-4">
            {badges.map((badge, index) => (
              <Box key={index} label={`Promise ${index + 1}`} name={`badge_${index}`} value={badge} placeholder={index ? "" : "Free estimate"} />
            ))}
          </div>
        </Part>

        <Part title="Before and after" hint="Same floor, before and after, from the same spot. Leave a row empty to hide it.">
          {pairs.map((pair, index) => (
            <div key={index} className="grid gap-3 border-t border-line pt-3 first-of-type:border-0 first-of-type:pt-0 md:grid-cols-3">
              <Box label={`Before photo ${index + 1}`} name={`before_${index}`} value={pair.before} placeholder="https://..." />
              <Box label={`After photo ${index + 1}`} name={`after_${index}`} value={pair.after} placeholder="https://..." />
              <Box label="Caption" name={`pair_${index}`} value={pair.label} placeholder="Gray flake, 2-car garage" />
            </div>
          ))}
        </Part>

        <Part title="Prices" hint="Leave a row empty to hide it. With no rows, the price part is hidden.">
          <Box label="Title" name="pricesTitle" value={c.pricesTitle} />
          {prices.map((row, index) => (
            <div key={index} className="grid gap-3 md:grid-cols-3">
              <Box label={`Finish ${index + 1}`} name={`priceName_${index}`} value={row.name} placeholder="Flake" />
              <Box label="Price" name={`price_${index}`} value={row.price} placeholder="$6-8 / sq ft" />
              <Box label="Note" name={`priceNote_${index}`} value={row.note} />
            </div>
          ))}
          <Box label="Small print under the prices" name="priceNote" value={c.priceNote} />
          <Box label="Payment plan line (leave empty to hide)" name="financing" value={c.financing} placeholder="90 days same as cash, subject to credit approval" />
        </Part>

        <Part title="Reviews" hint="Copy real reviews word for word. If you leave these empty, 5-star reviews from your connected Google profile are shown.">
          <Box label="Title" name="reviewsTitle" value={c.reviewsTitle} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="googleReviews" defaultChecked={c.googleReviews} /> Show your Google rating (and Google reviews when none are typed here)
          </label>
          {reviews.map((review, index) => (
            <div key={index} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_12rem]">
              <Box label={`Review ${index + 1}`} name={`review_${index}`} value={review.text} long />
              <Box label="Name" name={`reviewer_${index}`} value={review.name} placeholder="Angel S." />
            </div>
          ))}
        </Part>

        <Part title="Quote form part">
          <div className="grid gap-3 md:grid-cols-2">
            <Box label="Title" name="formTitle" value={c.formTitle} />
            <Box label="Line under the title" name="formIntro" value={c.formIntro} />
          </div>
        </Part>

        <Part title="Ads tracking" hint="Optional. Counts page visits and leads for your Facebook ads.">
          <Box label="Facebook Pixel ID" name="pixelId" value={c.pixelId} placeholder="1312515880866719" />
        </Part>
      </ActionForm>

      <details className={`${card} p-4 text-sm`}>
        <summary className="cursor-pointer text-muted">Delete this page</summary>
        <form action={deletePageAction} className="mt-3">
          <input type="hidden" name="id" value={page.id} />
          <p className="mb-3 text-muted">The page and its link are removed. Its form, and the leads it brought in, stay.</p>
          <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
            Delete page
          </button>
        </form>
      </details>
    </div>
  );
}
