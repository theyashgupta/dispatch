import { expect, test, type Page } from "@playwright/test";
import type { PrDetail } from "../../src/shared/types.js";
import type {
  PostPreview,
  PostReviewRequest,
  PrReviewSession,
  ReviewPost,
} from "../../src/shared/pr-review.js";
import {
  now,
  at,
  ITEMS,
  DETAIL,
  FINISHED,
  FORTY,
  PREVIEW,
  reviewed,
  finishedWith,
  stubPullRequests,
  visible,
  DETAIL_URL,
  openPost,
  postButton,
} from "./pull-requests-fixture.js";

const REVIEW_URL =
  "https://github.com/visual/app/pull/12#pullrequestreview-777";

/**
 * Open the detail of visual/app#12 with a session that the post route updates.
 *
 * @remarks The post route records each request body, so a test counts the posts that reach the server.
 * It answers after 300 ms, so a second click lands while the first post is in flight.
 */
async function openDetail(
  page: Page,
  session: PrReviewSession,
  options: {
    detail?: PrDetail;
    preview?: PostPreview;
    fails?: (attempt: number) => boolean;
  } = {},
): Promise<PostReviewRequest[]> {
  await page.clock.install({ time: now });
  await stubPullRequests(page, session, ITEMS, options.detail);
  let current = session;
  const posts: PostReviewRequest[] = [];
  await page.route(
    (url) => url.pathname === "/api/pr-reviews",
    (route) => route.fulfill({ json: [current] }),
  );
  await page.route("**/api/pr-reviews/visual__app__12", (route) =>
    route.fulfill({ json: current }),
  );
  const { preview } = options;
  if (preview) {
    await page.route(
      "**/api/pr-reviews/visual__app__12/post-preview",
      (route) => route.fulfill({ json: preview }),
    );
  }
  await page.route("**/api/pr-reviews/visual__app__12/post", async (route) => {
    const body = route.request().postDataJSON() as PostReviewRequest;
    posts.push(body);
    await new Promise((done) => setTimeout(done, 300));
    if (options.fails?.(posts.length)) return route.abort();
    const post: ReviewPost = {
      id: `post-${posts.length}`,
      runId: body.runId,
      headSha: DETAIL.headSha,
      postedAt: at(0),
      reviewUrl: REVIEW_URL,
      inlineFindingIds: body.findingIds,
      bodyFindingIds: [],
      body: "",
      ...(body.event ? { event: body.event } : {}),
    };
    current = { ...current, posts: [...current.posts, post] };
    return route.fulfill({ json: post });
  });
  await page.goto(DETAIL_URL);
  return posts;
}

async function firstFinding(page: Page) {
  await expect(
    page.getByLabel("Finding 1 of 5").locator("visible=true"),
  ).toBeVisible();
}

test.describe("post a review, 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Post opens one dialog that names the count and the pull request", async ({
    page,
  }) => {
    await openDetail(page, FINISHED);
    await firstFinding(page);
    await expect(postButton(page)).toHaveText(/^Post 2 comments/);
    const dialog = await openPost(page);
    await expect(page.getByRole("alertdialog")).toHaveCount(1);
    await expect(dialog).toHaveAccessibleName(
      "Post 2 comments to visual/app#12?",
    );
    await expect(dialog.getByText("2 on lines", { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Post 2 comments" }),
    ).toBeEnabled();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
    await expect(page.getByText("Your review of #12")).toHaveCount(0);
  });

  test("a double click on confirm sends one post, then the banner links to the review", async ({
    page,
  }) => {
    const posts = await openDetail(page, FINISHED);
    await firstFinding(page);
    const dialog = await openPost(page);
    await dialog.getByRole("button", { name: "Post 2 comments" }).dblclick();
    await expect(dialog).toBeHidden();
    expect(posts).toHaveLength(1);
    expect(posts[0].findingIds).toEqual(["f2", "f3"]);
    expect(posts[0].event).toBe("COMMENT");
    await expect(
      page.getByText("Posted 2 comments to GitHub", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Findings you keep now go in a new review."),
    ).toBeVisible();
    const link = page.getByRole("link", { name: "View on GitHub" });
    await expect(link).toHaveAttribute("href", REVIEW_URL);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(postButton(page)).toHaveCount(0);
    expect(posts).toHaveLength(1);
  });

  test("a failed post shows the error in the dialog and a second press retries", async ({
    page,
  }) => {
    const posts = await openDetail(page, FINISHED, {
      fails: (attempt) => attempt === 1,
    });
    await firstFinding(page);
    const dialog = await openPost(page);
    const confirm = dialog.getByRole("button", { name: "Post 2 comments" });
    await confirm.click();
    await expect(
      dialog.getByText(
        "Couldn't reach GitHub. Check your connection and try again.",
      ),
    ).toBeVisible();
    await expect(confirm).toBeEnabled();
    await expect(dialog.getByRole("button", { name: "Try again" })).toHaveCount(
      0,
    );
    await confirm.click();
    await expect(dialog).toBeHidden();
    expect(posts).toHaveLength(2);
    await expect(
      page.getByText("Posted 2 comments to GitHub", { exact: true }),
    ).toBeVisible();
  });

  test("with nothing kept on an approvable pull request, the button reads Approve", async ({
    page,
  }) => {
    const posts = await openDetail(page, {
      ...finishedWith({ kept: [], edits: {} }),
      isMine: false,
    });
    await firstFinding(page);
    await expect(postButton(page)).toHaveText(/^Approve/);
    const dialog = await openPost(page);
    await expect(dialog).toHaveAccessibleName("Approve visual/app#12?");
    await expect(dialog.getByRole("radio", { name: "Approve" })).toBeChecked();
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ findingIds: [], event: "APPROVE" });
  });

  test("Escape closes the dialog and stays on the findings", async ({
    page,
  }) => {
    await openDetail(page, FINISHED);
    await firstFinding(page);
    const dialog = await openPost(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await firstFinding(page);
    await expect(postButton(page)).toBeVisible();
    expect(page.url()).toBe(DETAIL_URL);
  });

  test("while a comment is in edit, the post button does not show", async ({
    page,
  }) => {
    await openDetail(page, FINISHED);
    await firstFinding(page);
    await expect(postButton(page)).toBeVisible();
    await page.keyboard.press("e");
    await visible(page, "button", "Save and keep");
    await expect(postButton(page)).toHaveCount(0);
  });

  test("on a merged pull request no post button shows", async ({ page }) => {
    await openDetail(
      page,
      { ...FINISHED, state: "stopped", stoppedReason: "merged" },
      { detail: { ...DETAIL, state: "merged" } },
    );
    await expect(
      page.getByText("Merged on GitHub", { exact: true }),
    ).toBeVisible();
    await firstFinding(page);
    await expect(postButton(page)).toHaveCount(0);
  });
});

test.describe("post a review, 320", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test("40 kept findings scroll inside the dialog and its buttons stay on screen", async ({
    page,
  }) => {
    const preview: PostPreview = {
      ...PREVIEW,
      inline: FORTY.map((f) => ({
        findingId: f.id,
        file: f.file,
        line: f.line,
        comment: f.comment,
        inDiff: true,
      })),
    };
    await openDetail(
      page,
      reviewed({ findings: FORTY, kept: FORTY.map((f) => f.id) }),
      { preview, fails: () => true },
    );
    await expect(postButton(page)).toHaveText(/^Post 40 comments/);
    const dialog = await openPost(page);
    await expect(dialog).toHaveAccessibleName(
      "Post 40 comments to visual/app#12?",
    );
    const list = dialog.getByRole("list", { name: "Comments to post" });
    await expect(list.getByRole("listitem")).toHaveCount(40);
    const sizes = await list.evaluate((el) => ({
      scroll: el.scrollHeight,
      client: el.clientHeight,
    }));
    expect(sizes.scroll).toBeGreaterThan(sizes.client);
    const buttonsOnScreen = async () => {
      for (const name of ["Post 40 comments", "Cancel"]) {
        const button = dialog.getByRole("button", { name });
        await expect(button).toBeInViewport({ ratio: 1 });
        const box = await button.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(320);
        expect(box!.y + box!.height).toBeLessThanOrEqual(568);
      }
    };
    await buttonsOnScreen();
    await dialog.getByRole("button", { name: "Post 40 comments" }).click();
    await expect(
      dialog.getByText(
        "Couldn't reach GitHub. Check your connection and try again.",
      ),
    ).toBeVisible();
    await buttonsOnScreen();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  });
});
