import {
  expect,
  type Locator,
  type Page,
  type PageAssertionsToHaveScreenshotOptions,
} from "@playwright/test";

/**
 * Wait for rendered content so an empty root cannot pass the splash check.
 *
 * @remarks The server renders the remote login form without either React root.
 */
export async function startScreenGone(page: Page) {
  const content = page.locator("#root > *, #gallery > *");
  const login = page.locator('body > main > form[action="/__remote/verify"]');
  await expect(content.or(login).first()).toBeAttached();
  await expect(page.locator("[data-slot=splash]")).toHaveCount(0);
}

/** Repeat the waits for each picture because navigation can restart the splash and font loading. */
export async function expectShot(
  target: Page | Locator,
  name: string,
  options?: PageAssertionsToHaveScreenshotOptions,
) {
  const page = "page" in target ? target.page() : target;
  await startScreenGone(page);
  await page.evaluate(() => document.fonts.ready);
  if ("page" in target) {
    return expect(target).toHaveScreenshot(name, options);
  }
  return expect(page).toHaveScreenshot(name, options);
}
