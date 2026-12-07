import { Suspense } from "react";
import Link from "next/link";
import { Nav, PhoneTabs } from "@/components/nav";
import { ThemeSync } from "@/components/theme";
import { requireUser } from "@/lib/session";
import { kickWorkflows } from "@/lib/workflow-kick";
import { signOutAction } from "../(auth)/actions";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col md:h-dvh md:flex-row md:overflow-hidden">
      <aside className="sticky top-0 z-30 flex shrink-0 items-center justify-between gap-3 bg-rail px-3 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-rail-text md:static md:w-56 md:flex-col md:items-stretch md:justify-start md:gap-4 md:overflow-y-auto md:p-3">
        <Suspense fallback={<div className="h-12" />}>
          <Who />
        </Suspense>
        <Suspense>
          <Nav />
        </Suspense>
        <div className="flex shrink-0 items-center md:mt-auto">
          <Link href="/more" className="rounded-md px-3 py-2 text-sm text-rail-text/70 hover:bg-white/5 md:hidden">
            More
          </Link>
          <form action={signOutAction}>
            <button type="submit" className="rounded-md px-3 py-2 text-sm text-rail-text/70 hover:bg-white/5">
              Sign out
            </button>
          </form>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:overflow-y-auto md:pb-0">
        {children}
      </main>
      <Suspense>
        <PhoneTabs />
      </Suspense>
    </div>
  );
}

async function Who() {
  const user = await requireUser();
  // Every screen a signed-in person opens also moves the automations along.
  kickWorkflows();
  return (
    <div className="min-w-0 rounded-md bg-white/5 px-3 py-2">
      <ThemeSync theme={user.theme} />
      <p className="truncate text-sm font-semibold text-white">{user.locationName}</p>
      <p className="truncate text-xs">{user.name}</p>
    </div>
  );
}
