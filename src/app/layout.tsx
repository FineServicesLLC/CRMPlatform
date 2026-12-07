import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Platform",
  description: "Leads, conversations, pipeline and automation in one place.",
  // On an iPhone, "Add to Home Screen" opens the site full screen like an app.
  appleWebApp: { capable: true, title: "FS CRM", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the page reach under the notch and home bar; padding keeps content clear of them.
  viewportFit: "cover",
  themeColor: "#16191d",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
