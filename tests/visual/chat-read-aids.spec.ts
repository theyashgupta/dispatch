import { expect, test } from "@playwright/test";
import { expectShot } from "./shot.js";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;
const gallery = `http://127.0.0.1:${port}/gallery.html#chat-read-aids`;

for (const colorScheme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    const name = `chat-read-aids-${colorScheme}-${width}`;
    test.describe(name, () => {
      test.use({ colorScheme, viewport: { width, height: 940 } });
      test("message metadata, highlighted open fences and independent wrapping", async ({
        page,
      }) => {
        await page.goto(gallery);
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          colorScheme,
        );
        const rows = page.locator("main");
        const answer = rows.locator('[data-event-id="answer"]');
        const stream = rows.locator('[data-event-id="stream"]');
        await expect(stream.locator(".hljs-keyword")).toHaveText("const");
        await expect(answer.locator(".hljs-string")).toHaveCount(1);
        await expect(
          rows.getByRole("button", { name: "Copy answer" }),
        ).toHaveCount(1);
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        const timestamp = answer.locator("time");
        await expect(timestamp.locator('span[aria-hidden="true"]')).toHaveText(
          "12:31 PM",
        );
        await expect(timestamp.locator("span.sr-only")).toHaveText(
          "12:31 PM, 5th March 2025",
        );
        for (const time of await rows.locator("time").all()) {
          const dimensions = await time.evaluate((element) => {
            const meta = element.parentElement;
            const body = meta?.previousElementSibling;
            const message = meta?.parentElement;
            const next = element.closest("[data-event-id]")?.nextElementSibling;
            const button = meta?.querySelector("button");
            if (!body || !message || !next || !button)
              throw new Error("Missing message controls");
            const box = button.getBoundingClientRect();
            return {
              added:
                message.getBoundingClientRect().bottom -
                body.getBoundingClientRect().bottom,
              width: box.width,
              height: box.height,
              clearance: next.getBoundingClientRect().top - box.bottom,
            };
          });
          expect(dimensions.added).toBeLessThanOrEqual(24);
          expect(dimensions.width).toBeGreaterThanOrEqual(24);
          expect(dimensions.height).toBeGreaterThanOrEqual(24);
          expect(dimensions.clearance).toBeGreaterThanOrEqual(0);
        }
        const meta = timestamp.locator("..");
        await expect(meta).toHaveCSS("opacity", "0");
        expect(
          await rows
            .getByRole("log")
            .evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        await expectShot(rows, name + "-rest.png");
        const before = await stream.boundingBox();
        await answer.getByText("Here is the summary.").hover();
        await expect(meta).toHaveCSS("opacity", "1");
        expect(await stream.boundingBox()).toEqual(before);
        await expectShot(rows, name + "-hover.png");
        const wrap = answer.getByRole("button", { name: "Wrap lines" }).first();
        await wrap.click();
        await expect(wrap).toHaveAttribute("aria-pressed", "true");
        await expect(answer.locator("pre").first()).toHaveCSS(
          "white-space",
          "pre-wrap",
        );
        await expect(stream.locator("pre")).toHaveCSS("white-space", "pre");
        await expectShot(rows, name + "-wrap.png");
      });
    });
  }
}

test("copy keeps folded text, Markdown and highlighted code intact", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (text: string) => {
          document.body.dataset.copied = text;
          return Promise.resolve();
        },
      },
    });
  });
  await page.goto(gallery);
  const answer = page.locator('[data-event-id="answer"]');
  const code =
    'const summary = "' + "Reading the latest changes. ".repeat(4) + '";';
  const copied = () => page.evaluate(() => document.body.dataset.copied);
  await answer.getByRole("button", { name: "Copy code" }).first().click();
  expect(await copied()).toBe(code);
  await answer.getByRole("button", { name: "Copy answer" }).click();
  expect(await copied()).toBe(
    "Here is the **summary**.\n\n~~~ts\n" + code + "\n~~~\n\n~~~\nReady\n~~~",
  );
  const folded = page.locator('[data-event-id="folded"]');
  await expect(folded.getByRole("button", { name: "Show more" })).toBeVisible();
  const copy = folded.getByRole("button", { name: "Copy message" });
  await copy.focus();
  await expect(copy.locator("..")).toHaveCSS("opacity", "1");
  await copy.press("Enter");
  expect(await copied()).toBe(
    "  Follow up\n\n" + "Check the next line.\n".repeat(12),
  );
});

test("finishing an answer keeps the focused wrap toggle and its choice", async ({
  page,
}) => {
  await page.goto(gallery);
  const stream = page.locator('[data-event-id="stream"]');
  const wrap = stream.getByRole("button", { name: "Wrap lines", exact: true });
  await wrap.focus();
  await wrap.press("Space");
  await expect(wrap).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Finish answer" })
    .dispatchEvent("click");
  await expect(stream.getByRole("button", { name: "Copy answer" })).toHaveCount(
    1,
  );
  await expect(wrap).toBeFocused();
  await expect(wrap).toHaveAttribute("aria-pressed", "true");
  await expect(stream.locator("pre")).toHaveCSS("white-space", "pre-wrap");
  await wrap.press("Space");
  await expect(wrap).toHaveAttribute("aria-pressed", "false");
});
