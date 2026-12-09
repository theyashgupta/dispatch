import { expect, test, type Page } from "@playwright/test";
import type {
  BoardSnapshot,
  Item,
  PlaybookPickerResponse,
  PrDetail,
  SourceConnection,
} from "../../src/shared/types.js";
import type {
  PostPreview,
  PrReviewSession,
  ReviewFinding,
  ReviewRun,
} from "../../src/shared/pr-review.js";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const at = (minutesAgo: number) =>
  new Date(now - minutesAgo * 60_000).toISOString();

const AVATAR_URL = "https://avatars.githubusercontent.com/u/1?v=4";
const AVATAR_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPI676GFTEMLQkAIGtzwS0lkuUAAAAASUVORK5CYII=",
  "base64",
);

const prItem = (
  repo: string,
  number: number,
  title: string,
  minutesAgo: number,
  meta: Record<string, string>,
  state: Item["state"],
): Item => ({
  id: `github:${repo}#${number}`,
  source: "github",
  type: "pr_open",
  title,
  snippet: "",
  url: `https://github.com/${repo}/pull/${number}`,
  createdAt: at(minutesAgo),
  priority: 25,
  state,
  meta: {
    repo,
    number: String(number),
    category: "open",
    createdAt: at(minutesAgo),
    ...meta,
  },
});

const ITEMS: Item[] = [
  prItem(
    "visual/app",
    12,
    "Fix token refresh race",
    30,
    {
      author: "octo",
      authorAvatar: AVATAR_URL,
      checks: "fail",
      reviewDecision: "CHANGES_REQUESTED",
      mergeable: "CONFLICTING",
      draft: "false",
      reviewRequestedFromMe: "true",
    },
    "unread",
  ),
  prItem(
    "visual/app",
    14,
    "Add pagination to the audit log",
    180,
    {
      author: "mona",
      authorAvatar: AVATAR_URL,
      checks: "pass",
      reviewDecision: "APPROVED",
      mergeable: "MERGEABLE",
      draft: "false",
      reviewRequestedFromMe: "false",
    },
    "read",
  ),
  prItem(
    "visual/app",
    15,
    "Draft: rework the settings page",
    1440,
    {
      author: "hubot",
      authorAvatar: "",
      checks: "pending",
      reviewDecision: "",
      mergeable: "UNKNOWN",
      draft: "true",
      reviewRequestedFromMe: "false",
    },
    "read",
  ),
  prItem(
    "visual/web",
    3,
    "Update the landing copy",
    2880,
    {
      author: "ghost",
      authorAvatar: "",
      checks: "",
      reviewDecision: "",
      mergeable: "",
      draft: "false",
      reviewRequestedFromMe: "false",
    },
    "read",
  ),
];

const CONNECTION: SourceConnection = {
  configured: true,
  connected: true,
  account: "octo",
  via: "gh",
  enabled: true,
};

const DETAIL: PrDetail = {
  title: "Fix token refresh race",
  url: "https://github.com/visual/app/pull/12",
  author: "octo",
  state: "open",
  draft: false,
  body: "Two refreshes could run at once and overwrite each other.\n\n- Serialise the refresh behind one promise\n- Add a regression test",
  base: "main",
  head: "fix/token-race",
  headSha: "0123456789abcdef0123456789abcdef01234567",
  additions: 142,
  deletions: 87,
  changedFiles: 2,
  files: [
    {
      filename: "src/auth/refresh.ts",
      status: "modified",
      additions: 98,
      deletions: 61,
      patch:
        "@@ -1,4 +1,5 @@\n export async function refresh() {\n-  return fetchToken();\n+  inflight ??= fetchToken();\n+  return inflight;\n }",
      patchTruncated: false,
    },
    {
      filename: "src/auth/refresh.test.ts",
      status: "added",
      additions: 44,
      deletions: 26,
      patch: "@@ -0,0 +1,2 @@\n+test('one refresh at a time', () => {});\n+",
      patchTruncated: false,
    },
  ],
  filesTruncated: false,
  checksTruncated: false,
  checks: [
    { name: "build", state: "fail" },
    { name: "lint", state: "pass" },
  ],
  reviewCommentCount: 2,
};

const PLAYBOOKS: PlaybookPickerResponse = {
  valid: [
    { name: "Review a pull request", body: "", slug: "review-pull-request" },
    { name: "Self review before ship", body: "", slug: "self-review" },
  ],
  invalid: [],
  lastUsed: null,
};

const finding = (
  id: string,
  severity: ReviewFinding["severity"],
  file: string,
  line: number,
  comment: string,
  reason: string,
): ReviewFinding => ({ id, file, line, severity, comment, reason });

const FINDINGS: ReviewFinding[] = [
  finding(
    "f1",
    "blocker",
    "src/auth/refresh.ts",
    41,
    "The delay can overflow to Infinity after attempt 1024, so the job retries in a tight loop. Apply the 5 min cap after the multiply.",
    "the cap on line 38 runs before the multiply on line 41.",
  ),
  finding(
    "f2",
    "should-fix",
    "src/auth/refresh.ts",
    118,
    "The retry counter is written after the request. A crash between the two loses the count. Write the counter first.",
    "job.store.ts saves only at the end of runJob.",
  ),
  finding(
    "f3",
    "should-fix",
    "src/auth/refresh.test.ts",
    12,
    "No test covers the cap. Add a case for attempt 20 that expects 300000 ms.",
    "the highest attempt in the test file is 4.",
  ),
  finding(
    "f4",
    "nit",
    "src/auth/refresh.ts",
    9,
    "BASE_MS and MAX_MS can be one options object, the worker already passes both.",
    "two call sites pass the same pair.",
  ),
  finding(
    "f5",
    "nit",
    "src/auth/refresh.ts",
    3,
    "The import order differs from the rest of the folder.",
    "the other files sort imports by path.",
  ),
];

const reviewRun = (over: Partial<ReviewRun>): ReviewRun => ({
  id: "run-1",
  headSha: DETAIL.headSha,
  playbook: "Review a pull request",
  model: "claude-opus-5-5",
  effort: "high",
  capUsd: 3,
  status: "done",
  startedAt: at(5),
  costAtStartUsd: 0,
  costUsd: 0.84,
  findingsPath: "/tmp/findings.json",
  findings: FINDINGS,
  dismissed: [],
  edits: {},
  ...over,
});

const reviewSession = (run: ReviewRun): PrReviewSession => ({
  id: "visual__app__12",
  owner: "visual",
  repo: "app",
  number: 12,
  author: "octo",
  isMine: true,
  repoPath: "/tmp/app",
  worktreePath: "/tmp/app-review",
  tmuxSession: "dsp-pr-visual-app-12",
  state: "live",
  latestHeadSha: DETAIL.headSha,
  runs: [run],
  posts: [],
});

const RUNNING = reviewSession(
  reviewRun({
    status: "running",
    startedAt: new Date(now - 102_000).toISOString(),
    costUsd: 0.31,
    findings: FINDINGS.slice(0, 2),
  }),
);

const FINISHED = reviewSession(
  reviewRun({
    startedAt: new Date(now - 600_000).toISOString(),
    finishedAt: new Date(now - 408_000).toISOString(),
    dismissed: ["f5"],
  }),
);

const FORTY: ReviewFinding[] = Array.from({ length: 40 }, (_, i) =>
  finding(
    `g${i + 1}`,
    i < 4 ? "blocker" : i < 18 ? "should-fix" : "nit",
    FINDINGS[i % FINDINGS.length].file,
    10 + i * 7,
    FINDINGS[i % FINDINGS.length].comment,
    FINDINGS[i % FINDINGS.length].reason,
  ),
);

const reviewed = (
  run: Partial<ReviewRun>,
  over: Partial<PrReviewSession> = {},
): PrReviewSession => ({
  ...reviewSession(
    reviewRun({
      startedAt: new Date(now - 600_000).toISOString(),
      finishedAt: new Date(now - 408_000).toISOString(),
      ...run,
    }),
  ),
  ...over,
});

const PREVIEW: PostPreview = {
  headSha: DETAIL.headSha,
  headMatches: true,
  prOpen: true,
  inline: FINDINGS.slice(0, 3).map((f) => ({
    findingId: f.id,
    file: f.file,
    line: f.line,
    comment: f.comment,
    inDiff: true,
  })),
  body: [],
};

/**
 * Leave a routed request pending for the life of the page.
 *
 * @remarks An aborted event stream flips the sidebar to "Disconnected, reconnecting" after a timer, so a slow screen and a fast one would differ there.
 */
const holdOpen = () => undefined;

const stubPullRequests = async (
  page: Page,
  session: PrReviewSession | null,
) => {
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route((url) => url.pathname === "/api/stream", holdOpen);
  await page.route(
    (url) => url.pathname === "/api/board",
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const snapshot = (await response.json()) as BoardSnapshot;
      await route.fulfill({
        response,
        json: {
          ...snapshot,
          enabledSources: ["github"],
          syncWarning: null,
          items: ITEMS,
        },
      });
    },
  );
  await page.route("https://avatars.githubusercontent.com/**", (route) =>
    route.fulfill({ contentType: "image/png", body: AVATAR_PNG }),
  );
  await page.route("**/api/sources/github/connection", (route) =>
    route.fulfill({ json: CONNECTION }),
  );
  await page.route("**/api/github/repos", (route) =>
    route.fulfill({ json: { repos: ["visual/app", "visual/web"] } }),
  );
  await page.route("**/api/github/pr/visual/app/12", (route) =>
    route.fulfill({ json: DETAIL }),
  );
  await page.route(
    (url) => url.pathname === "/api/playbooks/picker",
    (route) => route.fulfill({ json: PLAYBOOKS }),
  );
  await page.route(
    (url) => url.pathname === "/api/pr-reviews",
    (route) => route.fulfill({ json: session ? [session] : [] }),
  );
  await page.route("**/api/pr-reviews/visual__app__12", (route) =>
    session
      ? route.fulfill({ json: session })
      : route.fulfill({ status: 404, json: { error: "not-found" } }),
  );
  await page.route("**/api/pr-reviews/visual__app__12/terminal", (route) =>
    route.fulfill({
      json: { path: "/sessions/dsp-pr-visual-app-12/terminal" },
    }),
  );
  await page.route("**/api/pr-reviews/visual__app__12/post-preview", (route) =>
    route.fulfill({ json: PREVIEW }),
  );
  await page.route("**/sessions/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
};

const visible = (page: Page, role: "button" | "heading", name: string) =>
  expect(page.getByRole(role, { name }).locator("visible=true")).toBeVisible();

const DETAIL_URL = `${seeded}/#/pull-requests/github%3Avisual%2Fapp%2312`;

const screens: {
  name: string;
  url: string;
  session?: PrReviewSession;
  ready: (page: Page) => Promise<void>;
}[] = [
  {
    name: "pull-requests-list",
    url: `${seeded}/#/pull-requests`,
    ready: async (page) => {
      await expect(page.locator('[id^="pr-row-"]')).toHaveCount(4);
      if ((page.viewportSize()?.width ?? 0) >= 1024)
        await expect(page.getByText("Grouped by your next step")).toBeVisible();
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
    },
  },
  {
    name: "pull-requests-review-running",
    url: DETAIL_URL,
    session: RUNNING,
    ready: async (page) => {
      await expect(page.getByText("Findings · 2 so far")).toBeVisible();
      await visible(page, "button", "Terminal, Working");
    },
  },
  {
    name: "pull-requests-review-findings",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await expect(page.getByText("show all 5")).toBeVisible();
      await visible(page, "button", "Review and post 3");
    },
  },
  {
    name: "pull-requests-review-findings-40",
    url: DETAIL_URL,
    session: reviewed({ findings: FORTY }),
    ready: async (page) => {
      await visible(page, "button", "Review and post 18");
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
    name: "pull-requests-review-terminal-open",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await page
        .getByRole("button", { name: /^Terminal, / })
        .locator("visible=true")
        .click();
      await visible(page, "button", "Stop session");
      await visible(page, "button", "Close the terminal");
    },
  },
  {
    name: "pull-requests-review-confirm",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await page
        .getByRole("button", { name: "Review and post 3" })
        .locator("visible=true")
        .click();
      await visible(page, "heading", "Post one review on #12");
      await visible(page, "button", "Confirm and post");
    },
  },
];

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const screen of screens) {
        test(screen.name, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript((value) => {
            localStorage.setItem("dsp.theme", value);
          }, theme);
          await stubPullRequests(page, screen.session ?? null);
          const accounts = page.waitForResponse("**/api/accounts");
          await page.goto(screen.url);
          await accounts;
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          await screen.ready(page);
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `${screen.name}-${theme}-${width}.png`,
            {
              mask: [
                page.locator("iframe"),
                page.getByRole("button", { name: /^Claude account/ }),
                page.locator('[role="status"][aria-live="polite"]'),
              ],
            },
          );
        });
      }
    });
  }
}
