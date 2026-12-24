"use client";

import { useSearchParams } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import type { SocialSignInOptions } from "@/lib/social-sign-in";

type Provider = "google" | "apple";

/**
 * The bits of the iPhone app's native bridge this screen uses. The app loads
 * this site, and the bridge is injected into the page there; on the open web
 * `window.Capacitor` does not exist.
 */
type NativeBridge = {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  registerPlugin?: <T>(name: string) => T;
  Plugins?: Record<string, unknown>;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

type SocialLoginPlugin = {
  initialize(options: Record<string, unknown>): Promise<void>;
  login(options: { provider: Provider; options: Record<string, unknown> }): Promise<{
    result: { idToken?: string | null };
  }>;
};

const bridge = () => (globalThis as { Capacitor?: NativeBridge }).Capacitor;

/**
 * The app's sign-in sheet plugin. The app loads this site from the web, so the
 * page gets only the bare native bridge: `registerPlugin` comes from the
 * @capacitor/core library, which this site does not bundle. Fall back to the
 * bridge's own plugin object, then to calling the plugin directly.
 */
export function socialLoginPlugin(cap: NativeBridge | undefined = bridge()): SocialLoginPlugin | undefined {
  if (!cap) return undefined;
  if (cap.registerPlugin) return cap.registerPlugin<SocialLoginPlugin>("SocialLogin");
  const ready = cap.Plugins?.SocialLogin as Partial<SocialLoginPlugin> | undefined;
  if (typeof ready?.login === "function" && typeof ready.initialize === "function") return ready as SocialLoginPlugin;
  const call = cap.nativePromise;
  if (!call) return undefined;
  return {
    initialize: (options) => call("SocialLogin", "initialize", options) as Promise<void>,
    login: (options) => call("SocialLogin", "login", options) as ReturnType<SocialLoginPlugin["login"]>,
  };
}

/**
 * Where the buttons run.
 * - "web": a browser. Google and Apple open their own pages and come back.
 * - "native": the iPhone app. Google and Apple open the phone's own sign-in
 *   sheet, because Google refuses to sign in inside an app's web view and Apple
 *   pages would open in Safari, away from the app.
 * - "none": an older iPhone app build without the sign-in sheet. The buttons
 *   are hidden there rather than shown broken.
 */
type Mode = "web" | "native" | "none";

function currentMode(): Mode {
  const cap = bridge();
  if (!cap?.isNativePlatform?.()) return "web";
  return cap.isPluginAvailable?.("SocialLogin") ? "native" : "none";
}

const noSubscription = () => () => {};

const NO_ACCOUNT =
  "No Pipeline HQ account uses that email. Sign in with your password, or ask your admin to add that email to your team.";

/** Turns a failure code from the sign-in server into words. */
export function socialErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  switch (code.toLowerCase().replace(/ /g, "_")) {
    case "signup_disabled":
    case "account_not_linked":
    case "unable_to_link_account":
      return NO_ACCOUNT;
    case "email_not_found":
      return "Apple did not share your email. Try again and choose “Share My Email”, or sign in with your password.";
    case "email_not_verified":
      return "That email is not verified with Google or Apple yet. Sign in with your password instead.";
    case "access_denied":
      return null;
    default:
      return "That sign-in did not work. Try again, or sign in with your password.";
  }
}

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function signInOnWeb(provider: Provider): Promise<string | null> {
  const response = await fetch("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider,
      callbackURL: "/dashboard",
      errorCallbackURL: "/sign-in",
      disableRedirect: true,
    }),
  });
  const body = (await response.json().catch(() => null)) as { url?: string } | null;
  if (!response.ok || !body?.url) return "That sign-in did not start. Try again in a moment.";
  window.location.assign(body.url);
  return null;
}

async function signInInApp(provider: Provider, googleIosClientId: string | undefined): Promise<string | null> {
  const plugin = socialLoginPlugin();
  if (!plugin) return "Update the Pipeline HQ app to sign in this way.";

  const nonce = randomNonce();
  let idToken: string | null | undefined;
  try {
    if (provider === "google") {
      await plugin.initialize({ google: { iOSClientId: googleIosClientId } });
      ({ idToken } = (await plugin.login({ provider, options: { nonce } })).result);
    } else {
      await plugin.initialize({ apple: { clientId: "pipelinehq" } });
      ({ idToken } = (await plugin.login({ provider, options: { nonce, scopes: ["email", "name"] } })).result);
    }
  } catch (error) {
    // Closing the sheet is not an error worth showing.
    if (/cancel/i.test(String((error as Error)?.message ?? error))) return null;
    return "That sign-in did not work. Try again, or sign in with your password.";
  }
  if (!idToken) return "That sign-in did not work. Try again, or sign in with your password.";

  const response = await fetch("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider, idToken: { token: idToken, nonce }, callbackURL: "/dashboard" }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string; code?: string } | null;
    return socialErrorMessage(body?.message ?? body?.code ?? "failed") ?? NO_ACCOUNT;
  }
  // A full load, so every part of the app starts with the new session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/dashboard");
  return null;
}

export function SocialSignIn({
  options,
  dividerLabel = "or use your email",
  verb = "Sign in",
}: {
  options: SocialSignInOptions;
  /** The line under the buttons. Null leaves it out, for screens with no email form. */
  dividerLabel?: string | null;
  /** How the buttons start: "Sign in with Apple", "Continue with Apple". */
  verb?: string;
}) {
  const mode = useSyncExternalStore(noSubscription, currentMode, () => "web" as Mode);
  const returnedError = socialErrorMessage(useSearchParams().get("error"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Provider | null>(null);

  const showGoogle = options.google && (mode === "web" || (mode === "native" && Boolean(options.googleIosClientId)));
  const showApple = options.apple && mode !== "none";
  if (!showGoogle && !showApple) return null;

  async function start(provider: Provider) {
    setBusy(provider);
    setError(null);
    const problem =
      mode === "native" ? await signInInApp(provider, options.googleIosClientId) : await signInOnWeb(provider);
    if (problem) setError(problem);
    // On success the page is already navigating away; keep the button busy.
    if (problem || mode === "native") setBusy(null);
  }

  const shown = error ?? returnedError;
  return (
    <div className="flex flex-col gap-3">
      {showApple ? (
        <button
          type="button"
          onClick={() => start("apple")}
          disabled={busy !== null}
          className="flex h-11 items-center justify-center gap-2 rounded-md bg-foreground px-4 text-[15px] font-semibold text-background transition-transform active:scale-[0.98] disabled:opacity-60"
        >
          <AppleLogo />
          {busy === "apple" ? "Opening Apple…" : `${verb} with Apple`}
        </button>
      ) : null}
      {showGoogle ? (
        <button
          type="button"
          onClick={() => start("google")}
          disabled={busy !== null}
          className="flex h-11 items-center justify-center gap-2 rounded-md border border-line bg-surface px-4 text-[15px] font-semibold text-foreground transition-transform active:scale-[0.98] disabled:opacity-60"
        >
          <GoogleLogo />
          {busy === "google" ? "Opening Google…" : `${verb} with Google`}
        </button>
      ) : null}
      {shown ? (
        <p role="alert" className="text-sm text-danger">
          {shown}
        </p>
      ) : null}
      {dividerLabel ? (
        <div className="flex items-center gap-3 text-xs text-muted" aria-hidden>
          <span className="h-px flex-1 bg-line" />
          {dividerLabel}
          <span className="h-px flex-1 bg-line" />
        </div>
      ) : null}
    </div>
  );
}

function AppleLogo() {
  return (
    <svg width="16" height="19" viewBox="0 0 17 20" aria-hidden fill="currentColor">
      <path d="M14.2 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.8-2-1.6-.2-3.1.9-3.9.9s-2-.9-3.4-.9C3.6 4.8 2 5.8 1 7.4c-1.9 3.3-.5 8.1 1.4 10.8.9 1.3 2 2.8 3.4 2.7 1.4-.1 1.9-.9 3.5-.9s2.1.9 3.5.9c1.5 0 2.4-1.3 3.3-2.6 1-1.5 1.5-3 1.5-3.1-.1 0-2.9-1.1-2.9-4.3zM11.6 3c.7-.9 1.3-2.1 1.1-3.3-1.1 0-2.4.7-3.1 1.6-.7.8-1.3 2-1.1 3.2 1.2.1 2.4-.6 3.1-1.5z" />
    </svg>
  );
}

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
