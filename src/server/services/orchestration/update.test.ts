import { DatabaseSync } from "node:sqlite";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import {
  prReviewSessionId,
  type PrReviewSession,
} from "../../../shared/pr-review.js";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs, { writeFileSync } from "node:fs";
import path, { join } from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { urlHost } from "../../test-support/url-host.js";

const env = isolateEnv();
after(env.cleanup);
const { checkForUpdate, readCurrentVersion } = await import("./update.js");
const { UPDATE_CACHE_PATH } = await import("../../shared/config/index.js");
const hour = 60 * 60 * 1000;
const now = Date.parse("2026-12-18T12:00:00Z");
const current = readCurrentVersion();

function seedCache(
  age: number,
  checkedFrom: string | null = current,
  latestSeen = "90.0.0",
) {
  writeFileSync(
    UPDATE_CACHE_PATH,
    JSON.stringify({
      ...(checkedFrom === null ? {} : { checkedFrom }),
      latestSeen,
      latestSummary: "Saved release",
      lastCheckedAt: new Date(now - age).toISOString(),
    }),
  );
}

const staleEntries = [
  ["future timestamp", -1, current, "90.0.0"],
  ["24 hours old", 24 * hour, current, "90.0.0"],
  ["older than the running version", 0, current, "4.16.1"],
  ["different writer", 0, "4.16.1", "90.0.0"],
  ["legacy cache", 0, null, "90.0.0"],
] as const;

for (const [reason, age, writer, version] of staleEntries) {
  test(`web checks refresh stale entries (${reason})`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now });
    seedCache(age, writer, version);
    const fetches = t.mock.method(
      globalThis,
      "fetch",
      (url: string | URL | Request) =>
        Promise.resolve(
          Response.json(
            urlHost(url) === "registry.npmjs.org"
              ? { version: "91.0.0" }
              : { name: "New release" },
          ),
        ),
    );
    const refreshed = await checkForUpdate({ liveCheck: false });
    assert.equal(refreshed.latest, "91.0.0");
    assert.equal(refreshed.summary, "New release");
    const written = JSON.parse(fs.readFileSync(UPDATE_CACHE_PATH, "utf8")) as {
      checkedFrom: string;
    };
    assert.equal(written.checkedFrom, current);
    for (const elapsed of [0, 24 * hour - 1]) {
      t.mock.timers.setTime(now + elapsed);
      assert.deepEqual(await checkForUpdate({ liveCheck: false }), refreshed);
    }
    assert.equal(fetches.mock.callCount(), 2);
  });
}

for (const failure of ["offline", "timeout", "non-2xx"]) {
  test(`${failure} falls back only to a still usable cache`, async (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
    t.mock.method(globalThis, "fetch", (_url: string, opts: RequestInit) => {
      if (failure === "offline") return Promise.reject(new Error("offline"));
      if (failure === "non-2xx")
        return Promise.resolve(new Response(null, { status: 503 }));
      return new Promise<Response>((_resolve, reject) => {
        opts.signal?.addEventListener("abort", () =>
          reject(new Error("timeout")),
        );
      });
    });
    const check = (liveCheck: boolean) => {
      const result = checkForUpdate({ liveCheck });
      if (failure === "timeout") t.mock.timers.tick(4000);
      return result;
    };
    seedCache(hour);
    const saved = await check(true);
    assert.equal(saved.latest, "90.0.0");
    assert.equal(saved.summary, "Saved release");
    assert.equal(saved.updateAvailable, true);
    for (const [, age, writer, version] of staleEntries) {
      t.mock.timers.setTime(now);
      seedCache(age, writer, version);
      const missing = await check(false);
      assert.equal(missing.latest, null);
      assert.equal(missing.summary, null);
      assert.equal(missing.notesUrl, null);
      assert.equal(missing.updateAvailable, false);
    }
  });
}

test("a cache that expires during a live request cannot answer its timeout", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  seedCache(24 * hour - 1);
  t.mock.method(
    globalThis,
    "fetch",
    (_url: string, opts: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        opts.signal?.addEventListener("abort", () =>
          reject(new Error("timeout")),
        );
      }),
  );
  const result = checkForUpdate({ liveCheck: true });
  t.mock.timers.tick(4000);
  assert.equal((await result).latest, null);
});

test("release names share the registry cache and outcomes are read afresh", async (t) => {
  const calls = t.mock.method(
    globalThis,
    "fetch",
    (url: string | URL | Request) => {
      if (urlHost(url) === "registry.npmjs.org")
        return Promise.resolve(Response.json({ version: "8.1.0" }));
      return Promise.resolve(Response.json({ name: "New commands" }));
    },
  );
  const status = await checkForUpdate({ liveCheck: true });
  assert.equal(status.summary, "New commands");
  assert.equal(
    status.notesUrl,
    "https://github.com/theyashgupta/dispatch/releases/tag/v8.1.0",
  );
  const outcome = {
    ok: false,
    from: "8.0.0",
    to: "8.1.0",
    error: "install-failed",
    at: new Date().toISOString(),
  };
  writeFileSync(
    join(env.dispatchDir, "update-outcome.json"),
    JSON.stringify(outcome),
  );
  assert.deepEqual(await checkForUpdate({ liveCheck: false }), {
    ...status,
    lastAuto: outcome,
  });
  assert.equal(calls.mock.callCount(), 2);
});

test("release lookup failure preserves the version", async (t) => {
  t.mock.method(globalThis, "fetch", (url: string | URL | Request) => {
    if (urlHost(url) === "api.github.com")
      return Promise.reject(new Error("offline"));
    return Promise.resolve(Response.json({ version: "8.2.0" }));
  });
  const status = await checkForUpdate({ liveCheck: true });
  assert.equal(status.latest, "8.2.0");
  assert.equal(status.summary, null);
});

void test("stored conversations from previous releases", async (t) => {
  const { openBoardDb, BOARD_DB_PATH } =
    await import("../../store/board-db.js");
  const db = openBoardDb();
  const raw = new DatabaseSync(BOARD_DB_PATH);
  t.after(() => raw.close());
  const {
    readReviewSession,
    writeReviewSession,
    createReviewRun,
    writeReviewPost,
  } = await import("../../store/review.store.js");
  const { sessionTranscriptPath } = await import("./supervisor-transcript.js");
  const { projectsDirOf } = await import("../../modules/providers/index.js");
  const { chatTranscriptFile } = await import("../../modules/chats/index.js");

  const workspace = path.join(env.root, "workspace");
  fs.symlinkSync(env.dispatchDir, workspace, "junction");

  function transcript(folder: string, id: string) {
    const dir = projectsDirOf(
      path.join(env.home, ".claude"),
      fs.realpathSync.native(folder),
    );
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, id + ".jsonl");
    fs.writeFileSync(file, "{}\n");
    return file;
  }

  const at = "2026-11-02T08:00:00Z";
  for (const minor of [15, 16, 17, 18]) {
    const id = "LOCAL-" + minor;
    await t.test(
      `4.${minor} chat retains its transcript, account and original links`,
      async () => {
        const chat = {
          id: "ch-" + minor,
          title: "Plan the cache",
          folder: workspace,
          scratch: false,
          permissionMode: "ask",
          claudeAccountId: "default",
          claudeSessionId: "22222222-bbbb",
          state: "idle",
          turnLost: false,
          ...(minor > 15
            ? { pickedAccountId: "default", fromCardId: id, ticketIds: [id] }
            : {}),
          cost: 0.42,
          createdAt: at,
          updatedAt: at,
          lastMessageAt: at,
        };
        raw
          .prepare("INSERT INTO chats (id,data) VALUES (?,?)")
          .run(chat.id, JSON.stringify(chat));
        const file = transcript(chat.folder, chat.claudeSessionId);
        const saved = db.getChat(chat.id);
        assert.ok(saved);
        assert.equal(await chatTranscriptFile(saved), file);
        assert.deepEqual(saved, chat);
      },
    );
    if (minor === 15) continue;
    await t.test(
      `4.${minor} card still opens the same conversation`,
      async () => {
        const session = {
          id: "s-" + minor,
          createdAt: at,
          updatedAt: at,
          tmuxSession: "dispatch-" + minor,
          claudeAccountId: "default",
          hookToken: "example",
          claudeSessionId: "11111111-aaaa",
          workspacePath: workspace,
          branch: "abc-1",
          state: "idle",
          runtime: "tmux",
          launchModel: { model: "opus" },
          ...(minor === 18
            ? {
                pendingWork: {
                  description: "2 agents",
                  since: at,
                  wakes: 1,
                  agents: 2,
                },
              }
            : {}),
        };
        const card = {
          id,
          issueId: id,
          identifier: id,
          boardKey: DEFAULT_BOARD_KEY,
          title: "Cache",
          description: "",
          priority: 0,
          column: "todo",
          updatedAt: at,
          source: "local",
          activeSessionId: session.id,
          sessions: [session],
          ...(minor >= 17
            ? { notice: { key: "column-corrected", repeat: true } }
            : {}),
        };
        raw
          .prepare("INSERT INTO cards (id,data,board_key) VALUES (?,?,?)")
          .run(id, JSON.stringify(card), DEFAULT_BOARD_KEY);
        const saved = db.readAll().cards.find((c) => c.id === id);
        const active = saved?.sessions?.find(
          (s) => s.id === saved.activeSessionId,
        );
        assert.ok(saved && active);
        assert.equal(active.launchVersion, undefined);
        const file = transcript(session.workspacePath, session.claudeSessionId);
        assert.equal(await sessionTranscriptPath(saved, active), file);
        assert.deepEqual(active, session);
      },
    );
  }

  for (const number of [16, 17, 18, 19]) {
    const legacy = number === 19;
    await t.test(
      legacy
        ? "legacy tmux review"
        : `4.${number} stream review keeps its run and post`,
      async () => {
        const id = prReviewSessionId("acme", "web", number);
        const review: PrReviewSession = {
          id,
          owner: "acme",
          repo: "web",
          number,
          author: "sam",
          isMine: false,
          repoPath: env.root,
          worktreePath: env.root,
          ...(legacy
            ? { runtime: "tmux", tmuxSession: "review-1" }
            : { runtime: "stream" }),
          claudeSessionId: "33333333-cccc",
          state: "live",
          latestHeadSha: "abc123",
          claudeAccountId: "default",
          runs: [
            {
              id: "run-abcdef",
              headSha: "abc123",
              playbook: "colleague",
              model: "opus",
              effort: "high",
              capUsd: 5,
              status: "done",
              startedAt: at,
              costAtStartUsd: 0,
              costUsd: 1.2,
              findingsPath: path.join(env.root, "findings.json"),
              findings: [],
              dismissed: [],
              edits: {},
            },
          ],
          posts: [
            {
              id: "p-abcdef",
              runId: "run-abcdef",
              headSha: "abc123",
              postedAt: at,
              reviewUrl: "https://example.test/r/1",
              inlineFindingIds: [],
              bodyFindingIds: [],
              body: "Looks fine.",
            },
          ],
        };
        await writeReviewSession(review);
        await createReviewRun(id, review.runs[0]);
        await writeReviewPost(id, review.posts[0]);
        assert.deepEqual(await readReviewSession(id), review);
      },
    );
  }

  await t.test(
    "without a held question the terminal question still needs input",
    async () => {
      const { questionOpen } = await import("../../modules/questions/index.js");
      const { detectState, initialMemory } =
        await import("../../modules/providers/index.js");
      const questionHeld = questionOpen("s-18");
      assert.equal(questionHeld, false);
      const pane = fs.readFileSync(
        new URL(
          "../../test-support/fixtures/panes/needs-input-question.txt",
          import.meta.url,
        ),
        "utf8",
      );
      const result = detectState({
        now: 0,
        tmuxAlive: true,
        atShellPrompt: false,
        paused: null,
        questionHeld,
        pane,
        contextPercent: null,
        engineSessionId: "11111111-aaaa",
        completion: "running",
        engineOpen: true,
        slug: null,
        transcript: null,
        memory: initialMemory(),
      });
      assert.equal(result.state, "needs_input");
    },
  );
});

void test("the cache of the picture test seed stops the registry read", async (t) => {
  const specifier = "../../../../tests/visual/update-cache.mjs";
  const { seedUpdateCache } = (await import(specifier)) as {
    seedUpdateCache: (dir: string) => void;
  };
  seedUpdateCache(path.dirname(UPDATE_CACHE_PATH));
  const fetches = t.mock.method(globalThis, "fetch", () =>
    Promise.reject(new Error("offline")),
  );
  const status = await checkForUpdate({ liveCheck: false });
  assert.equal(status.latest, current);
  assert.equal(fetches.mock.callCount(), 0);
});
