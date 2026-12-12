import { expect, type Page } from "@playwright/test";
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

export const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
export const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
export const at = (minutesAgo: number) =>
  new Date(now - minutesAgo * 60_000).toISOString();

export const AVATAR_URL = "https://avatars.githubusercontent.com/u/1?v=4";
export const AVATAR_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPI676GFTEMLQkAIGtzwS0lkuUAAAAASUVORK5CYII=",
  "base64",
);

export const prItem = (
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

export const ITEMS: Item[] = [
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

export const THIRTY: Item[] = Array.from({ length: 30 }, (_, i) =>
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

export const CONNECTION: SourceConnection = {
  configured: true,
  connected: true,
  account: "octo",
  via: "gh",
  enabled: true,
};

export const DETAIL: PrDetail = {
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

export const PLAYBOOKS: PlaybookPickerResponse = {
  valid: [
    { name: "Review a pull request", body: "", slug: "review-pull-request" },
    { name: "Self review before ship", body: "", slug: "self-review" },
  ],
  invalid: [],
  lastUsed: null,
};

export const finding = (
  id: string,
  severity: ReviewFinding["severity"],
  file: string,
  line: number,
  comment: string,
  reason: string,
): ReviewFinding => ({ id, file, line, severity, comment, reason });

export const FINDINGS: ReviewFinding[] = [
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

export const reviewRun = (over: Partial<ReviewRun>): ReviewRun => ({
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

export const reviewSession = (run: ReviewRun): PrReviewSession => ({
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

export const RUNNING = {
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

export const EDITED_F3 =
  "No test covers the 5 min cap. Add a case for attempt 20 that expects 300000 ms.";

export const FINISHED = reviewSession(
  reviewRun({
    startedAt: new Date(now - 600_000).toISOString(),
    finishedAt: new Date(now - 408_000).toISOString(),
    dismissed: ["f5"],
    kept: ["f2", "f3"],
    edits: { f3: EDITED_F3 },
  }),
);

export const CLONE_PATH = "/Users/visual/work/app";

export const ONE_CLONE: ReviewClones = {
  clones: [{ path: CLONE_PATH, boardKey: "LOCAL" }],
  selected: null,
};

export const NO_CLONE: ReviewClones = { clones: [], selected: null };

export const LONG_CLONE: ReviewClones = {
  clones: [
    {
      path: "/Users/visual/Documents/clients/very-long-client-name/projects/2026/backend-services-monorepo-with-a-long-name/app",
      boardKey: "LOCAL",
    },
  ],
  selected: null,
};

export const WORKSPACE_REPOS = [
  { path: CLONE_PATH, name: "app", base: "main" },
  { path: "/Users/visual/work/api", name: "api", base: "main" },
  { path: "/Users/visual/work/web", name: "web", base: "develop" },
];

export const FETCH_WARNING =
  "git fetch origin main failed, the review compares with the local main.";

export const RUNNING_WITH_BASE = reviewSession(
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

export const FINISHED_WITH_BASE: PrReviewSession = {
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

export const FORTY: ReviewFinding[] = Array.from({ length: 40 }, (_, i) =>
  finding(
    `g${i + 1}`,
    i < 4 ? "blocker" : i < 18 ? "should-fix" : "nit",
    FINDINGS[i % FINDINGS.length].file,
    10 + i * 7,
    FINDINGS[i % FINDINGS.length].comment,
    FINDINGS[i % FINDINGS.length].reason,
  ),
);

export const reviewed = (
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

export const REVIEW_TRANSCRIPT: TranscriptPage = {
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

export const PREVIEW: PostPreview = {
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

export const hunkCode = (f: ReviewFinding): FindingCode => ({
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

export const codesOf = (session: PrReviewSession): FindingCodes => ({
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
export const holdOpen = () => undefined;

export const stubPullRequests = async (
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

export const visible = (page: Page, role: "button" | "heading", name: string) =>
  expect(page.getByRole(role, { name }).locator("visible=true")).toBeVisible();

export const startButton = (page: Page) =>
  page.getByRole("button", { name: "Start review" }).locator("visible=true");

export const openStartDialog = async (page: Page) => {
  await startButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Start review" });
  await expect(dialog.getByRole("checkbox")).not.toHaveCount(0);
  await dialog.getByRole("heading").click({ trial: true });
  return dialog;
};

export const DETAIL_URL = `${seeded}/#/pull-requests/github%3Avisual%2Fapp%2312`;

export const LIST_URL = `${seeded}/#/pull-requests`;

export const finishedWith = (run: Partial<ReviewRun>) =>
  reviewed({
    dismissed: ["f5"],
    kept: ["f2", "f3"],
    edits: { f3: EDITED_F3 },
    ...run,
  });

export const postButton = (page: Page) =>
  page
    .getByRole("button", { name: /^(Post \d+ comments?|Approve)$/ })
    .locator("visible=true");

export const openPost = async (page: Page) => {
  await postButton(page).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  return dialog;
};
