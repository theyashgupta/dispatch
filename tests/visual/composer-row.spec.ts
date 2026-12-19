import { expect, test } from "@playwright/test";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;

async function measureRow(lamp: Element) {
  await document.fonts.ready;
  const status = lamp.parentElement!;
  const row = status.parentElement!;
  const attach = row.querySelector('[aria-label="Attach files"]')!;
  const account = row.querySelector('[aria-label^="Account:"]')!;
  const model = row.querySelector('[aria-label^="Model:"]')!;
  const [labelGrid, effort] = model.querySelectorAll(":scope > span");
  const label = labelGrid.querySelector(":scope > span:not([aria-hidden])")!;
  const sizer = labelGrid.querySelector(':scope > span[aria-hidden="true"]')!;
  const dot = lamp.querySelector('[aria-hidden="true"]')!;
  const word = lamp.lastElementChild!;

  function center(element: Element) {
    const box = element.getBoundingClientRect();
    return box.top + box.height / 2;
  }

  function inside(inner: DOMRect, outer: DOMRect) {
    return (
      inner.width > 0 &&
      inner.height > 0 &&
      inner.left >= outer.left - 0.5 &&
      inner.right <= outer.right + 0.5 &&
      inner.top >= outer.top - 0.5 &&
      inner.bottom <= outer.bottom + 0.5
    );
  }

  /** Keep container queries and button width caps while removing flex shrinkage. */
  function naturalWidth(element: Element) {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.style.cssText =
      "position:absolute;visibility:hidden;width:max-content";
    row.append(copy);
    const width = copy.getBoundingClientRect().width;
    copy.remove();
    return width;
  }

  const controls =
    new URLSearchParams(location.search).get("account") === "0"
      ? [attach, model]
      : [attach, account, model];
  const gap = parseFloat(getComputedStyle(row).columnGap);
  const natural = [...controls, status].reduce(
    (sum, element) => sum + naturalWidth(element),
    gap * controls.length,
  );
  const centers = controls.map(center);
  const dotCenter = center(dot);
  const lines: number[] = [];
  for (const y of [...centers, dotCenter].sort((a, b) => a - b)) {
    if (!lines.some((line) => Math.abs(line - y) <= 8)) lines.push(y);
  }

  const lampBox = lamp.getBoundingClientRect();
  const wordBox = word.getBoundingClientRect();
  const hidden =
    (getComputedStyle(word).position === "absolute" &&
      wordBox.width <= 1 &&
      wordBox.height <= 1) ||
    wordBox.width === 0 ||
    wordBox.height === 0 ||
    wordBox.top >= lampBox.bottom - 0.5 ||
    wordBox.bottom <= lampBox.top + 0.5 ||
    wordBox.left >= lampBox.right - 0.5 ||
    wordBox.right <= lampBox.left + 0.5;

  const text = label.firstChild as Text;
  const range = document.createRange();
  const labelBox = label.getBoundingClientRect();
  const required = Math.min(8, text.length);
  let visible = 0;
  for (let i = 0; i < required; i++) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const glyph = range.getBoundingClientRect();
    /** A space at a wrap point has a zero-width Range rect. */
    const collapsedSpace = glyph.width === 0 && /\s/.test(text.data.charAt(i));
    if (collapsedSpace) {
      visible++;
      continue;
    }
    if (
      glyph.width <= 0 ||
      glyph.right > labelBox.right + 0.5 ||
      glyph.top >= center(label)
    )
      break;
    visible++;
  }

  const style = getComputedStyle(label);
  const clipped = label.scrollHeight > label.clientHeight;

  function geometry(element: Element) {
    const { x, width } = element.getBoundingClientRect();
    return { x, width };
  }

  return {
    singleTextRun:
      label.childNodes.length === 1 && text.nodeType === Node.TEXT_NODE,
    hiddenPrefix:
      sizer.textContent === text.data.slice(0, 8) &&
      getComputedStyle(sizer).visibility === "hidden",
    clampedWhenClipped:
      !clipped ||
      (style.webkitLineClamp === "1" && style.overflow === "hidden"),
    boxes: {
      label: geometry(label),
      effort: geometry(effort),
      chevron: geometry(model.lastElementChild!),
      dot: geometry(dot),
      word: geometry(word),
    },
    sharesRow: centers.some((y) => Math.abs(y - dotCenter) <= 8),
    dotVisible: inside(
      dot.getBoundingClientRect(),
      status.getBoundingClientRect(),
    ),
    dotInsideRow: inside(
      dot.getBoundingClientRect(),
      row.getBoundingClientRect(),
    ),
    composerHeight: row.closest("[data-dragging]")!.getBoundingClientRect()
      .height,
    rows: lines.length,
    natural,
    available: row.getBoundingClientRect().width,
    wholeOrHidden:
      hidden ||
      (inside(wordBox, lampBox) &&
        inside(wordBox, status.getBoundingClientRect()) &&
        word.scrollWidth <= word.clientWidth),
    visible,
    prefixVisible: required > 0 && visible === required,
    effortVisible:
      effort.textContent === "high" &&
      inside(effort.getBoundingClientRect(), model.getBoundingClientRect()),
  };
}

for (const kind of ["plain", "card", "review", "question"]) {
  for (const w of [320, 360, 390, 1024, 1440]) {
    for (const long of [0, 1]) {
      for (const working of [0, 1]) {
        const query = `kind=${kind}&w=${w}&long=${long}&working=${working}`;
        test(`composer row ${query}`, async ({ page }) => {
          await page.setViewportSize({ width: w, height: 900 });
          await page.goto(
            `http://127.0.0.1:${port}/gallery.html?${query}#composer-row`,
          );
          const result = await page
            .getByTestId("session-lamp")
            .evaluate(measureRow);
          expect(result).toMatchObject({
            singleTextRun: true,
            hiddenPrefix: true,
            clampedWhenClipped: true,
            sharesRow: true,
            dotVisible: true,
            wholeOrHidden: true,
            prefixVisible: true,
            effortVisible: true,
          });
          expect(result.rows).toBeLessThanOrEqual(
            result.natural <= result.available ? 1 : 2,
          );
        });
      }
    }
  }
}

test("working plain chat with one account, Sonnet 5.5 High and Stop stays on one row at 320px", async ({
  page,
}) => {
  async function measureChat(width: number) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(
      `http://127.0.0.1:${port}/gallery.html?kind=plain&account=0&w=${width}&model=sonnet&working=1#composer-row`,
    );
    await expect(
      page.getByRole("button", { name: "Stop", exact: true }),
    ).toBeVisible();
    return page.getByTestId("session-lamp").evaluate(measureRow);
  }

  const wide = await measureChat(1024);
  const narrow = await measureChat(320);
  expect(wide.rows).toBe(1);
  expect(narrow.rows).toBe(1);
  expect(narrow.dotVisible).toBe(true);
  expect(narrow.dotInsideRow).toBe(true);
  expect(narrow.composerHeight).toBe(wide.composerHeight);
  expect(narrow.visible).toBeGreaterThanOrEqual(6);
  expect(narrow.boxes.label.width).toBeGreaterThanOrEqual(52);
});

const desktopCases = [
  {
    label: "Opus 5.5",
    width: 51.86,
    effort: 236.7,
    chevron: 267.77,
    dot: 297.77,
    word: 309.77,
  },
  {
    label: "Sonnet 5.5",
    width: 62.34,
    effort: 247.19,
    chevron: 278.25,
    dot: 308.25,
    word: 320.25,
  },
  {
    label: "Default model",
    width: 80.7,
    effort: 265.55,
    chevron: 296.61,
    dot: 326.61,
    word: 338.61,
  },
];

for (const baseline of desktopCases) {
  for (const w of [1024, 1440]) {
    for (const working of [0, 1]) {
      const query = `kind=plain&w=${w}&working=${working}&label=${encodeURIComponent(baseline.label)}`;
      test(`composer desktop geometry ${query}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: 900 });
        await page.goto(
          `http://127.0.0.1:${port}/gallery.html?${query}#composer-row`,
        );
        const { boxes } = await page
          .getByTestId("session-lamp")
          .evaluate(measureRow);

        function checkBox(name: keyof typeof boxes, x: number, width: number) {
          expect(Math.abs(boxes[name].x - x), `${name} x`).toBeLessThanOrEqual(
            0.01,
          );
          expect(
            Math.abs(boxes[name].width - width),
            `${name} width`,
          ).toBeLessThanOrEqual(0.01);
        }

        checkBox("label", 178.84, baseline.width);
        checkBox("effort", baseline.effort, 25.06);
        checkBox("chevron", baseline.chevron, 12);
        checkBox("dot", baseline.dot, 6);
        checkBox("word", baseline.word, working ? 50.58 : 28.91);
      });
    }
  }
}
