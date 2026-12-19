import { expect, test, type Page } from "@playwright/test";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;
const conversation = '[aria-label="Session conversation"]';
const panel = "[data-request-panel]";

declare global {
  interface Window {
    chatMotion: {
      rises: string[];
      fades: number;
      fadeEnded: boolean;
    };
  }
}

test.use({ reducedMotion: "no-preference" });

/** Capture short animations before the gallery mounts so a late assertion cannot miss them. */
async function openChat(page: Page) {
  await page.addInitScript(() => {
    window.chatMotion = { rises: [], fades: 0, fadeEnded: false };
    document.addEventListener("animationstart", (event) => {
      if (event.animationName === "chat-rise") {
        const target = event.target as HTMLElement;
        window.chatMotion.rises.push(target.dataset.eventId ?? "panel");
      }
      if (event.animationName === "modal-fade-out") window.chatMotion.fades++;
    });
    document.addEventListener(
      "animationend",
      (event) => {
        if (
          event.animationName === "modal-fade-out" &&
          event.target instanceof HTMLElement &&
          event.target.matches("[data-request-panel]")
        )
          window.chatMotion.fadeEnded = event.target.inert;
      },
      true,
    );
  });
  await page.goto(`http://127.0.0.1:${port}/gallery.html#chat-motion`);
  const log = page.locator(conversation);
  await expect(log.locator("[data-event-id]")).toHaveCount(200);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await expectBottom(page);
  return {
    log,
    play: page.getByRole("button", { name: "Play", exact: true }),
    jump: page.getByRole("button", { name: /^Jump to latest/ }),
    input: page.locator("textarea[data-composer]"),
  };
}

async function expectBottom(page: Page) {
  await expect
    .poll(() =>
      page
        .locator(conversation)
        .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
    )
    .toBeLessThan(2);
}

async function chooseAnswer(page: Page) {
  const { play } = await openChat(page);
  await play.click();
  const question = page.locator(panel);
  await question.getByText("PDF", { exact: true }).click();
  const send = question.getByRole("button", {
    name: "Send answer",
    exact: true,
  });
  await expect(send).toBeEnabled();
  return send;
}

test("the list opens at the last of 200 messages without motion", async ({
  page,
}) => {
  const { jump } = await openChat(page);
  await expect(jump).toHaveCount(0);
  expect(await page.evaluate(() => window.chatMotion.rises)).toEqual([]);
});

test("each new row rises once and the input keeps its height", async ({
  page,
}) => {
  const { play, jump, input } = await openChat(page);
  const height = await input.evaluate(
    (el) => el.getBoundingClientRect().height,
  );
  await play.click();
  await expect(page.locator(panel)).toBeVisible();
  await expect(page.locator(panel)).toHaveCount(0);
  await expectBottom(page);
  await expect(jump).toHaveCount(0);
  expect(await page.evaluate(() => window.chatMotion.rises)).toEqual([
    "send",
    "reply",
    "tool",
    "panel",
  ]);
  expect(await input.evaluate((el) => el.getBoundingClientRect().height)).toBe(
    height,
  );
});

test("new rows keep the reader at the selected position", async ({ page }) => {
  const { log, play, jump } = await openChat(page);
  await log.evaluate((el) => {
    el.scrollTop = 2000;
  });
  await expect(jump).toBeVisible();
  let previous: { height: number; top: number } | undefined;
  await expect
    .poll(
      async () => {
        const current = await log.evaluate((el) => ({
          height: el.scrollHeight,
          top: el.scrollTop,
        }));
        const stable =
          previous?.height === current.height && previous.top === current.top;
        previous = current;
        return stable;
      },
      { intervals: [100] },
    )
    .toBe(true);
  const before = await log.evaluate((el) => el.scrollTop);
  await play.click();
  await expect(page.locator(panel)).toBeVisible();
  const after = await log.evaluate((el) => el.scrollTop);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  await expect(jump).toBeVisible();
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("the panel closes within two frames without motion", async ({
    page,
  }) => {
    const send = await chooseAnswer(page);
    const probe = await send.evaluateHandle((button) => ({
      button: button as HTMLButtonElement,
      frame: 0,
    }));
    const result = await page.waitForFunction(
      (state) => {
        if (state.frame++ === 0) {
          state.button.click();
          return false;
        }
        if (!document.querySelector("[data-request-panel]")) return "closed";
        return state.frame === 3 ? "open" : false;
      },
      probe,
      { polling: "raf" },
    );
    expect(await result.jsonValue()).toBe("closed");
    expect(await page.evaluate(() => window.chatMotion)).toMatchObject({
      rises: [],
      fades: 0,
    });
  });
});

test("the panel ignores a second click and stays inert until the fade ends", async ({
  page,
}) => {
  const send = await chooseAnswer(page);
  const clicks = await send.evaluateHandle((button) => {
    const question = button.closest<HTMLElement>("[data-request-panel]")!;
    const trace = { inert: [] as boolean[], answers: 0 };
    document.addEventListener(
      "pointerdown",
      () => trace.inert.push(question.inert),
      true,
    );
    button.addEventListener("click", () => trace.answers++);
    return trace;
  });
  await send.dblclick();
  await expect(page.locator(panel)).toHaveCount(0);
  expect(await clicks.jsonValue()).toEqual({
    inert: [false, true],
    answers: 1,
  });
  expect(await page.evaluate(() => window.chatMotion)).toMatchObject({
    fades: 1,
    fadeEnded: true,
  });
});

test("the open question fits a 320 pixel screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  const { play } = await openChat(page);
  await play.click();
  await expect(page.locator(panel)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
