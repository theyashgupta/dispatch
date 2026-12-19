import { expect, test, type Page } from "@playwright/test";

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
  function naturalWidth(element: Element, parent: Element = row) {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.style.cssText =
      "position:absolute;visibility:hidden;width:max-content";
    parent.append(copy);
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
  const labelWidth = label.getBoundingClientRect().width;
  const prefix = document.createRange();
  prefix.selectNodeContents(sizer.firstChild!);
  const prefixWidth = prefix.getBoundingClientRect().width;
  const neighbours = [...controls, status].map((element) =>
    element.getBoundingClientRect(),
  );
  const gaps = neighbours
    .slice(1)
    .map((box, i) => box.left - neighbours[i].right);

  const style = getComputedStyle(label);
  const clipped = label.scrollHeight > label.clientHeight;

  return {
    singleTextRun:
      label.childNodes.length === 1 && text.nodeType === Node.TEXT_NODE,
    hiddenPrefix:
      sizer.firstChild!.textContent === text.data.slice(0, 8) &&
      getComputedStyle(sizer).visibility === "hidden",
    clampedWhenClipped:
      !clipped ||
      (style.webkitLineClamp === "1" && style.overflow === "hidden"),
    gap,
    gaps,
    labelWidth,
    naturalLabelWidth: naturalWidth(label, labelGrid),
    prefixWidth,
    sharesRow: Math.abs(center(model) - dotCenter) <= 8,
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
    effortVisible:
      effort.textContent === "high" &&
      inside(effort.getBoundingClientRect(), model.getBoundingClientRect()),
  };
}

async function openRow(page: Page, width: number, query: string) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(
    `http://127.0.0.1:${port}/gallery.html?${query}#composer-row`,
  );
  return page.getByTestId("session-lamp").evaluate(measureRow);
}

for (const kind of ["plain", "card", "question"]) {
  for (const w of [320, 360, 390, 1024, 1440]) {
    for (const long of [0, 1]) {
      for (const working of [0, 1]) {
        const query = `kind=${kind}&w=${w}&long=${long}&working=${working}`;
        test(`composer row ${query}`, async ({ page }) => {
          const result = await openRow(page, w, query);
          expect(result).toMatchObject({
            singleTextRun: true,
            hiddenPrefix: true,
            clampedWhenClipped: true,
            sharesRow: true,
            dotVisible: true,
            wholeOrHidden: true,
            effortVisible: true,
          });
          expect(result.labelWidth).toBeGreaterThanOrEqual(result.prefixWidth);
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
  expect(narrow.labelWidth).toBeGreaterThanOrEqual(narrow.prefixWidth);
});

const desktopLabels = ["Opus 5.5", "Sonnet 5.5", "Default model"];

for (const label of desktopLabels) {
  for (const w of [1024, 1440]) {
    for (const working of [0, 1]) {
      const query = `kind=plain&w=${w}&working=${working}&label=${encodeURIComponent(label)}`;
      test(`composer desktop geometry ${query}`, async ({ page }) => {
        const result = await openRow(page, w, query);
        expect(result.labelWidth).toBe(result.naturalLabelWidth);
        for (const gap of result.gaps) expect(gap).toBe(result.gap);
        expect(result.sharesRow).toBe(true);
      });
    }
  }
}

function testPhoneHeight(
  kind: string,
  w: number,
  working: number,
  account: number,
  label: string,
) {
  const query = `kind=${kind}&w=${w}&working=${working}&account=${account}&label=${encodeURIComponent(label)}`;
  test(`composer phone height ${query}`, async ({ page }) => {
    const result = await openRow(page, w, query);
    expect(result).toMatchObject({
      sharesRow: true,
      dotVisible: true,
      dotInsideRow: true,
      wholeOrHidden: true,
      effortVisible: true,
    });
    expect(result.composerHeight).toBeLessThanOrEqual(96);
  });
}

for (const label of ["Opus 5.5", "Sonnet 5.5"]) {
  testPhoneHeight("plain", 320, 1, 1, label);
  testPhoneHeight("card", 320, 0, 1, label);
  testPhoneHeight("card", 360, 1, 1, label);
}
testPhoneHeight("card", 340, 1, 1, "GPT-5");

for (const kind of ["plain", "card"]) {
  for (const w of [320, 340, 360]) {
    for (const working of [0, 1]) {
      for (const label of [
        ...desktopLabels,
        "GPT-5",
        "Claude Sonnet 4.5 long model name",
      ]) {
        testPhoneHeight(kind, w, working, 0, label);
      }
    }
  }
}
