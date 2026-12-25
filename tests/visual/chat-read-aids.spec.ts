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

const timeline = gallery.replace("#chat-read-aids", "#chat-timeline");

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    const name = `timeline-${colorScheme}-${width}`;
    test.describe(name, () => {
      test.use({ colorScheme, viewport: { width, height: 940 } });
      test("turns, inline edits, file list and scroll restoration", async ({
        page,
      }) => {
        await page.clock.setFixedTime(new Date("2025-03-05T12:00:15Z"));
        await page.goto(timeline);
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          colorScheme,
        );
        await expect(
          page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
        ).toHaveCount(0);
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        const button = (name: string) =>
          page.getByRole("button", { name, exact: true });
        const shot = async (state: string) => {
          await expect(page).toHaveScreenshot(name + "-" + state + ".png");
        };
        const log = page.getByRole("log");
        const fold = button("Worked for 7s");
        await expect(fold).toHaveAttribute("aria-expanded", "false");
        await shot("closed");
        const top = await log.evaluate((el) => el.scrollTop);
        await fold.click();
        await expect(fold).toHaveAttribute("aria-expanded", "true");
        expect(await log.evaluate((el) => el.scrollTop)).toBe(top);
        await shot("open");
        await log.getByRole("button", { name: /Edit index/ }).click();
        await expect(log.locator(".hljs-keyword").first()).toBeVisible();
        const edit = log.locator('[data-event-id="edit"]');
        await edit.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await shot("inline");
        await log.getByText("Split", { exact: true }).click();
        await edit.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await shot("inline-split");
        const changes = button("View changes");
        await changes.click();
        const panel = page.getByRole("dialog");
        await expect(panel).toBeVisible();
        await shot("changes");
        await panel.getByText("Split", { exact: true }).click();
        await expect(panel.locator(".hljs-comment").first()).toBeVisible();
        await shot("split");
        await page.keyboard.press("Escape");
        await expect(changes).toBeFocused();
        await fold.click();
        await expect(log.locator('[data-event-id="edit"]')).toHaveCount(0);
        const row = log.locator('[data-event-id="12"]');
        await row.evaluate((el) => {
          el.scrollIntoView({ block: "start" });
          el.closest('[role="log"]')?.scrollBy(0, 9);
        });
        const offset = () =>
          row.evaluate(
            (el) =>
              el.getBoundingClientRect().top -
              (el.closest('[role="log"]')?.getBoundingClientRect().top ?? 0),
          );
        await expect(
          page.getByRole("button", { name: /Jump to latest/ }),
        ).toBeVisible();
        const before = await offset();
        await button("Switch").click();
        const resized = await page.addStyleTag({
          content: '[data-event-id="0"] { min-height: 450px }',
        });
        await button("Stream").click();
        await button("Switch").click();
        await expect
          .poll(async () => Math.abs((await offset()) - before))
          .toBeLessThanOrEqual(1);
        await expect(
          page.getByRole("button", { name: /Jump to latest.*1 new/ }),
        ).toBeVisible();
        await expect(fold).toHaveAttribute("aria-expanded", "false");
        await shot("restored");
        await resized.evaluate((style) => style.parentNode?.removeChild(style));
        for (const state of [
          "Empty",
          "Loading",
          "Error",
          "One",
          "File",
          "Many",
          "Stream",
          "Append",
          "Stop",
        ]) {
          await button(state).click();
          const jump = page.getByRole("button", { name: /Jump to latest/ });
          if (await jump.isVisible()) await jump.click();
          await shot(state.toLowerCase());
          if (state === "Many" || state === "File") {
            await changes.click();
            await expect(panel.getByRole("heading")).toHaveText(
              state === "Many" ? "62 files changed" : "1 file changed",
            );
            await shot(state.toLowerCase() + "-panel");
            await page.keyboard.press("Escape");
            await expect(changes).toBeFocused();
          }
        }
      });
    });
  }
}

for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test.describe("answer fades " + reducedMotion, () => {
    test.use({ reducedMotion });
    test("only new blocks fade, including after reopening", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        Element.prototype.animate = function (this: Element, frames, options) {
          if (typeof options === "object" && options.duration === 600)
            document.body.dataset.fades =
              (document.body.dataset.fades ?? "") + "1";
          const animation = new Animation(
            new KeyframeEffect(this, frames, options),
            document.timeline,
          );
          animation.play();
          return animation;
        };
      });
      await page.goto(timeline);
      const click = async (name: string) =>
        page.getByRole("button", { name, exact: true }).click();
      const fades = () =>
        page.evaluate(() => document.body.dataset.fades ?? "");
      expect(await fades()).toBe("");
      await click("Stream");
      await click("Append");
      await expect(
        page.getByText("Second block", { exact: true }),
      ).toBeVisible();
      const expected = reducedMotion === "reduce" ? "" : "11";
      expect(await fades()).toBe(expected);
      await click("Switch");
      await click("Switch");
      await expect(
        page.getByText("Second block", { exact: true }),
      ).toBeVisible();
      expect(await fades()).toBe(expected);
    });
  });
}

test("loading older turns preserves the first visible message and reload resets the view", async ({
  page,
}) => {
  await page.goto(timeline);
  const log = page.getByRole("log");
  const first = log.locator('[data-event-id="0"]');
  const earlier = page.getByRole("button", { name: "Load earlier" });
  await log.evaluate((el) => {
    el.scrollTop = 140;
  });
  await expect(
    page.getByRole("button", { name: /Jump to latest/ }),
  ).toBeVisible();
  const before = await first.evaluate((el) => el.getBoundingClientRect().top);
  await earlier.dispatchEvent("click");
  await expect(
    page.getByRole("button", { name: "Worked", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(() =>
      first.evaluate(
        (el, top) => Math.abs(el.getBoundingClientRect().top - top),
        before,
      ),
    )
    .toBeLessThanOrEqual(1);
  const fold = page.getByRole("button", { name: "Worked", exact: true });
  await fold.click();
  await log.evaluate((el) => {
    el.style.overflowAnchor = "none";
  });
  const row = log.locator('[data-event-id="10"]');
  await row.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(
    page.getByRole("button", { name: /Jump to latest/ }),
  ).toBeVisible();
  const top = () => row.evaluate((el) => el.getBoundingClientRect().top);
  const expanded = await top();
  await fold.dispatchEvent("click");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(async () => Math.abs((await top()) - expanded))
    .toBeLessThanOrEqual(1);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Worked for 7s" }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(() =>
      log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
    )
    .toBeLessThan(2);
});

test("an open turn keeps its disclosure when the prompt loads", async ({
  page,
}) => {
  await page.goto(timeline.replace("#chat-timeline", "?paged=1#chat-timeline"));
  const fold = page.getByRole("button", { name: "Worked for 2s", exact: true });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.dispatchEvent("click");
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await page
    .getByRole("button", { name: "Load earlier" })
    .dispatchEvent("click");
  await expect(
    page.getByText("Check the previous result.", { exact: true }),
  ).toHaveCount(1);
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[data-event-id="paged-work"]')).toHaveCount(1);
});

test("a missing saved row pins the reopened session to the latest message", async ({
  page,
}) => {
  await page.goto(timeline);
  const log = page.getByRole("log");
  const jump = page.getByRole("button", { name: /Jump to latest/ });
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await log
    .locator('[data-event-id="12"]')
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(jump).toBeVisible();
  await click("Switch");
  await click("One");
  await click("Switch");
  await expect(jump).toBeHidden();
  await click("Ready");
  await expect(log.locator('[data-event-id="done"]')).toBeInViewport();
});

test.describe("turn changes exit", () => {
  test.use({ reducedMotion: "no-preference" });
  test("the file count remains visible through dismissal", async ({ page }) => {
    await page.goto(timeline);
    const trigger = page.getByRole("button", { name: "View changes" });
    await trigger.click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("heading")).toHaveText("2 files changed");
    await panel.evaluate((el) => {
      const observer = new MutationObserver(() => {
        if (el.textContent?.includes("0 files changed"))
          document.body.dataset.emptyChanges = "true";
      });
      observer.observe(el, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(page.locator("body")).not.toHaveAttribute(
      "data-empty-changes",
      "true",
    );
  });
});

test("an open stream fold follows its work when an earlier prompt loads", async ({
  page,
}) => {
  await page.goto(
    timeline.replace("#chat-timeline", "?paged=stream#chat-timeline"),
  );
  const fold = page.getByRole("button", { name: "Worked", exact: true });
  await fold.dispatchEvent("click");
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await page
    .getByRole("button", { name: "Load earlier" })
    .dispatchEvent("click");
  await expect(page.locator('[data-event-id="fold:paged-user"]')).toHaveCount(
    1,
  );
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await fold.dispatchEvent("click");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
});

test("an empty working mount waits for history before restoring the saved row", async ({
  page,
}) => {
  await page.goto(timeline.replace("#chat-timeline", "?cold=1#chat-timeline"));
  const log = page.getByRole("log");
  const row = log.locator('[data-event-id="12"]');
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await row.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const jump = page.getByRole("button", { name: /Jump to latest/ });
  await expect(jump).toBeVisible();
  const top = () => row.evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  await click("Switch");
  await click("Empty");
  await click("Switch");
  await expect(log).toBeVisible();
  await expect(log.locator("[data-event-id]")).toHaveCount(0);
  await click("Stream");
  await expect
    .poll(async () => Math.abs((await top()) - before))
    .toBeLessThanOrEqual(1);
  await expect(jump).toBeVisible();
});
