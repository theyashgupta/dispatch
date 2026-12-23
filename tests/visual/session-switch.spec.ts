import { expect, test } from "@playwright/test";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;
const gallery = `http://127.0.0.1:${port}/gallery.html`;

test("switching sessions removes the previous question without duplicate keys", async ({
  page,
}) => {
  const duplicateKeys: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /two children with the same key/i.test(message.text())
    ) {
      duplicateKeys.push(message.text());
    }
  });

  await page.goto(gallery + "#session-switch");
  const question = page.getByText("Which file format do you want?", {
    exact: true,
  });
  await expect(question).toBeVisible();
  await page.getByRole("button", { name: "Switch to session B" }).click();
  await expect.soft(question).toHaveCount(0);
  expect(duplicateKeys).toEqual([]);
});

test("advancing a question removes both options with the same label", async ({
  page,
}) => {
  await page.goto(gallery + "#repeated-questions");
  const panel = page.locator("[data-request-panel]");
  const old = panel.getByText("Text", { exact: true });
  await expect(old).toHaveCount(2);
  await panel.getByText("PDF", { exact: true }).click();
  await panel.getByRole("button", { name: "Next" }).click();
  await expect(panel.getByText("Which size?")).toBeVisible();
  await expect(old).toHaveCount(0);
});

test("updating resolved answers removes both rows with the same prompt", async ({
  page,
}) => {
  await page.goto(gallery + "#repeated-questions");
  const answers = page.locator("dl");
  const old = answers.getByText("Which format?", { exact: true });
  await expect(old).toHaveCount(2);
  await page.getByRole("button", { name: "Update answers" }).click();
  await expect(old).toHaveCount(0);
  await expect(answers.getByText("Small")).toBeVisible();
});
