import { expect, test, type Page } from "@playwright/test";
import type { Item, PrDetail } from "../../src/shared/types.js";
import type {
  PrReviewSession,
  ReviewClones,
} from "../../src/shared/pr-review.js";
import {
  now,
  ITEMS,
  THIRTY,
  DETAIL,
  FINDINGS,
  reviewRun,
  reviewSession,
  RUNNING,
  FINISHED,
  CLONE_PATH,
  NO_CLONE,
  LONG_CLONE,
  FETCH_WARNING,
  RUNNING_WITH_BASE,
  FINISHED_WITH_BASE,
  FORTY,
  reviewed,
  stubPullRequests,
  visible,
  startButton,
  openStartDialog,
  DETAIL_URL,
  LIST_URL,
  finishedWith,
  openPost,
} from "./pull-requests-fixture.js";
import { accountsBody, mockAccounts, okUsage } from "./accounts-fixture.js";

async function expectCappedStatus(page: Page) {
  if (page.viewportSize()!.width < 1024) return;
  const status = page
    .getByTitle("Stopped at the spend cap", { exact: true })
    .locator("visible=true");
  await expect(status).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
}

const screens: {
  name: string;
  url: string;
  session?: PrReviewSession;
  items?: Item[];
  detail?: PrDetail;
  clones?: ReviewClones;
  accounts?: true;
  wideOnly?: boolean;
  ready: (page: Page) => Promise<void>;
}[] = [
  {
    name: "pull-requests-list",
    url: LIST_URL,
    ready: async (page) => {
      await expect(page.locator('[id^="pr-row-"]')).toHaveCount(4);
      if ((page.viewportSize()?.width ?? 0) >= 1024)
        await expect(page.getByText("Grouped by your next step")).toBeVisible();
    },
  },
  {
    name: "pull-requests-list-empty",
    url: LIST_URL,
    items: [],
    ready: async (page) => {
      await expect(page.getByText("No open pull requests")).toBeVisible();
    },
  },
  {
    name: "pull-requests-list-30",
    url: LIST_URL,
    items: THIRTY,
    ready: async (page) => {
      await expect(page.locator('[id^="pr-row-"]')).toHaveCount(30);
    },
  },
  {
    name: "pull-requests-list-decide",
    url: LIST_URL,
    session: FINISHED,
    wideOnly: true,
    ready: async (page) => {
      await page.getByRole("button", { name: "Decide 4" }).click();
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await expect(page.getByRole("radio", { name: /^One/ })).toBeChecked();
    },
  },
  {
    name: "pull-requests-detail",
    url: DETAIL_URL,
    ready: async (page) => {
      await visible(page, "button", "Start review");
      await expect(
        page.getByText("2 review comments already on the pull request"),
      ).toBeVisible();
      await expect(startButton(page)).toBeEnabled();
    },
  },
  {
    name: "pull-requests-detail-dialog",
    url: DETAIL_URL,
    ready: async (page) => {
      const dialog = await openStartDialog(page);
      await expect(dialog.getByText("This pull request")).toBeVisible();
      await expect(dialog.getByRole("checkbox")).toHaveCount(3);
      await expect(dialog.getByRole("checkbox").first()).toBeChecked();
      await expect(dialog.getByRole("checkbox").first()).toBeDisabled();
      await expect(
        dialog.getByRole("button", { name: "Start", exact: true }),
      ).toBeFocused();
    },
  },
  {
    name: "pull-requests-detail-dialog-context",
    url: DETAIL_URL,
    ready: async (page) => {
      const dialog = await openStartDialog(page);
      await expect(dialog.getByText("This pull request")).toBeVisible();
      const web = dialog.getByRole("checkbox").nth(2);
      await web.click();
      await expect(web).toBeChecked();
      await expect(dialog.getByRole("checkbox").nth(1)).not.toBeChecked();
    },
  },
  {
    name: "pull-requests-detail-dialog-no-match",
    url: DETAIL_URL,
    clones: NO_CLONE,
    ready: async (page) => {
      const dialog = await openStartDialog(page);
      await expect(
        dialog.getByText(
          "No repository in this folder has visual/app as its origin.",
          { exact: false },
        ),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Start", exact: true }),
      ).toBeDisabled();
    },
  },
  {
    name: "pull-requests-detail-dialog-account",
    url: DETAIL_URL,
    accounts: true,
    ready: async (page) => {
      const dialog = await openStartDialog(page);
      await expect(
        dialog.getByRole("button", {
          name: "Account: Default, Active account",
        }),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Start", exact: true }),
      ).toBeFocused();
    },
  },
  {
    name: "pull-requests-review-chat-account",
    url: DETAIL_URL,
    session: {
      ...RUNNING,
      claudeAccountId: "a1",
      pendingClaudeAccountId: "a2",
      accountPinned: true,
    },
    accounts: true,
    ready: async (page) => {
      const toggle = page
        .getByRole("button", { name: /^Chat, / })
        .locator("visible=true");
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click();
      await expect(
        page.getByText("I am checking the cap now.").locator("visible=true"),
      ).toBeVisible();
      await expect(
        page
          .getByRole("button", { name: "Account: Default" })
          .locator("visible=true"),
      ).toBeVisible();
      await expect(
        page
          .getByText("Moves to Team after this turn.")
          .locator("visible=true"),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-running",
    url: DETAIL_URL,
    session: RUNNING,
    ready: async (page) => {
      await expect(page.getByText("Findings · 2 so far")).toBeVisible();
      await visible(page, "button", "Chat, Working");
      await expect(page.getByText("(this turn $0.12)")).toBeVisible();
      expect(
        await page.evaluate(
          () => getComputedStyle(document.activeElement!).outlineStyle,
        ),
      ).toBe("none");
    },
  },
  {
    name: "pull-requests-review-running-base",
    url: DETAIL_URL,
    session: RUNNING_WITH_BASE,
    ready: async (page) => {
      await expect(page.getByText("Findings · 2 so far")).toBeVisible();
      await expect(
        page.getByText("base main, merge base 9f8e7d6").locator("visible=true"),
      ).toBeVisible();
      await expect(
        page.getByText(FETCH_WARNING).locator("visible=true"),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-running-long-clone",
    url: DETAIL_URL,
    session: { ...RUNNING_WITH_BASE, repoPath: LONG_CLONE.clones[0].path },
    ready: async (page) => {
      await expect(page.getByText("Findings · 2 so far")).toBeVisible();
      await expect(
        page
          .getByText(LONG_CLONE.clones[0].path, { exact: true })
          .locator("visible=true"),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-chat-open",
    url: DETAIL_URL,
    session: RUNNING,
    ready: async (page) => {
      const toggle = page
        .getByRole("button", { name: /^Chat, / })
        .locator("visible=true");
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click();
      await expect(
        page.getByText("I am checking the cap now.").locator("visible=true"),
      ).toBeVisible();
      await expect(
        page
          .getByRole("button", { name: "Stop", exact: true })
          .locator("visible=true"),
      ).toBeVisible();
      await visible(page, "button", "Close the chat");
    },
  },
  {
    name: "pull-requests-review-ask",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("a");
      await expect(
        page.getByRole("textbox", { name: "Message Claude" }),
      ).toHaveValue(/^About finding f\d at \S+:\d+: $/);
      await expect(
        page.getByRole("textbox", { name: "Message Claude" }),
      ).toBeFocused();
    },
  },
  {
    name: "pull-requests-review-chat-cap",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await page
        .getByRole("button", { name: /^Chat, / })
        .locator("visible=true")
        .click();
      const box = page.getByRole("textbox", { name: "Message Claude" });
      await box.fill("Is the cap on line 38 still needed?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect(
        page.getByText("This run reached its $3.00 spend cap."),
      ).toBeVisible();
      await visible(page, "button", "Raise cap");
      await expect(box).toHaveValue("Is the cap on line 38 still needed?");
    },
  },
  {
    name: "pull-requests-review-chat-cap-refused",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await page
        .getByRole("button", { name: /^Chat, / })
        .locator("visible=true")
        .click();
      const box = page.getByRole("textbox", { name: "Message Claude" });
      await box.fill("Is the cap on line 38 still needed?");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      const chatPanel = page.getByRole("complementary", {
        name: "Review chat",
      });
      await chatPanel
        .getByRole("button", { name: "Raise cap", exact: true })
        .click();
      await expect(chatPanel.getByRole("alert").last()).toBeVisible();
      await expect(
        page.getByText("Couldn't reach GitHub.").locator("visible=true"),
      ).toHaveCount(1);
    },
  },
  {
    name: "pull-requests-review-waiting",
    url: DETAIL_URL,
    session: reviewed({ status: "waiting", findings: FINDINGS.slice(0, 2) }),
    ready: async (page) => {
      await expect(
        page.getByText("Answer in the chat to continue"),
      ).toBeVisible();
      await visible(page, "button", "Run again");
    },
  },
  {
    name: "pull-requests-review-capped",
    url: DETAIL_URL,
    session: reviewed({
      status: "capped",
      costUsd: 3.02,
      findings: FINDINGS.slice(0, 2),
    }),
    ready: async (page) => {
      await visible(page, "button", "Raise cap and continue");
      await expectCappedStatus(page);
    },
  },
  {
    name: "pull-requests-review-findings-base",
    url: DETAIL_URL,
    session: FINISHED_WITH_BASE,
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await expect(
        page.getByText(CLONE_PATH, { exact: true }).locator("visible=true"),
      ).toBeVisible();
      await expect(
        page
          .getByText("1 more repository: api", { exact: true })
          .locator("visible=true"),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-findings",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await visible(page, "button", "Post 2 comments");
    },
  },
  {
    name: "pull-requests-review-keys",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expect(
        page.getByLabel("Finding 2 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("2");
      await expect(page.getByRole("radio", { name: /^All/ })).toBeChecked();
      await page.keyboard.press("1");
      await expect(
        page.getByRole("radio", { name: /^(One|Finding)/ }),
      ).toBeChecked();
      await page.keyboard.press("ArrowLeft");
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page
        .getByRole("button", { name: /^Keep/ })
        .locator("visible=true")
        .focus();
    },
  },
  {
    name: "pull-requests-review-edit",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("e");
      await expect(
        page.getByRole("textbox", { name: "Comment text" }),
      ).toBeFocused();
      await visible(page, "button", "Save and keep");
    },
  },
  {
    name: "pull-requests-review-outside-diff",
    url: DETAIL_URL,
    session: finishedWith({ kept: ["f1", "f2", "f3"] }),
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 4 of 5").locator("visible=true"),
      ).toBeVisible();
      await expect(
        page.getByText("This line is not in the diff.", { exact: false }),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-findings-40",
    url: DETAIL_URL,
    session: reviewed({ findings: FORTY, kept: ["g1", "g2"] }),
    ready: async (page) => {
      await visible(page, "button", "Post 2 comments");
    },
  },
  {
    name: "pull-requests-review-all-40",
    url: DETAIL_URL,
    session: reviewed({ findings: FORTY, kept: ["g1", "g2"] }),
    ready: async (page) => {
      await page
        .getByRole("radio", { name: /^All/ })
        .locator("visible=true")
        .click();
      await visible(page, "button", "Keep all 14 should fix findings");
    },
  },
  {
    name: "pull-requests-review-head-moved",
    url: DETAIL_URL,
    session: reviewed({}, { latestHeadSha: "89abcdef".padEnd(40, "0") }),
    ready: async (page) => {
      await expect(
        page.getByText("Head moved to 89abcde since the review"),
      ).toBeVisible();
      await visible(page, "button", "Re-review");
      await visible(page, "button", "Run full review");
      await expect(page.getByRole("button", { name: "Run again" })).toHaveCount(
        0,
      );
    },
  },
  {
    name: "pull-requests-review-failed",
    url: DETAIL_URL,
    session: reviewed({
      status: "failed",
      findings: [],
      error: "claude exited with code 1 before it wrote a finding.",
    }),
    ready: async (page) => {
      await expect(page.getByText("Review failed at 0123456")).toBeVisible();
      await visible(page, "button", "Run again");
    },
  },
  {
    name: "pull-requests-review-no-findings",
    url: DETAIL_URL,
    session: reviewed({ findings: [] }),
    ready: async (page) => {
      await expect(page.getByText("No findings at 0123456")).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-confirm",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      const dialog = await openPost(page);
      await expect(
        dialog.getByRole("button", { name: "Post 2 comments" }),
      ).toBeEnabled();
    },
  },
  {
    name: "pull-requests-review-post-failed",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      const dialog = await openPost(page);
      await dialog.getByRole("button", { name: "Post 2 comments" }).click();
      await expect(
        dialog.getByText(
          "Couldn't reach GitHub. Check your connection and try again.",
        ),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-approve",
    url: DETAIL_URL,
    session: { ...FINISHED, isMine: false },
    ready: async (page) => {
      const dialog = await openPost(page);
      await dialog.getByRole("radio", { name: "Approve" }).click();
      await expect(
        dialog.getByRole("button", { name: "Approve and post 2" }),
      ).toBeEnabled();
    },
  },
  {
    name: "pull-requests-review-approve-no-findings",
    url: DETAIL_URL,
    session: reviewed({ findings: [] }, { isMine: false }),
    ready: async (page) => {
      const dialog = await openPost(page);
      await expect(
        dialog.getByRole("radio", { name: "Approve" }),
      ).toBeChecked();
      await expect(
        dialog.getByRole("button", { name: "Approve", exact: true }),
      ).toBeEnabled();
    },
  },
  {
    name: "pull-requests-review-approve-off",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      const dialog = await openPost(page);
      await expect(
        dialog.getByRole("radio", { name: "Approve" }),
      ).toBeDisabled();
      await expect(
        dialog.getByText("You cannot approve your own pull request."),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-merge-confirm",
    url: DETAIL_URL,
    detail: {
      ...DETAIL,
      merge: {
        mergeableState: "unstable",
        canMerge: true,
        squashAllowed: true,
      },
    },
    ready: async (page) => {
      await page.getByRole("button", { name: "Squash and merge" }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await expect(
        page.getByText("1 check is failing.", { exact: false }),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-merge-blocked",
    url: DETAIL_URL,
    detail: {
      ...DETAIL,
      merge: { mergeableState: "blocked", canMerge: true, squashAllowed: true },
    },
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: "Squash and merge" }),
      ).toBeDisabled();
      await expect(page.getByTestId("pr-merge-reason")).toHaveText(
        "GitHub blocks the merge: a required review or a required check is missing.",
      );
      const merge = await page
        .getByRole("button", { name: "Squash and merge" })
        .boundingBox();
      const reason = await page.getByTestId("pr-merge-reason").boundingBox();
      const github = await page
        .getByRole("button", { name: "Open on GitHub" })
        .locator("visible=true")
        .boundingBox();
      if (page.viewportSize()!.width < 1024) {
        expect(reason!.x).toBe(merge!.x);
        expect(github!.x).toBe(merge!.x);
      } else {
        expect(reason!.x + reason!.width).toBe(merge!.x + merge!.width);
      }
    },
  },
  {
    name: "pull-requests-merge-refused",
    url: DETAIL_URL,
    detail: {
      ...DETAIL,
      merge: { mergeableState: "clean", canMerge: true, squashAllowed: true },
    },
    ready: async (page) => {
      await page.getByRole("button", { name: "Squash and merge" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Squash and merge" })
        .click();
      await expect(
        page.getByText('Required status check "build" is failing.'),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-merged",
    url: DETAIL_URL,
    session: { ...FINISHED, state: "stopped", stoppedReason: "merged" },
    detail: { ...DETAIL, state: "merged" },
    ready: async (page) => {
      await expect(
        page.getByText("Merged on GitHub", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /^Keep/ }).locator("visible=true"),
      ).toBeDisabled();
      await expect(
        page.locator('[id="pr-row-github:visual/app#12"]'),
      ).toHaveCount(0);
    },
  },
  {
    name: "pull-requests-detail-closed",
    url: DETAIL_URL,
    detail: { ...DETAIL, state: "closed" },
    ready: async (page) => {
      await expect(page.getByText("Closed on GitHub")).toBeVisible();
      await expect(
        page.getByRole("button", { name: /^Start review/ }),
      ).toHaveCount(0);
      await expect(
        page.getByText("The pull request is no longer open on GitHub."),
      ).toBeVisible();
      await expect(
        page.locator('[id="pr-row-github:visual/app#12"]'),
      ).toHaveCount(0);
    },
  },
  {
    name: "pull-requests-review-chat-unsent",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await page.route("**/api/pr-reviews/visual__app__12/stream", (route) =>
        route.fulfill({
          json: {
            alive: false,
            turn: "idle",
            queued: 0,
            requests: [],
            terminal: false,
            notice:
              "Claude stopped at the spend cap. 1 queued message was not sent: the spend cap was reached.",
            unsent: "Also check the retry test.",
          },
        }),
      );
      await page
        .getByRole("button", { name: /^Chat, / })
        .locator("visible=true")
        .click();
      await expect(
        page.getByRole("textbox", { name: "Message Claude" }),
      ).toHaveValue("Also check the retry test.");
      await expect(
        page.getByText("1 queued message was not sent", { exact: false }),
      ).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-chat-starting",
    url: DETAIL_URL,
    session: {
      ...reviewSession(reviewRun({ status: "starting", findings: [] })),
      state: "starting",
    },
    ready: async (page) => {
      const toggle = page
        .getByRole("button", { name: /^Chat, / })
        .locator("visible=true");
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click();
      await expect(
        page.getByText("Loading conversation").locator("visible=true"),
      ).toBeVisible();
      await expect(page.getByText("I am checking the cap now.")).toHaveCount(0);
    },
  },
  {
    name: "pull-requests-review-capped-skip",
    url: DETAIL_URL,
    session: reviewed({
      status: "capped",
      costUsd: 3.02,
      findings: FINDINGS.slice(0, 2),
    }),
    ready: async (page) => {
      await page
        .getByRole("button", { name: "Skip to the finished review" })
        .click();
      await expect(
        page.getByText("The review stopped before it ended."),
      ).toBeVisible();
      await visible(page, "button", "Raise cap and continue");
      await expectCappedStatus(page);
    },
  },
  {
    name: "pull-requests-review-recheck-refused",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await page.route(
        "**/api/pr-reviews/visual__app__12/runs/run-1/findings/*/recheck",
        (route) =>
          route.fulfill({
            status: 409,
            json: {
              error: "session-busy",
              message: "Claude is still answering. Recheck when it is done.",
            },
          }),
      );
      await page
        .getByRole("button", { name: "Recheck" })
        .locator("visible=true")
        .click();
      await expect(
        page.getByText("Claude is still answering. Recheck when it is done."),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /^Chat, / }).locator("visible=true"),
      ).toHaveAttribute("aria-expanded", "false");
    },
  },
  {
    name: "pull-requests-review-recheck-sent",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await page.route(
        "**/api/pr-reviews/visual__app__12/runs/run-1/findings/*/recheck",
        (route) =>
          route.fulfill({ contentType: "application/json", body: "{}" }),
      );
      await page
        .getByRole("button", { name: "Recheck" })
        .locator("visible=true")
        .click();
      await expect(
        page.getByText("I am checking the cap now.").locator("visible=true"),
      ).toBeVisible();
      await expect(
        page.getByText("Sent the recheck to the session."),
      ).toBeInViewport({ ratio: 1 });
      if (page.viewportSize()!.width >= 1024) {
        const toast = await page
          .getByText("Sent the recheck to the session.")
          .boundingBox();
        const recheck = await page
          .getByRole("button", { name: "Recheck" })
          .locator("visible=true")
          .boundingBox();
        expect(toast!.y + toast!.height).toBeLessThan(recheck!.y);
      }
    },
  },
  {
    name: "pull-requests-review-crashed",
    url: DETAIL_URL,
    session: reviewed({
      status: "waiting",
      findings: FINDINGS.slice(0, 2),
      error: "claude exited with code 1.",
    }),
    ready: async (page) => {
      await expect(page.getByText("Claude stopped at 0123456")).toBeVisible();
      await expect(
        page.getByText("Claude stopped before the review finished."),
      ).toBeVisible();
      await expect(page.getByText("Waiting for you")).toHaveCount(0);
      await visible(page, "button", "Run again");
    },
  },
];

const shoot = async (
  page: Page,
  screen: (typeof screens)[number],
  file: string,
  theme: "dark" | "light",
) => {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.addInitScript((value) => {
    localStorage.setItem("dsp.theme", value);
  }, theme);
  await stubPullRequests(
    page,
    screen.session ?? null,
    screen.items ?? ITEMS,
    screen.detail,
    screen.clones,
  );
  if (screen.accounts) await mockAccounts(page, now);
  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(screen.url);
  await accounts;
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  await screen.ready(page);
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(file, {
    mask: [
      page.locator("iframe"),
      page.getByRole("button", { name: /^Claude account/ }),
      page.locator("#usage-chip"),
      page.locator('[role="status"][aria-live="polite"]'),
    ],
  });
};

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const screen of screens) {
        test(screen.name, async ({ page }) => {
          test.skip(
            screen.wideOnly === true && width < 1024,
            "The list shows its row actions from 1024 px.",
          );
          await shoot(
            page,
            screen,
            `${screen.name}-${theme}-${width}.png`,
            theme,
          );
        });
      }
    });
  }
}

const NARROW_SCREENS = ["pull-requests-review-running-long-clone"];

for (const theme of ["dark", "light"] as const) {
  for (const width of [375, 320]) {
    test.describe(`${theme} ${width} narrow`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const name of NARROW_SCREENS) {
        test(name, async ({ page }) => {
          await shoot(
            page,
            screens.find((s) => s.name === name)!,
            `${name}-${theme}-${width}.png`,
            theme,
          );
        });
      }
    });
  }
}

const BRIEFING_LAYOUTS: {
  name: string;
  widths: number[];
  storage: Record<string, string>;
}[] = [
  { name: "open", widths: [1280, 1920], storage: {} },
  {
    name: "list-collapsed",
    widths: [1280, 1440, 1920],
    storage: { "dsp.pr.list.collapsed": "true" },
  },
  {
    name: "sidebar-collapsed",
    widths: [1280, 1440, 1920],
    storage: { "dsp.nav": "collapsed" },
  },
];

for (const layout of BRIEFING_LAYOUTS) {
  for (const width of layout.widths) {
    test.describe(`dark ${width} ${layout.name}`, () => {
      test.use({ colorScheme: "dark", viewport: { width, height: 900 } });
      const name = `pull-requests-detail-${layout.name}`;
      test(name, async ({ page }) => {
        await page.addInitScript((items: Record<string, string>) => {
          for (const [key, value] of Object.entries(items)) {
            localStorage.setItem(key, value);
          }
        }, layout.storage);
        await shoot(
          page,
          screens.find((s) => s.name === "pull-requests-detail")!,
          `${name}-dark-${width}.png`,
          "dark",
        );
      });
    });
  }
}

/**
 * List the overflowing titles, cut buttons and sideways scroll.
 *
 * @remarks It waits for the web fonts first, because a fallback font has other widths.
 */
const tableFaults = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready);
  return page.locator('[data-slot="table-container"]').evaluate((container) => {
    const edge = container.getBoundingClientRect().right;
    const titles = [...container.querySelectorAll("th")].filter(
      (th) => th.getClientRects().length > 0 && th.textContent?.trim(),
    );
    const shown = (name: string) =>
      titles.some((th) => th.textContent?.trim() === name);
    const wide = container.clientWidth >= 768;
    return [
      ...titles
        .filter((th) => th.scrollWidth > th.clientWidth)
        .map((th) => `title "${th.textContent?.trim()}" overflows its column`),
      ...["Comment", "Decision"]
        .filter((name) => !shown(name))
        .map((name) => `title "${name}" does not show`),
      ...(shown("Where") === wide
        ? []
        : [
            `title "Where" is ${wide ? "hidden" : "shown"} at ${container.clientWidth} px`,
          ]),
      ...[...container.querySelectorAll("button")]
        .filter((button) => button.getBoundingClientRect().right > edge + 0.5)
        .map((button) => `button "${button.ariaLabel ?? ""}" is cut`),
      ...(container.scrollWidth > container.clientWidth
        ? ["the table scrolls sideways"]
        : []),
    ];
  });
};

const ALL_LAYOUTS: { name: string; storage: Record<string, string> }[] = [
  { name: "list-open", storage: {} },
  { name: "list-collapsed", storage: { "dsp.pr.list.collapsed": "true" } },
];

for (const layout of ALL_LAYOUTS) {
  for (const width of [390, 768, 1024, 1182, 1194, 1280, 1374, 1386]) {
    test.describe(`${width} ${layout.name} all view`, () => {
      test.use({ viewport: { width, height: 900 } });
      test("each column title reads and each button is in view", async ({
        page,
      }) => {
        await page.addInitScript((items: Record<string, string>) => {
          for (const [key, value] of Object.entries(items)) {
            localStorage.setItem(key, value);
          }
        }, layout.storage);
        const screen = screens.find(
          (s) => s.name === "pull-requests-review-all-40",
        )!;
        await stubPullRequests(page, screen.session!, ITEMS);
        await page.goto(screen.url);
        await screen.ready(page);
        expect(await tableFaults(page)).toEqual([]);
      });
    });
  }
}

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} 1024 list open all view`, () => {
    test.use({ colorScheme: theme, viewport: { width: 1024, height: 900 } });
    test("pull-requests-review-all-40-list-open", async ({ page }) => {
      const screen = screens.find(
        (s) => s.name === "pull-requests-review-all-40",
      )!;
      await shoot(
        page,
        {
          ...screen,
          ready: async (ready) => {
            await screen.ready(ready);
            expect(await tableFaults(ready)).toEqual([]);
            await expect(
              ready.getByText("Disconnected, reconnecting"),
            ).toHaveCount(0);
          },
        },
        `pull-requests-review-all-40-list-open-${theme}-1024.png`,
        theme,
      );
    });
  });
}

test.describe("dark 1440 merged while the review runs", () => {
  test.use({ colorScheme: "dark", viewport: { width: 1440, height: 900 } });
  test("the review stays cancellable and its chat sends nothing", async ({
    page,
  }) => {
    await page.clock.install({ time: now });
    await stubPullRequests(page, RUNNING, ITEMS, {
      ...DETAIL,
      state: "merged",
    });
    await page.goto(DETAIL_URL);
    await expect(
      page.getByText("Merged on GitHub", { exact: true }),
    ).toBeVisible();
    await visible(page, "button", "Cancel");
    await visible(page, "button", "Stop session");
    await expect(
      page.getByText("The pull request is merged on GitHub."),
    ).toBeVisible();
    await expect(
      page.locator('[id="pr-row-github:visual/app#12"]'),
    ).toHaveCount(0);
  });
});

test.describe("review reruns", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  const last = { model: "claude-sonnet-5-5", effort: "medium" };
  const session = {
    repoPath: CLONE_PATH,
    accountPinned: true,
    claudeAccountId: "a1",
    extraWorktrees: [
      {
        repoPath: "/Users/visual/shared/lib",
        worktreePath: "/tmp/lib-review",
        base: "release",
        baseRef: null,
      },
    ],
  };
  const failed = reviewed(
    { ...last, status: "failed", findings: [], error: "Review failed" },
    session,
  );
  const moved = reviewed(last, {
    ...session,
    latestHeadSha: "89abcdef".padEnd(40, "0"),
  });

  async function openRerun(page: Page, seed: PrReviewSession, action: string) {
    await page.clock.install({ time: now });
    await stubPullRequests(page, seed, ITEMS);
    const accounts = accountsBody(now, 2);
    accounts.accounts[1] = {
      ...accounts.accounts[1],
      state: "available",
      limitedUntil: null,
      usage: okUsage(now, 21, 45),
    };
    await page.route("**/api/accounts", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: accounts })
        : route.fallback(),
    );
    const shared = "/Users/visual/shared";
    await page.route(
      (url) => url.pathname.startsWith("/api/workspace-folders"),
      (route) => {
        const url = new URL(route.request().url());
        if (route.request().method() !== "GET") return route.abort();
        if (url.pathname === "/api/workspace-folders") {
          return route.fulfill({
            json: { folders: ["/Users/visual/work", shared], lastUsed: null },
          });
        }
        if (url.searchParams.get("path") !== shared) return route.fallback();
        return route.fulfill({
          json: {
            repos: [{ path: shared + "/lib", name: "lib", base: "main" }],
          },
        });
      },
    );
    const calls: { path: string; body: unknown }[] = [];
    await page.route(
      (url) => url.pathname.startsWith("/api/pr-reviews"),
      (route) => {
        const req = route.request();
        if (req.method() !== "POST") return route.fallback();
        calls.push({
          path: new URL(req.url()).pathname,
          body: req.postDataJSON(),
        });
        return route.fulfill({ json: seed });
      },
    );
    await page.goto(DETAIL_URL);
    await expect(page.locator("div.z-9999")).toHaveCount(0);
    await page
      .getByRole("button", { name: action, exact: true })
      .locator("visible=true")
      .click();
    const dialog = page.getByRole("dialog", { name: "Start review" });
    const start = dialog.getByRole("button", { name: "Start", exact: true });
    await expect(start).toBeFocused();
    expect(calls).toEqual([]);
    return { dialog, start, calls };
  }

  for (const [label, seed, route] of [
    ["Run again", failed, "run-again"],
    ["Re-review", moved, "re-review"],
  ] as const) {
    test(
      label + " keeps context and sends the new account and model",
      async ({ page }) => {
        const { dialog, start, calls } = await openRerun(page, seed, label);
        const model = dialog.getByRole("combobox", { name: "Model" });
        await expect(model).toHaveText("Sonnet 5.5");
        await expect(
          dialog.getByRole("combobox", { name: "Effort" }),
        ).toHaveText("Medium");
        await expect(
          dialog.getByRole("checkbox", {
            name: "/Users/visual/shared/lib",
            exact: true,
          }),
        ).toBeChecked();
        await expect(
          dialog.getByRole("button", {
            name: "Edit base branch for /Users/visual/shared/lib",
          }),
        ).toHaveText("release");
        await dialog
          .getByRole("button", { name: "Account: Default, This review" })
          .click();
        await page.getByRole("option", { name: "Team", exact: true }).click();
        await model.click();
        await page
          .getByRole("option", { name: "Opus 5.5", exact: true })
          .click();
        expect(calls).toEqual([]);
        await start.click();
        await expect
          .poll(() => calls)
          .toEqual([
            {
              path: `/api/pr-reviews/${seed.id}/${route}`,
              body: {
                accountId: "a2",
                model: "claude-opus-5-5",
                effort: "medium",
              },
            },
          ]);
      },
    );
  }

  test("a live review with missing context starts a new chat without that repository", async ({
    page,
  }) => {
    const seed = {
      ...failed,
      extraWorktrees: [
        ...session.extraWorktrees,
        {
          repoPath: "/archive/old",
          worktreePath: "/tmp/old-review",
          base: "main",
          baseRef: null,
        },
      ],
    };
    const { dialog, start, calls } = await openRerun(page, seed, "Run again");
    await expect(dialog.getByText("/archive/old")).toBeVisible();
    await expect(
      dialog.getByText(
        "The review will start in a new chat, without this repository.",
      ),
    ).toBeVisible();
    await start.click();
    await expect
      .poll(() => calls)
      .toEqual([
        {
          path: "/api/pr-reviews",
          body: expect.objectContaining({
            replaceRunId: seed.runs[0].id,
            extraRepos: [{ path: "/Users/visual/shared/lib", base: "release" }],
          }),
        },
      ]);
  });

  test("a stopped review restarts with the edited context and omits a missing repository", async ({
    page,
  }) => {
    const stopped: PrReviewSession = {
      ...failed,
      state: "stopped",
      stoppedReason: "user",
      extraWorktrees: [
        ...session.extraWorktrees,
        {
          repoPath: "/archive/old",
          worktreePath: "/tmp/old-review",
          base: "main",
          baseRef: null,
        },
      ],
    };
    const { dialog, start, calls } = await openRerun(
      page,
      stopped,
      "Run again",
    );
    const lib = dialog.getByRole("checkbox", { name: "lib" });
    const api = dialog.getByRole("checkbox", {
      name: /^(?:\/Users\/visual\/work\/)?api$/,
    });
    await api.check();
    await expect(lib).toBeChecked();
    await dialog
      .getByRole("button", {
        name: "Edit base branch for /Users/visual/shared/lib",
      })
      .click();
    const base = dialog.getByRole("textbox", {
      name: "Edit base branch for /Users/visual/shared/lib",
    });
    await base.fill("next");
    await base.press("Enter");
    for (const folder of ["/Users/visual/shared", "/Users/visual/work"]) {
      await dialog.locator("#start-workspace").click();
      await page.getByRole("button", { name: folder, exact: true }).click();
      await expect(lib).toBeChecked();
      await expect(api).toBeChecked();
    }
    await api.uncheck();
    await expect(dialog.getByText("/archive/old")).toBeVisible();
    await expect(dialog.getByText("No longer in the workspace")).toBeVisible();
    await expect(
      dialog.getByText(
        "The review will start in a new chat, without this repository.",
      ),
    ).toBeVisible();
    expect(calls).toEqual([]);
    await start.click();
    await expect
      .poll(() => calls)
      .toEqual([
        {
          path: "/api/pr-reviews",
          body: expect.objectContaining({
            extraRepos: [{ path: "/Users/visual/shared/lib", base: "next" }],
          }),
        },
      ]);
  });

  test("Escape closes the dialog without a request", async ({ page }) => {
    const { dialog, calls } = await openRerun(page, failed, "Run again");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(calls).toEqual([]);
  });

  test("a usage limit selects another ready account", async ({ page }) => {
    const limited = reviewed(
      { ...last, status: "waiting", findings: [], limitedAccountId: "a1" },
      session,
    );
    const { dialog, start, calls } = await openRerun(
      page,
      limited,
      "Run again",
    );
    await expect(
      dialog.getByText(/The last run stopped at a usage limit/),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Account: Team", exact: true }),
    ).toBeVisible();
    await start.click();
    await expect
      .poll(() => calls)
      .toEqual([
        {
          path: `/api/pr-reviews/${limited.id}/run-again`,
          body: { ...last, accountId: "a2" },
        },
      ]);
  });
});

test("sending a returned review message keeps the draft hidden until reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install({ time: now });
  await stubPullRequests(page, FINISHED, ITEMS, DETAIL);
  let unsent: string | null = null;
  await page.route("**/api/pr-reviews/visual__app__12/stream", (route) =>
    route.fulfill({
      json: {
        alive: false,
        turn: "idle",
        queued: 0,
        requests: [],
        terminal: false,
        notice: null,
        unsent,
      },
    }),
  );
  const openChat = async () => {
    const toggle = page
      .getByRole("button", { name: /^Chat, / })
      .locator("visible=true");
    if ((await toggle.getAttribute("aria-expanded")) !== "true")
      await toggle.click();
  };
  await page.goto(DETAIL_URL);
  await openChat();
  const box = page.getByRole("textbox", { name: "Message Claude" });
  await box.fill("mine");
  unsent = "Check the retry";
  await page.reload();
  await openChat();
  await expect(box).toHaveValue("Check the retry");
  await page.route("**/api/pr-reviews/visual__app__12/input", (route) => {
    unsent = null;
    return route.fulfill({ json: { result: "confirmed" } });
  });
  await box.press("Enter");
  await expect(box).not.toHaveAttribute("data-send-pending", "true");
  await expect(box).toHaveValue("");
  await page.reload();
  await openChat();
  await expect(box).toHaveValue("mine");
});
