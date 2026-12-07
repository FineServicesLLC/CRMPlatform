import Image from "next/image";
import { APP_NAME } from "@/lib/brand";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <p className="flex items-center gap-3 text-2xl font-semibold tracking-tight">
        <Image src="/icons/icon-192.png" alt="" width={44} height={44} className="rounded-xl" priority />
        {APP_NAME}
      </p>
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-7 shadow-sm">{children}</div>
    </main>
  );
}
