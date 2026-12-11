import type { Metadata, Viewport } from "next";
import { APP_NAME } from "@/lib/brand";
import "./globals.css";

export const metadata: Metadata = {
  // Each screen's own title comes first in the tab, then the product name.
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  applicationName: APP_NAME,
  description: "Leads, conversations, pipeline and automation in one place.",
  // On an iPhone, "Add to Home Screen" opens the site full screen like an app.
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "black" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the page reach under the notch and home bar; padding keeps content clear of them.
  viewportFit: "cover",
  themeColor: [
    { media: "(min-width: 48rem)", color: "#0b0d10" },
    { color: "#08090b" },
  ],
};

// Runs before the first paint so nobody sees a flash of the wrong look. Dark
// (Midnight) is the default; light only applies once someone picks it. The choice is remembered on the device and kept on their account.
const THEME_SCRIPT = `var t="dark";try{t=localStorage.getItem("theme")||"dark"}catch(e){}if(t==="dark")document.documentElement.dataset.theme="dark"`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
