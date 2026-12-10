import type { Metadata, Viewport } from "next";
import { APP_NAME } from "@/lib/brand";
import "./globals.css";

export const metadata: Metadata = {
  // Each screen's own title comes first in the tab, then the product name.
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  applicationName: APP_NAME,
  description: "Leads, conversations, pipeline and automation in one place.",
  // On an iPhone, "Add to Home Screen" opens the site full screen like an app.
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the page reach under the notch and home bar; padding keeps content clear of them.
  viewportFit: "cover",
  themeColor: [
    { media: "(min-width: 48rem)", color: "#16191d" },
    { color: "#f2f2f7" },
  ],
};

// Runs before the first paint so a person who chose dark never sees a flash
// of light. The choice is remembered on the device and kept on their account.
const THEME_SCRIPT = `try{if(localStorage.getItem("theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;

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
