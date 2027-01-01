import { describe, expect, it } from "vitest";
import { onPushTap, phoneToken, pushPlace, type PushBridge } from "../src/lib/native-push";

/** The bare bridge the app injects into the live site. */
function fakeApp(onRegister: (fire: (event: string, data: unknown) => void) => void = () => {}) {
  const listeners = new Map<string, (data: unknown) => void>();
  const fire = (event: string, data: unknown) => listeners.get(event)?.(data);
  const app: PushBridge = {
    isNativePlatform: () => true,
    isPluginAvailable: (name) => name === "PushNotifications",
    nativePromise: async (_plugin, method) => {
      if (method === "register") onRegister(fire);
    },
    addListener: (_plugin, event, callback) => {
      listeners.set(event, callback);
      return { remove: async () => void listeners.delete(event) };
    },
  };
  return { app, fire, listeners };
}

describe("notifications inside the iPhone app", () => {
  it("knows a browser, an old app and a ready app apart", () => {
    expect(pushPlace(undefined)).toBe("web");
    expect(pushPlace({ ...fakeApp().app, isPluginAvailable: () => false })).toBe("old");
    expect(pushPlace(fakeApp().app)).toBe("ready");
  });

  it("gets the phone's address and stops listening", async () => {
    const { app, listeners } = fakeApp((fire) => fire("registration", { value: "ABCD" }));
    expect(await phoneToken(app)).toBe("ABCD");
    expect(listeners.size).toBe(0);
  });

  it("passes on why the phone refused, and gives up on silence", async () => {
    await expect(phoneToken(fakeApp((fire) => fire("registrationError", { error: "no entitlement" })).app)).rejects.toThrow("no entitlement");
    await expect(phoneToken(fakeApp().app, 10)).rejects.toThrow("did not answer");
  });

  it("opens the tapped lead, and only pages of this site", () => {
    const { app, fire } = fakeApp();
    const opened: string[] = [];
    onPushTap((path) => opened.push(path), app);
    const tap = (path: unknown) => fire("pushNotificationActionPerformed", { notification: { data: { path } } });
    tap("/contacts/1");
    tap("//evil.example");
    tap("https://evil.example");
    tap(undefined);
    expect(opened).toEqual(["/contacts/1"]);
  });
});
