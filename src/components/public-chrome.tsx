import Image from "next/image";
import Link from "next/link";
import { APP_NAME } from "@/lib/brand";

/** The top bar on public pages: the name on the left, sign in and trial on the right. */
export function PublicHeader() {
  return (
    <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 pb-2 pt-[calc(env(safe-area-inset-top)+1rem)] md:px-8">
      <Link href="/" className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
        <Image src="/icons/icon-192.png" alt="" width={32} height={32} className="rounded-lg" priority />
        {APP_NAME}
      </Link>
      <nav className="flex items-center gap-1 text-sm font-medium">
        <Link href="/sign-in" className="rounded-md px-3 py-2.5 text-foreground/80 hover:text-foreground">
          Sign in
        </Link>
        <Link
          href="/sign-up"
          className="hidden rounded-md bg-accent px-3.5 py-2.5 font-semibold text-on-accent transition-transform active:scale-[0.97] sm:inline-block"
        >
          Start free trial
        </Link>
      </nav>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-8 text-sm text-muted md:px-8">
      <p>Pipeline HQ by Fine Services LLC</p>
      <nav className="flex gap-5">
        <Link href="/privacy" className="hover:text-foreground">
          Privacy
        </Link>
        <Link href="/sign-in" className="hover:text-foreground">
          Sign in
        </Link>
      </nav>
    </footer>
  );
}
