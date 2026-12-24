export type Theme = "light" | "dark";

/**
 * Where a device remembers the look. The name changed when Light became the
 * default: under the old name, "theme", every device had "dark" saved
 * without anyone picking it.
 */
export const THEME_KEY = "look";

/** The browser's own bars: the page color on a phone, the side menu's on a wide screen. */
export const BAR_COLOR: Record<Theme, { phone: string; wide: string }> = {
  light: { phone: "#f2f2f7", wide: "#16191d" },
  dark: { phone: "#08090b", wide: "#0b0d10" },
};

type StatusBarBridge = {
  isPluginAvailable?: (name: string) => boolean;
  nativePromise?: (plugin: string, method: string, options: unknown) => Promise<unknown>;
};

/**
 * In the iPhone app, sets the clock and battery to dark on Light and white on
 * Dark. Left alone they follow the phone's own setting, so a phone in dark
 * mode would show white on our light page. Does nothing in a browser.
 */
export function matchStatusBar(theme: Theme): void {
  const bridge = (globalThis as { Capacitor?: StatusBarBridge }).Capacitor;
  if (!bridge?.nativePromise || !bridge.isPluginAvailable?.("SystemBars")) return;
  // Capacitor names the style after the page behind the bar.
  bridge.nativePromise("SystemBars", "setStyle", { style: theme === "dark" ? "DARK" : "LIGHT" }).catch(() => {});
}

/**
 * Runs before the first paint so nobody sees a flash of the wrong look. Light
 * unless this device's person picked Dark. It also covers the signed-out
 * screens, which have no account to ask.
 */
export const THEME_SCRIPT = `var d=false;try{d=localStorage.getItem("${THEME_KEY}")==="dark"}catch(e){}if(d)document.documentElement.dataset.theme="dark";try{var c=window.Capacitor;if(c&&c.nativePromise&&c.isPluginAvailable("SystemBars"))c.nativePromise("SystemBars","setStyle",{style:d?"DARK":"LIGHT"}).catch(function(){})}catch(e){}`;
