import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { DEFAULT_TERMINAL_APPEARANCE } from "../../shared/terminal-appearance.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-route-test-"));
process.env.HOME = home;
process.env.DISPATCH_DIR = path.join(home, ".dispatch");
const { CONFIG_PATH } = await import("../shared/config/index.js");
assert.ok(CONFIG_PATH.startsWith(home), "CONFIG_PATH escaped the temp HOME");
fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
fs.writeFileSync(
  CONFIG_PATH,
  JSON.stringify({ sources: { linear: { apiKey: "k" } }, port: 4799 }),
);
const express = (await import("express")).default;
const { boardRouter } = await import("./board.route.js");
const { setOrchestrationConfig } = await import("../shared/config/index.js");
setOrchestrationConfig({ linearApiKey: "k" });

const app = express();
app.use("/api", express.json(), boardRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const port = (server.address() as { port: number }).port;
const url = `http://127.0.0.1:${port}/api/config/terminal`;
const sha = () =>
  createHash("sha256").update(fs.readFileSync(CONFIG_PATH)).digest("hex");

after(() => {
  server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("GET serves the defaults when nothing is persisted", async () => {
  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), DEFAULT_TERMINAL_APPEARANCE);
});

test("PUT with an invalid body is rejected and the file is untouched", async () => {
  const before = sha();
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...DEFAULT_TERMINAL_APPEARANCE, fontSize: 40 }),
  });
  assert.equal(res.status, 400);
  assert.match(((await res.json()) as { error: string }).error, /^fontSize/);
  assert.equal(sha(), before);
});

test("PUT with a valid body persists it and GET serves it live", async () => {
  const custom = { ...DEFAULT_TERMINAL_APPEARANCE, background: "#223344" };
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(custom),
  });
  assert.equal(res.status, 200);
  const written = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as {
    terminal: unknown;
    port: number;
  };
  assert.deepEqual(written.terminal, custom);
  assert.equal(written.port, 4799);
  assert.deepEqual(await (await fetch(url)).json(), custom);
});

const { rebuildSources } = await import("../adapters/source-gateway.js");
const { startPollers, stopPollers } = await import("../adapters/poller.js");
const { makeFakeSource } = await import("../test-support/fake-source.js");
const pollUrl = (id: string) =>
  `http://127.0.0.1:${port}/api/sources/${id}/poll`;

test("POST /sources/:id/poll answers 404 for an unknown source", async () => {
  rebuildSources({ linearApiKey: "k", sources: { linear: { apiKey: "k" } } });
  const res = await fetch(pollUrl("nope"), { method: "POST" });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "unknown source" });
});

test("POST /sources/:id/poll answers 409 for a disabled source", async () => {
  rebuildSources({
    linearApiKey: "k",
    sources: { linear: { apiKey: "k", enabled: false } },
  });
  const res = await fetch(pollUrl("linear"), { method: "POST" });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "source disabled" });
});

test("POST /sources/:id/poll answers 409 for an enabled source with no running loop", async () => {
  rebuildSources({ linearApiKey: "k", sources: { linear: { apiKey: "k" } } });
  stopPollers();
  const res = await fetch(pollUrl("linear"), { method: "POST" });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "source not polling" });
});

test("POST /sources/:id/poll answers 202 and polls a running enabled source", async () => {
  rebuildSources({ linearApiKey: "k", sources: { linear: { apiKey: "k" } } });
  let fetches = 0;
  startPollers([
    makeFakeSource({
      id: "linear",
      pollIntervalMs: 60_000,
      fetch: () => {
        fetches += 1;
        return Promise.resolve({ issues: [], truncated: false });
      },
    }),
  ]);
  const before = fetches;
  const res = await fetch(pollUrl("linear"), { method: "POST" });
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { polling: "linear" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(fetches, before + 1);
  stopPollers();
});

test("the board response includes the card conversation id", async (t) => {
  const { fakeBoardRepository } =
    await import("../test-support/fake-board-repository.js");
  const { setBoardRepository } = await import("../store/board-repository.js");
  const { store } = await import("../store/board.store.js");
  const { DEFAULT_BOARD_KEY: key } = await import("../../shared/board-key.js");
  const card = {
    id: "card-1",
    boardKey: key,
    issueId: "card-1",
    identifier: "card-1",
    title: "example",
    description: null,
    priority: 0,
    column: "parked" as const,
    updatedAt: "2026-01-01T00:00:00Z",
    claudeSessionId: "conv-1",
  };
  t.after(() => setBoardRepository(store));
  setBoardRepository(
    fakeBoardRepository({
      getBoard: () => ({ key }) as import("../../shared/types.js").Board,
      snapshot: () => ({ cards: [card], boardKey: key, syncedAt: null }),
    }),
  );
  const response = await fetch(new URL("/api/board", url));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    cards: [
      {
        id: "card-1",
        boardKey: "LOCAL",
        issueId: "card-1",
        identifier: "card-1",
        title: "example",
        description: null,
        priority: 0,
        column: "parked",
        updatedAt: "2026-01-01T00:00:00Z",
        claudeSessionId: "conv-1",
      },
    ],
    boardKey: "LOCAL",
    syncedAt: null,
  });
});
