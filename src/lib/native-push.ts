/**
 * The iPhone app's notification plugin, as seen from this site. The app loads
 * the site and injects a small bridge into the page; in a browser none of this
 * exists. Called through the bare bridge because the site does not bundle
 * Capacitor's own library.
 */
type Listener = { remove: () => Promise<void> };
export type PushBridge = {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
  addListener?: (plugin: string, event: string, callback: (data: unknown) => void) => Listener;
};

const PLUGIN = "PushNotifications";
const ON = "leadPushUser";
const TOKEN = "leadPushToken";
const LATER = "leadPushLater";

const bridge = () => (globalThis as { Capacitor?: PushBridge }).Capacitor;

/** "web": a browser. "old": an app build from before notifications. "ready": can be turned on. */
export type PushPlace = "web" | "old" | "ready";

export function pushPlace(cap: PushBridge | undefined = bridge()): PushPlace {
  if (!cap?.isNativePlatform?.()) return "web";
  return cap.isPluginAvailable?.(PLUGIN) && cap.nativePromise && cap.addListener ? "ready" : "old";
}

/** Asks iOS for this phone's push address. */
export function phoneToken(cap: PushBridge | undefined = bridge(), waitMs = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!cap?.addListener || !cap.nativePromise) return reject(new Error("Not in the app."));
    const listeners: Listener[] = [];
    const finish = (run: () => void) => {
      clearTimeout(timer);
      for (const listener of listeners) listener.remove().catch(() => {});
      run();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("The iPhone did not answer. Check your connection and try again."))), waitMs);
    listeners.push(
      cap.addListener(PLUGIN, "registration", (data) => finish(() => resolve(String((data as { value?: unknown }).value ?? "")))),
      cap.addListener(PLUGIN, "registrationError", (data) => finish(() => reject(new Error(String((data as { error?: unknown }).error ?? "The iPhone refused."))))),
    );
    cap.nativePromise(PLUGIN, "register").catch((error) => finish(() => reject(error)));
  });
}

type Permission = "granted" | "denied" | "prompt";

async function permission(method: "checkPermissions" | "requestPermissions"): Promise<Permission> {
  const reply = (await bridge()?.nativePromise?.(PLUGIN, method)) as { receive?: Permission } | undefined;
  return reply?.receive ?? "denied";
}
export const checkPermission = () => permission("checkPermissions");
export const askPermission = () => permission("requestPermissions");

/** Runs `go` with the in-app path when a notification is tapped, including the tap that opened the app. */
export function onPushTap(go: (path: string) => void, cap: PushBridge | undefined = bridge()): () => void {
  const listener = cap?.addListener?.(PLUGIN, "pushNotificationActionPerformed", (data) => {
    const path = (data as { notification?: { data?: { path?: unknown } } }).notification?.data?.path;
    // Only ever a page of this site.
    if (typeof path === "string" && /^\/[a-z0-9]/i.test(path)) go(path);
  });
  return () => void listener?.remove().catch(() => {});
}

// What this phone remembers: who turned alerts on, and the address to turn off.
const store = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string | null) => {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // Private mode: it will simply ask again next time.
    }
  },
};
export const isOnFor = (userId: string) => store.get(ON) === userId;
export const rememberOn = (userId: string, token: string) => {
  store.set(ON, userId);
  store.set(TOKEN, token);
};
export const savedToken = () => store.get(TOKEN);
export const rememberOff = () => {
  store.set(ON, null);
  store.set(TOKEN, null);
  store.set(LATER, "1");
};
export const saidLater = () => store.get(LATER) === "1";
export const sayLater = () => store.set(LATER, "1");
