import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { THEME_SCRIPT } from "../src/lib/theme";

/** Runs the before-first-paint script on a pretend device and says what it did. */
function firstPaint(saved: Record<string, string>, inApp = false) {
  const dataset: Record<string, string> = {};
  const barStyles: string[] = [];
  runInNewContext(THEME_SCRIPT, {
    localStorage: { getItem: (key: string) => saved[key] ?? null },
    document: { documentElement: { dataset } },
    window: inApp
      ? {
          Capacitor: {
            isPluginAvailable: (name: string) => name === "SystemBars",
            nativePromise: async (_plugin: string, _method: string, options: { style: string }) => {
              barStyles.push(options.style);
            },
          },
        }
      : {},
  });
  return { theme: dataset.theme ?? "light", barStyles };
}

describe("the look before the first paint", () => {
  it("is light on a new device", () => {
    expect(firstPaint({}).theme).toBe("light");
  });

  it("is dark once a person picks dark", () => {
    expect(firstPaint({ look: "dark" }).theme).toBe("dark");
  });

  it("ignores the dark that Midnight saved on every device by itself", () => {
    expect(firstPaint({ theme: "dark" }).theme).toBe("light");
  });

  it("keeps the iPhone app's clock and battery readable on either look", () => {
    expect(firstPaint({}, true).barStyles).toEqual(["LIGHT"]);
    expect(firstPaint({ look: "dark" }, true).barStyles).toEqual(["DARK"]);
  });
});
