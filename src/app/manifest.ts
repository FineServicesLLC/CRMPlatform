import type { MetadataRoute } from "next";
import { APP_NAME } from "@/lib/brand";
import { BAR_COLOR } from "@/lib/theme";

/**
 * Lets a phone add the site to its home screen and open it full screen, like
 * an installed app. No customer data is in here: it is the same for everyone.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: "Leads, conversations and pipeline in one place.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: BAR_COLOR.light.phone,
    theme_color: BAR_COLOR.light.phone,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
