import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/session";
import { signOutAction } from "../(auth)/actions";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col gap-6 border-b border-line bg-surface p-4 md:w-56 md:border-b-0 md:border-r">
        <Suspense fallback={<div className="h-10" />}>
          <Who />
        </Suspense>
        <nav className="flex gap-1 text-sm md:flex-col">
          <Link href="/contacts" className="rounded-md px-3 py-2 font-medium hover:bg-background">
            Contacts
          </Link>
        </nav>
        <form action={signOutAction} className="md:mt-auto">
          <button type="submit" className="rounded-md px-3 py-2 text-sm text-muted hover:bg-background">
            Sign out
          </button>
        </form>
      </aside>
      <main className="min-w-0 flex-1 p-6">{children}</main>
    </div>
  );
}

async function Who() {
  const user = await requireUser();
  return (
    <div className="px-3">
      <p className="truncate text-sm font-semibold">{user.locationName}</p>
      <p className="truncate text-xs text-muted">{user.name}</p>
    </div>
  );
}
