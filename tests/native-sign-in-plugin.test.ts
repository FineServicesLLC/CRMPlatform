import { describe, expect, it } from "vitest";
import { socialLoginPlugin } from "../src/app/(auth)/sign-in/social-sign-in";

describe("iPhone app sign-in sheet plugin", () => {
  it("works with the bare bridge the app injects into the live site (no registerPlugin)", async () => {
    const calls: unknown[] = [];
    const cap = {
      isNativePlatform: () => true,
      Plugins: { SocialLogin: {} },
      nativePromise: async (plugin: string, method: string, options?: unknown) => {
        calls.push([plugin, method, options]);
        return method === "login" ? { result: { idToken: "tok" } } : undefined;
      },
    };
    const plugin = socialLoginPlugin(cap);
    expect(plugin).toBeDefined();
    await plugin!.initialize({ google: { iOSClientId: "ios" } });
    const out = await plugin!.login({ provider: "google", options: { nonce: "n" } });
    expect(out.result.idToken).toBe("tok");
    expect(calls).toEqual([
      ["SocialLogin", "initialize", { google: { iOSClientId: "ios" } }],
      ["SocialLogin", "login", { provider: "google", options: { nonce: "n" } }],
    ]);
  });

  it("prefers registerPlugin when the page has it", () => {
    const made = { initialize: async () => {}, login: async () => ({ result: {} }) };
    expect(socialLoginPlugin({ registerPlugin: (() => made) as never })).toBe(made);
  });

  it("returns nothing outside the app", () => {
    expect(socialLoginPlugin(undefined)).toBeUndefined();
  });
});
