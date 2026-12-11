import { expect, test, type Page } from "@playwright/test";
import type {
  BoardSnapshot,
  Item,
  PlaybookPickerResponse,
  PrDetail,
  SourceConnection,
} from "../../src/shared/types.js";
import type {
  FindingCode,
  FindingCodes,
  PostPreview,
  PrReviewSession,
  ReviewClones,
  ReviewFinding,
  ReviewRun,
} from "../../src/shared/pr-review.js";
import type { TranscriptPage } from "../../src/shared/transcript-events.js";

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
      additions: "142",
      deletions: "87",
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
      additions: "310",
      deletions: "12",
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

const THIRTY: Item[] = Array.from({ length: 30 }, (_, i) =>
  prItem(
    i % 3 === 0 ? "visual/web" : "visual/app",
    100 + i,
    `Visual pull request ${i + 1}`,
    60 + i * 90,
    {
      author: ["octo", "mona", "hubot"][i % 3],
      authorAvatar: i % 2 === 0 ? AVATAR_URL : "",
      checks: ["pass", "fail", "pending", ""][i % 4],
      reviewDecision: "",
      mergeable: "MERGEABLE",
      draft: i % 7 === 0 ? "true" : "false",
      reviewRequestedFromMe: i % 4 === 0 ? "true" : "false",
      additions: String(10 + i * 13),
      deletions: String(i * 5),
    },
    i < 5 ? "unread" : "read",
  ),
);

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
  runtime: "stream",
  state: "live",
  latestHeadSha: DETAIL.headSha,
  runs: [run],
  posts: [],
});

const RUNNING = {
  ...reviewSession(
    reviewRun({
      status: "running",
      startedAt: new Date(now - 102_000).toISOString(),
      costUsd: 0.31,
      findings: FINDINGS.slice(0, 2),
    }),
  ),
  turnCostUsd: 0.12,
};

const EDITED_F3 =
  "No test covers the 5 min cap. Add a case for attempt 20 that expects 300000 ms.";

const FINISHED = reviewSession(
  reviewRun({
    startedAt: new Date(now - 600_000).toISOString(),
    finishedAt: new Date(now - 408_000).toISOString(),
    dismissed: ["f5"],
    kept: ["f2", "f3"],
    edits: { f3: EDITED_F3 },
  }),
);

const CLONE_PATH = "/Users/visual/work/app";

const ONE_CLONE: ReviewClones = {
  clones: [{ path: CLONE_PATH, boardKey: "LOCAL" }],
  selected: null,
};

const NO_CLONE: ReviewClones = { clones: [], selected: null };

const LONG_CLONE: ReviewClones = {
  clones: [
    {
      path: "/Users/visual/Documents/clients/very-long-client-name/projects/2026/backend-services-monorepo-with-a-long-name/app",
      boardKey: "LOCAL",
    },
  ],
  selected: null,
};

const WORKSPACE_REPOS = [
  { path: CLONE_PATH, name: "app", base: "main" },
  { path: "/Users/visual/work/api", name: "api", base: "main" },
  { path: "/Users/visual/work/web", name: "web", base: "develop" },
];

const FETCH_WARNING =
  "git fetch origin main failed, the review compares with the local main.";

const RUNNING_WITH_BASE = reviewSession(
  reviewRun({
    status: "running",
    startedAt: new Date(now - 102_000).toISOString(),
    costUsd: 0.31,
    findings: FINDINGS.slice(0, 2),
    baseRef: "main",
    mergeBase: "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432",
    warnings: [FETCH_WARNING],
  }),
);

const FINISHED_WITH_BASE: PrReviewSession = {
  ...reviewSession(
    reviewRun({
      startedAt: new Date(now - 600_000).toISOString(),
      finishedAt: new Date(now - 408_000).toISOString(),
      dismissed: ["f5"],
      baseRef: "origin/main",
      mergeBase: "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432",
      warnings: [],
    }),
  ),
  repoPath: CLONE_PATH,
  extraWorktrees: [
    {
      repoPath: "/Users/visual/work/api",
      worktreePath: "/Users/visual/work/pr-visual-app-12-context/api",
      base: "main",
      baseRef: "origin/main",
    },
  ],
};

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

const REVIEW_TRANSCRIPT: TranscriptPage = {
  found: true,
  sessionId: "33333333-3333-4333-8333-333333333333",
  generation: "g1",
  rev: 2,
  hasOlder: false,
  format: { unknownCount: 0, versions: [], testedVersion: "2.1.341" },
  events: [
    {
      id: "e1",
      seq: 1,
      type: "user",
      text: "Review pull request visual/app#12 with the playbook Review a pull request.",
    },
    {
      id: "e2",
      seq: 2,
      type: "assistant",
      text: "The retry delay in src/auth/refresh.ts can overflow. I am checking the cap now.",
    },
  ],
};

const PREVIEW: PostPreview = {
  headSha: DETAIL.headSha,
  headMatches: true,
  prOpen: true,
  inline: FINDINGS.slice(1, 3).map((f) => ({
    findingId: f.id,
    file: f.file,
    line: f.line,
    comment: f.id === "f3" ? EDITED_F3 : f.comment,
    inDiff: true,
  })),
  body: [],
};

const hunkCode = (f: ReviewFinding): FindingCode => ({
  kind: "hunk",
  path: f.file,
  line: f.line,
  hunk: {
    oldStart: f.line - 2,
    newStart: f.line - 2,
    lines: [
      " export async function refresh() {",
      "-  return fetchToken();",
      "+  inflight ??= fetchToken();",
      "+  return inflight;",
      " }",
    ],
  },
  truncated: false,
});

const codesOf = (session: PrReviewSession): FindingCodes => ({
  headSha: DETAIL.headSha,
  headMatches: session.latestHeadSha === DETAIL.headSha,
  codes: Object.fromEntries(
    (session.runs.at(-1)?.findings ?? []).map((f) => [
      f.id,
      f.id === "f4" ? { kind: "outside-diff" } : hunkCode(f),
    ]),
  ),
});

/**
 * Leave a routed request pending for the life of the page.
 *
 * @remarks An aborted event stream flips the sidebar to "Disconnected, reconnecting" after a timer, so a slow screen and a fast one would differ there.
 */
const holdOpen = () => undefined;

const stubPullRequests = async (
  page: Page,
  session: PrReviewSession | null,
  items: Item[],
  detail: PrDetail = DETAIL,
  clones: ReviewClones = ONE_CLONE,
) => {
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route((url) => url.pathname === "/api/stream", holdOpen);
  await page.route(
    (url) => url.pathname === "/api/pr-review-clones",
    (route) => route.fulfill({ json: clones }),
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/workspace-folders"),
    (route) =>
      route.request().method() !== "GET"
        ? route.abort()
        : route.fulfill({
            json: new URL(route.request().url()).pathname.endsWith("/discover")
              ? { repos: WORKSPACE_REPOS }
              : { folders: ["/Users/visual/work"], lastUsed: null },
          }),
  );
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
          items,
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
    route.fulfill({ json: detail }),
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
  const chat = "**/api/pr-reviews/visual__app__12";
  await page.route(`${chat}/stream`, (route) =>
    route.fulfill({
      json: {
        alive: true,
        turn: session?.runs.at(-1)?.status === "running" ? "running" : "idle",
        queued: 0,
        requests: [],
        terminal: false,
        notice: null,
      },
    }),
  );
  await page.route(`${chat}/model`, (route) =>
    route.fulfill({
      json: {
        model: "claude-opus-5-5",
        effort: "high",
        options: [
          { value: "claude-opus-5-5", label: "Opus 5.5", efforts: ["high"] },
        ],
        source: "settings",
        busy: false,
      },
    }),
  );
  await page.route(`${chat}/transcript`, (route) =>
    route.fulfill({ json: REVIEW_TRANSCRIPT }),
  );
  await page.route(`${chat}/transcript/stream**`, holdOpen);
  await page.route(`${chat}/input`, (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: "cap-reached",
        message:
          "This run reached its $3.00 spend cap. Raise the cap or run the review again.",
      },
    }),
  );
  await page.route(
    "**/api/pr-reviews/visual__app__12/post-preview",
    (route) => {
      const { findingIds } = route.request().postDataJSON() as {
        findingIds: string[];
      };
      return route.fulfill({
        json:
          findingIds.length === 0
            ? { ...PREVIEW, inline: [], body: [] }
            : PREVIEW,
      });
    },
  );
  await page.route(
    "**/api/pr-reviews/visual__app__12/runs/run-1/codes**",
    (route) =>
      session
        ? route.fulfill({ json: codesOf(session) })
        : route.fulfill({ status: 404, json: { error: "not-found" } }),
  );
  await page.route("**/api/github/pr/visual/app/12/merge", (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: "merge-refused",
        message: 'Required status check "build" is failing.',
      },
    }),
  );
  await page.route("**/sessions/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
};

const visible = (page: Page, role: "button" | "heading", name: string) =>
  expect(page.getByRole(role, { name }).locator("visible=true")).toBeVisible();

const startButton = (page: Page) =>
  page.getByRole("button", { name: "Start review" }).locator("visible=true");

const openStartDialog = async (page: Page) => {
  await startButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Start review" });
  await expect(dialog.getByRole("checkbox")).not.toHaveCount(0);
  await dialog.getByRole("heading").click({ trial: true });
  return dialog;
};

const DETAIL_URL = `${seeded}/#/pull-requests/github%3Avisual%2Fapp%2312`;

const LIST_URL = `${seeded}/#/pull-requests`;

const finishedWith = (run: Partial<ReviewRun>) =>
  reviewed({
    dismissed: ["f5"],
    kept: ["f2", "f3"],
    edits: { f3: EDITED_F3 },
    ...run,
  });

const openPost = async (page: Page) => {
  await page
    .getByRole("button", { name: "Post 2" })
    .locator("visible=true")
    .click();
  await visible(page, "heading", "Your review of #12");
};

const screens: {
  name: string;
  url: string;
  session?: PrReviewSession;
  items?: Item[];
  detail?: PrDetail;
  clones?: ReviewClones;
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
      await visible(page, "button", "Post 2");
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
      await visible(page, "button", "Post 2");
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
      await visible(page, "button", "Run again");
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
      await openPost(page);
      await visible(page, "button", "Confirm and post 2");
    },
  },
  {
    name: "pull-requests-review-post-failed",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await openPost(page);
      await page
        .getByRole("button", { name: "Confirm and post 2" })
        .locator("visible=true")
        .click();
      await visible(page, "button", "Try again");
    },
  },
  {
    name: "pull-requests-review-approve",
    url: DETAIL_URL,
    session: { ...FINISHED, isMine: false },
    ready: async (page) => {
      await openPost(page);
      await page.getByRole("radio", { name: "Approve" }).click();
      await visible(page, "button", "Approve and post 2");
      await expect(page.getByText("approved these changes")).toBeVisible();
    },
  },
  {
    name: "pull-requests-review-approve-no-findings",
    url: DETAIL_URL,
    session: reviewed({ findings: [] }, { isMine: false }),
    ready: async (page) => {
      await page
        .getByRole("button", { name: "Post review" })
        .locator("visible=true")
        .click();
      await visible(page, "heading", "Your review of #12");
      await page.getByRole("radio", { name: "Approve" }).click();
      await visible(page, "button", "Approve");
    },
  },
  {
    name: "pull-requests-review-approve-off",
    url: DETAIL_URL,
    session: FINISHED,
    ready: async (page) => {
      await openPost(page);
      await expect(page.getByRole("radio", { name: "Approve" })).toBeDisabled();
      await expect(
        page.getByText(
          "Approve is off: You cannot approve your own pull request.",
        ),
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
    name: "pull-requests-review-approve-reason",
    url: DETAIL_URL,
    session: finishedWith({ kept: [], edits: {} }),
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await expect(
        page
          .getByText(
            "Approve is off: You cannot approve your own pull request.",
          )
          .locator("visible=true"),
      ).toBeVisible();
      await visible(page, "button", "Post 0");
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
