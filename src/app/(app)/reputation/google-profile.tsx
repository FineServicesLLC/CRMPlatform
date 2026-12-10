import { ACTIVITY_DAYS, type ProfileView } from "@/lib/google-profile";
import { formatAgo } from "@/lib/format";
import { chooseProfileAction, disconnectProfileAction, refreshProfileAction } from "./actions";
import { ListingLookup } from "./settings-forms";

const card = "rounded-lg border border-line bg-background";
const quiet = "h-9 rounded-md border border-line px-3 text-xs font-medium text-muted hover:text-foreground";
const primary = "flex h-10 w-fit items-center rounded-md bg-accent px-4 text-sm font-semibold text-on-accent";

function Stars({ count }: { count: number }) {
  return (
    <span aria-label={`${count} out of 5 stars`} className="whitespace-nowrap text-sm tracking-tight">
      <span aria-hidden className="text-amber-500">
        {"★".repeat(count)}
      </span>
      <span aria-hidden className="text-line">
        {"★".repeat(5 - count)}
      </span>
    </span>
  );
}

const whole = (value: number) => value.toLocaleString("en-US");

/** The business's Google profile on the Reputation page: rating, reviews and activity. */
export function GoogleProfile({
  profile,
  admin,
  ready,
  notice,
  listing,
}: {
  profile: ProfileView | null;
  admin: boolean;
  /** Google sign-in is switched on for this site. */
  ready: boolean;
  notice: { kind: "error" | "status"; text: string } | null;
  /** Google's own card for the business, looked up by name. */
  listing: { lookup: string; typed: boolean; frameUrl: string | null };
}) {
  const snapshot = profile?.snapshot ?? null;
  const waiting = snapshot?.reviews.filter((review) => !review.reply).length ?? 0;

  return (
    <section className={`${card} p-5`} aria-label="Google profile">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Your Google profile</h2>
          <p className="mt-0.5 break-words text-xs text-muted">
            {profile?.title
              ? `${profile.title}${profile.fetchedAt ? ` · updated ${formatAgo(profile.fetchedAt)}` : ""}`
              : "Your listing as people see it on Google, live."}
          </p>
        </div>
        {profile && admin ? (
          <div className="flex flex-wrap gap-2">
            <form action={refreshProfileAction}>
              <button type="submit" className={quiet}>
                {profile.title ? "Refresh" : "Check again"}
              </button>
            </form>
            <form action={disconnectProfileAction}>
              <button type="submit" className={quiet}>
                Disconnect
              </button>
            </form>
          </div>
        ) : null}
      </div>

      {listing.frameUrl ? (
        <div className="mt-4 overflow-hidden rounded-md border border-line">
          {/* Google's own live card: name, stars, review count and the map. Nothing here is a copy. */}
          <iframe
            title="Your business on Google Maps"
            src={listing.frameUrl}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            allowFullScreen
            className="block h-72 w-full border-0 md:h-80"
          />
        </div>
      ) : null}
      {admin ? (
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer">{listing.frameUrl ? "Not showing your business?" : "Show your Google listing here"}</summary>
          <ListingLookup listing={listing.lookup} />
        </details>
      ) : null}

      {notice ? (
        <p role={notice.kind === "error" ? "alert" : "status"} className={`mt-4 rounded-md border border-line bg-surface p-3 text-sm ${notice.kind === "error" ? "text-danger" : ""}`}>
          {notice.text}
        </p>
      ) : null}
      {profile?.problem ? <p className="mt-4 rounded-md border border-line bg-surface p-3 text-sm">{profile.problem}</p> : null}

      {!profile ? (
        <div className="mt-4">
          {!admin ? (
            <p className="text-sm text-muted">An admin can connect the Google profile here.</p>
          ) : ready ? (
            <>
              {/* A full page load on purpose: this leaves the app for Google's sign-in. */}
              <p className="mb-3 text-sm">
                Connect your profile to add each review with your replies, and how many people viewed, called and asked for directions.
              </p>
              <a href="/api/google-profile/start" className={primary}>
                Connect Google profile
              </a>
              <p className="mt-3 text-xs text-muted">
                Sign in with the Google account that manages your Business Profile. We only read it. Nothing on your profile is changed.
              </p>
            </>
          ) : (
            <p className="rounded-md border border-line bg-surface p-3 text-sm">Each review with your replies, plus views, calls and direction requests, show here once Google sign-in is switched on for this site.</p>
          )}
        </div>
      ) : null}

      {profile && !profile.title && profile.choices.length > 0 ? (
        <form action={chooseProfileAction} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
            You manage more than one profile. Which one is this business?
            <select name="name" className="h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground" disabled={!admin}>
              {profile.choices.map((choice) => (
                <option key={choice.name} value={choice.name}>
                  {choice.title}
                </option>
              ))}
            </select>
          </label>
          {admin ? (
            <button type="submit" className={primary}>
              Use this profile
            </button>
          ) : null}
        </form>
      ) : null}

      {snapshot ? (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <div className="rounded-md border border-line p-3">
              <dt className="text-xs text-muted">Rating</dt>
              <dd className="text-2xl font-semibold">
                {snapshot.rating ? snapshot.rating.toFixed(1) : "–"}
                {snapshot.rating ? (
                  <span aria-hidden className="ml-1 text-base text-amber-500">
                    ★
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="rounded-md border border-line p-3">
              <dt className="text-xs text-muted">Reviews</dt>
              <dd className="text-2xl font-semibold">{whole(snapshot.reviewCount)}</dd>
            </div>
            {(
              [
                ["Profile views", snapshot.activity?.views],
                ["Calls", snapshot.activity?.calls],
                ["Website visits", snapshot.activity?.website],
                ["Direction requests", snapshot.activity?.directions],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-md border border-line p-3">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="text-2xl font-semibold">{value === undefined ? "–" : whole(value)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted">
            {snapshot.activity
              ? `Views, calls, website visits and direction requests are for the last ${ACTIVITY_DAYS} days, as counted by Google.`
              : "Views, calls and directions are not available right now."}
          </p>

          <h3 className="mt-5 flex flex-wrap items-center gap-2 text-sm font-semibold">
            Latest reviews
            {waiting > 0 ? (
              <span className="rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                {waiting} waiting on your reply
              </span>
            ) : null}
          </h3>
          {snapshot.reviews.length ? (
            <ul className="mt-2 divide-y divide-line border-y border-line text-sm">
              {snapshot.reviews.map((review) => (
                <li key={review.id} className="py-3">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium">{review.name}</span>
                    <Stars count={review.stars} />
                    {review.at ? <span className="text-xs text-muted">{formatAgo(new Date(review.at))}</span> : null}
                  </p>
                  {review.comment ? (
                    <p className="mt-1 whitespace-pre-wrap break-words text-muted">{review.comment}</p>
                  ) : (
                    <p className="mt-1 text-xs text-muted">Left stars without writing anything.</p>
                  )}
                  {review.reply ? (
                    <p className="mt-2 whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-xs text-muted">
                      <span className="font-semibold text-foreground">You replied: </span>
                      {review.reply}
                    </p>
                  ) : review.replyUrl ? (
                    <a href={review.replyUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs font-medium text-accent underline">
                      Reply on Google
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">No reviews yet.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
