import path from "node:path";
import { chromium, defineConfig, devices } from "@playwright/test";

process.env.DISPATCH_VISUAL_PORT ??= "48471";
const seededPort = Number(process.env.DISPATCH_VISUAL_PORT);
const freshPort = seededPort + 1;
const galleryPort = seededPort + 2;
const orchestratedPort = seededPort + 3;
process.env.DISPATCH_VISUAL_NOW ??= "2026-10-01T12:00:00.000Z";

const galleryOnly = process.env.DISPATCH_VISUAL_GALLERY_ONLY === "1";

/**
 * Launch options that force overlay scroll bars on macOS.
 *
 * @remarks Playwright rejects launch arguments without a leading hyphen, so a wrapper passes the preference.
 */
function macLaunchOptions() {
  if (process.platform !== "darwin") return {};

  const executable = chromium.executablePath();
  process.env.DISPATCH_VISUAL_CHROMIUM = executable;
  process.env.DISPATCH_VISUAL_HEADLESS_SHELL = executable.replace(
    /\/chromium-(\d+)\/chrome-mac-(arm64|x64)\/.*$/,
    "/chromium_headless_shell-$1/chrome-headless-shell-mac-$2/chrome-headless-shell",
  );
  return {
    launchOptions: {
      executablePath: path.resolve(
        import.meta.dirname,
        "tests/visual/overlay-scrollbars.sh",
      ),
    },
  };
}

export default defineConfig({
  ...(galleryOnly ? { testMatch: "**/update-flow.spec.ts" } : {}),
  testDir: "tests/visual",
  snapshotPathTemplate: "{testDir}/__screenshots__/{platform}/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  expect: {
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      scale: "css",
      maxDiffPixels: 0,
      threshold: 0.05,
    },
  },
  use: {
    ...devices["Desktop Chrome"],
    ...macLaunchOptions(),
    colorScheme: "dark",
    reducedMotion: "reduce",
    timezoneId: "UTC",
    locale: "en-US",
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    trace: "off",
  },
  webServer: [
    ...(galleryOnly
      ? []
      : [
          {
            command: `node tests/visual/seed.mjs seeded ${seededPort}`,
            url: `http://127.0.0.1:${seededPort}/api/board`,
            reuseExistingServer: false,
            timeout: 60_000,
            gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5_000 },
          },
          {
            command: `node tests/visual/seed.mjs fresh ${freshPort}`,
            url: `http://127.0.0.1:${freshPort}/api/board`,
            reuseExistingServer: false,
            timeout: 60_000,
            gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5_000 },
          },
          {
            command: `node tests/visual/seed.mjs orchestrated ${orchestratedPort}`,
            url: `http://127.0.0.1:${orchestratedPort}/api/board`,
            reuseExistingServer: false,
            timeout: 60_000,
            gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5_000 },
          },
        ]),
    {
      command: `npx vite --host 127.0.0.1 --port ${galleryPort} --strictPort`,
      url: `http://127.0.0.1:${galleryPort}/gallery.html`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
