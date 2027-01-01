import { Suspense } from "react";
import Link from "next/link";
import { LeadPush } from "@/components/lead-push";
import { Nav, PhoneTabs } from "@/components/nav";
import { ThemeSync } from "@/components/theme";
import { initials } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { kickWorkflows } from "@/lib/workflow-kick";
import { signOutAction } from "../(auth)/actions";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col md:h-dvh md:flex-row md:overflow-hidden">
      {/* On a phone: a slim, see-through bar with the business name and the
          account button. On a larger screen: the dark side menu. */}
      <aside className="sticky top-0 z-30 flex shrink-0 items-center justify-between gap-3 bg-surface/85 px-5 pb-1 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-foreground backdrop-blur-xl md:static md:w-56 md:flex-col md:items-stretch md:justify-start md:gap-4 md:overflow-y-auto md:bg-rail md:p-3 md:text-rail-text md:backdrop-blur-none">
        <Suspense fallback={<div className="h-11" />}>
          <Who />
        </Suspense>
        <Suspense>
          <Nav />
        </Suspense>
        <form action={signOutAction} className="hidden md:mt-auto md:block">
          <button type="submit" className="rounded-md px-3 py-2 text-sm text-rail-text/70 hover:bg-white/5">
            Sign out
          </button>
        </form>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col bg-surface pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:overflow-y-auto md:bg-transparent md:pb-0">
        <Suspense>
          <AdminLeadPush />
        </Suspense>
        {children}
      </main>
      <Suspense>
        <PhoneTabs />
      </Suspense>
    </div>
  );
}

/** In the iPhone app, offers an admin a notification for each new lead. Shows nothing in a browser. */
async function AdminLeadPush() {
  const user = await requireUser();
  return user.role === "admin" ? <LeadPush userId={user.userId} /> : null;
}

async function Who() {
  const user = await requireUser();
  // Every screen a signed-in person opens also moves the automations along.
  kickWorkflows();
  return (
    <>
      <ThemeSync theme={user.theme} />
      <div className="min-w-0 md:rounded-md md:bg-white/5 md:px-3 md:py-2">
        <p className="truncate text-sm font-semibold text-muted md:text-white">{user.locationName}</p>
        <p className="hidden truncate text-xs md:block">{user.name}</p>
      </div>
      {/* Account, settings and everything that is not a tab, one thumb tap away. */}
      <Link
        href="/more"
        aria-label="Account and more"
        className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-base font-bold text-on-accent md:hidden"
      >
        {initials(user.name)}
      </Link>
    </>
  );
}
