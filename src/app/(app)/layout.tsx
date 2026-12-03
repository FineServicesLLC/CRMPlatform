import { Suspense } from "react";
import { Nav } from "@/components/nav";
import { requireUser } from "@/lib/session";
import { signOutAction } from "../(auth)/actions";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col md:h-dvh md:flex-row md:overflow-hidden">
      <aside className="flex shrink-0 flex-col gap-4 bg-rail p-3 text-rail-text md:w-56 md:overflow-y-auto">
        <Suspense fallback={<div className="h-12" />}>
          <Who />
        </Suspense>
        <Suspense>
          <Nav />
        </Suspense>
        <form action={signOutAction} className="md:mt-auto">
          <button type="submit" className="rounded-md px-3 py-2 text-sm text-rail-text/70 hover:bg-white/5">
            Sign out
          </button>
        </form>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col md:overflow-y-auto">{children}</main>
    </div>
  );
}

async function Who() {
  const user = await requireUser();
  return (
    <div className="rounded-md bg-white/5 px-3 py-2">
      <p className="truncate text-sm font-semibold text-white">{user.locationName}</p>
      <p className="truncate text-xs">{user.name}</p>
    </div>
  );
}
