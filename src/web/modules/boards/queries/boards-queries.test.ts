import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
} from "../../../../shared/board-key.js";
import type { BoardKey, BoardPolicy } from "../../../../shared/types.js";
import { policyFormValues, policyPayload } from "../domain/policy-form.js";
import { boardListKeys } from "@/queries/board-list-queries";
import {
  archiveBoardMutationOptions,
  boardDeletePreviewQueryOptions,
  boardDetailQueryOptions,
  deleteBoardMutationOptions,
  boardsKeys,
  chatMovesMutationOptions,
  chatMovesQueryOptions,
  restoreBoardMutationOptions,
  savePolicyMutationOptions,
  updateBoardMutationOptions,
} from "./boards-queries.js";

const realFetch = globalThis.fetch;
const calls: { url: string; init?: RequestInit }[] = [];

function reply(status: number, body: unknown, statusText = ""): void {
  globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url:
        typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
      init,
    });
    return Promise.resolve(
      new Response(JSON.stringify(body), { status, statusText }),
    );
  };
}

function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});

const ACME = "ACME" as BoardKey;
const board = { key: "ACME", name: "Acme" };
const refusal = (error: string, code = error) => ({
  ok: false as const,
  error,
  code,
});

test("boardsKeys nest the detail key under the board list keys", () => {
  assert.deepEqual(boardsKeys.detail(ACME), ["boards", "detail", "ACME"]);
});

test("boardDetailQueryOptions requests GET /api/boards/:key and reads the board", async () => {
  reply(200, { board });
  const options = boardDetailQueryOptions(ACME);
  assert.deepEqual(options.queryKey, ["boards", "detail", "ACME"]);
  assert.deepEqual(await newClient().fetchQuery(options), board);
  assert.equal(calls[0]?.url, "/api/boards/ACME");
  assert.equal(calls[0]?.init?.method, undefined);
});

test("boardDetailQueryOptions resolves null for a key that no board has", async () => {
  reply(404, { error: "unknown-board" }, "Not Found");
  assert.equal(
    await newClient().fetchQuery({
      ...boardDetailQueryOptions(ACME),
      retry: false,
    }),
    null,
  );
});

test("boardDetailQueryOptions resolves null for a key that breaks the key rule", async () => {
  reply(400, { error: "invalid-board-key" }, "Bad Request");
  assert.equal(
    await newClient().fetchQuery(boardDetailQueryOptions(ACME)),
    null,
  );
});

test("boardDetailQueryOptions rejects any other non-2xx response", async () => {
  reply(500, { error: "boom" }, "Server Error");
  await assert.rejects(
    newClient().fetchQuery({
      ...boardDetailQueryOptions(ACME),
      retry: false,
    }),
    new Error("getBoardDetail failed: 500 Server Error"),
  );
});

test("boardDeletePreviewQueryOptions reads the preview outside the board list keys", async () => {
  const preview = {
    key: "ACME",
    name: "Acme",
    cardCount: 2,
    workspaceFolders: ["/w/a"],
    linearTeamKeys: [],
  };
  reply(200, { preview });
  const options = boardDeletePreviewQueryOptions(ACME);
  assert.deepEqual(options.queryKey, ["board-delete-preview", "ACME"]);
  assert.deepEqual(await newClient().fetchQuery(options), preview);
  assert.equal(calls[0]?.url, "/api/boards/ACME/delete-preview");
});

test("boardDeletePreviewQueryOptions rejects a failed response", async () => {
  reply(404, { error: "unknown-board" }, "Not Found");
  await assert.rejects(
    newClient().fetchQuery(boardDeletePreviewQueryOptions(ACME)),
    new Error("getBoardDeletePreview failed: 404 Not Found"),
  );
});

test("delete sends DELETE with the folder choice and refreshes the board list", async () => {
  const result = { key: "ACME", deletedCards: 2, removedFolders: [] };
  reply(200, { result });
  const client = newClient();
  client.setQueryData(boardListKeys.list, { boards: [] });
  const options = deleteBoardMutationOptions(client);
  const outcome = await options.mutationFn({
    key: ACME,
    deleteWorkspaceFolders: true,
  });
  assert.deepEqual(outcome, { ok: true, data: { result } });
  assert.equal(calls[0]?.url, "/api/boards/ACME");
  assert.equal(calls[0]?.init?.method, "DELETE");
  assert.equal(
    calls[0]?.init?.body,
    JSON.stringify({ deleteWorkspaceFolders: true }),
  );
  await options.onSuccess(outcome);
  assert.equal(client.getQueryState(boardListKeys.list)?.isInvalidated, true);
});

test("a delete refusal resolves the server copy and keeps the list", async () => {
  reply(
    409,
    { error: "Stop the running sessions first.", code: "sessions-running" },
    "Conflict",
  );
  const client = newClient();
  client.setQueryData(boardListKeys.list, { boards: [] });
  const options = deleteBoardMutationOptions(client);
  const outcome = await options.mutationFn({
    key: ACME,
    deleteWorkspaceFolders: false,
  });
  assert.deepEqual(
    outcome,
    refusal("Stop the running sessions first.", "sessions-running"),
  );
  await options.onSuccess(outcome);
  assert.equal(client.getQueryState(boardListKeys.list)?.isInvalidated, false);
});

test("a dirty-workspaces refusal passes the folders on", async () => {
  reply(
    409,
    {
      error: "Commit or discard the changes in these folders.",
      code: "dirty-workspaces",
      folders: ["/ws/acme-1", "/ws/acme-2"],
    },
    "Conflict",
  );
  const outcome = await deleteBoardMutationOptions(newClient()).mutationFn({
    key: ACME,
    deleteWorkspaceFolders: true,
  });
  assert.deepEqual(outcome, {
    ...refusal(
      "Commit or discard the changes in these folders.",
      "dirty-workspaces",
    ),
    folders: ["/ws/acme-1", "/ws/acme-2"],
  });
});

test("a refusal with a folders value that is not a string array has no folders", async () => {
  reply(
    409,
    { error: "Remove these folders by hand.", folders: ["/ws/a", 7] },
    "Conflict",
  );
  const outcome = await deleteBoardMutationOptions(newClient()).mutationFn({
    key: ACME,
    deleteWorkspaceFolders: true,
  });
  assert.deepEqual(outcome, refusal("Remove these folders by hand."));
});

test("update patches /api/boards/:key with the input", async () => {
  reply(200, { board });
  const input = {
    name: "Acme",
    repositories: [{ path: "/r" }],
  };
  await updateBoardMutationOptions(newClient()).mutationFn({
    key: ACME,
    input,
  });
  assert.equal(calls[0]?.url, "/api/boards/ACME");
  assert.equal(calls[0]?.init?.method, "PATCH");
  assert.equal(calls[0]?.init?.body, JSON.stringify(input));
});

test("archive and restore post to their paths with no body", async () => {
  reply(200, { board });
  await archiveBoardMutationOptions(newClient()).mutationFn(ACME);
  await restoreBoardMutationOptions(newClient()).mutationFn(ACME);
  assert.equal(calls[0]?.url, "/api/boards/ACME/archive");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, undefined);
  assert.equal(calls[1]?.url, "/api/boards/ACME/restore");
  assert.equal(calls[1]?.init?.method, "POST");
});

test("a refusal resolves its error text as data", async () => {
  reply(400, { error: "Enter a name.", code: "missing-name" }, "Bad Request");
  const result = await updateBoardMutationOptions(newClient()).mutationFn({
    key: ACME,
    input: { name: "", repositories: [] },
  });
  assert.deepEqual(result, refusal("Enter a name.", "missing-name"));
});

test("a refusal passes on the field and the path it names", async () => {
  reply(
    400,
    {
      error: "This folder does not exist.",
      code: "folder-missing",
      field: "repositories",
      path: "/nope",
    },
    "Bad Request",
  );
  const result = await updateBoardMutationOptions(newClient()).mutationFn({
    key: ACME,
    input: { repositories: [{ path: "/nope" }] },
  });
  assert.deepEqual(result, {
    ok: false,
    error: "This folder does not exist.",
    code: "folder-missing",
    field: "repositories",
    path: "/nope",
  });
});

test("a schema code resolves as its UI copy and any other text passes through", async () => {
  const copy = {
    "invalid-base-branch": "Enter a valid branch name.",
    "invalid-check-command": "Enter a valid check command.",
    "invalid-linear-team-keys":
      "Team keys use capital letters and digits, like ENG.",
    "invalid-repository": "Enter the path of a git repository.",
    "unsupported-field": "This field cannot be changed.",
  };
  for (const [code, text] of Object.entries(copy)) {
    reply(400, { error: code }, "Bad Request");
    assert.deepEqual(
      await archiveBoardMutationOptions(newClient()).mutationFn(ACME),
      refusal(text, code),
      code,
    );
  }
  reply(400, { error: "Some new server text" }, "Bad Request");
  assert.deepEqual(
    await archiveBoardMutationOptions(newClient()).mutationFn(ACME),
    refusal("Some new server text"),
  );
  reply(400, { error: "constructor" }, "Bad Request");
  assert.deepEqual(
    await archiveBoardMutationOptions(newClient()).mutationFn(ACME),
    refusal("constructor"),
  );
});

test("a refusal with no readable error falls back to the status line", async () => {
  globalThis.fetch = () =>
    Promise.resolve(
      new Response("", { status: 500, statusText: "Server Error" }),
    );
  assert.deepEqual(
    await archiveBoardMutationOptions(newClient()).mutationFn(ACME),
    refusal("500 Server Error", "unknown"),
  );
});

test("a successful write invalidates the board list keys before it resolves", async () => {
  const client = newClient();
  let settled = false;
  client.invalidateQueries = (filters) => {
    assert.deepEqual(filters?.queryKey, ["boards"]);
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        settled = true;
        resolve();
      }, 5),
    );
  };
  await archiveBoardMutationOptions(client).onSuccess({
    ok: true,
    board: board as never,
  });
  assert.equal(settled, true);
});

test("a saved board update resets the folders of that board", async () => {
  const client = newClient();
  const invalidated: (readonly unknown[] | undefined)[] = [];
  const reset: (readonly unknown[] | undefined)[] = [];
  client.invalidateQueries = (filters) => {
    invalidated.push(filters?.queryKey);
    return Promise.resolve();
  };
  client.resetQueries = (filters) => {
    reset.push(filters?.queryKey);
    return Promise.resolve();
  };
  await updateBoardMutationOptions(client).onSuccess(
    { ok: true, board: board as never },
    { key: ACME, input: { name: "Acme" } },
  );
  assert.deepEqual(invalidated, [["boards"]]);
  assert.deepEqual(reset, [["workspaces", "folders", "ACME"]]);
});

test("a reset drops a cached empty folder list so a closed dialog cannot show it", async () => {
  const client = newClient();
  client.setQueryData(["workspaces", "folders", "ACME"], []);
  await updateBoardMutationOptions(client).onSuccess(
    { ok: true, board: board as never },
    { key: ACME, input: { name: "Acme" } },
  );
  assert.equal(
    client.getQueryData(["workspaces", "folders", "ACME"]),
    undefined,
  );
});

test("a refused write leaves the cache alone", async () => {
  const client = newClient();
  client.invalidateQueries = () => assert.fail("must not invalidate");
  client.resetQueries = () => assert.fail("must not reset");
  await archiveBoardMutationOptions(client).onSuccess(refusal("no"));
  await updateBoardMutationOptions(client).onSuccess(refusal("no"), {
    key: ACME,
    input: {},
  });
});

test("a network failure resolves as a refusal", async () => {
  globalThis.fetch = () => Promise.reject(new Error("offline"));
  assert.deepEqual(
    await restoreBoardMutationOptions(newClient()).mutationFn(ACME),
    refusal("offline", "network"),
  );
});

const policy: BoardPolicy = defaultBoardPolicy(DEFAULT_BOARD_KEY);

function savePolicy(client: QueryClient, saved: BoardPolicy) {
  const options = savePolicyMutationOptions(client, ACME);
  return options
    .mutationFn(policyPayload(policyFormValues(saved)))
    .then((outcome) => (options.onSuccess(outcome), outcome));
}

test("A policy save sends thirteen fields and keeps repository hooks in the detail and list caches", async () => {
  const client = newClient();
  const cached = { ...board, policy };
  client.setQueryData(boardsKeys.detail(ACME), cached);
  client.setQueryData(boardListKeys.list, {
    boards: [cached],
    knownLinearTeamKeys: [],
  });
  const saved = { ...policy, concurrencyCap: 4, repoHooks: true };
  reply(200, { board: { ...board, policy: saved } });
  const result = await savePolicy(client, saved);
  assert.equal(result.ok, true);
  assert.equal(calls[0]?.url, "/api/boards/ACME/policy");
  assert.equal(calls[0]?.init?.method, "PUT");
  const body = JSON.parse(calls[0]?.init?.body as string) as object;
  assert.equal(Object.keys(body).length, 13);
  assert.equal("repoHooks" in body, false);
  assert.equal("defaultAccountId" in body, false);
  const detail = client.getQueryData<{ policy: BoardPolicy }>(
    boardsKeys.detail(ACME),
  );
  assert.equal(detail?.policy.concurrencyCap, 4);
  assert.equal(detail?.policy.repoHooks, true);
  const list = client.getQueryData<{ boards: { policy: BoardPolicy }[] }>(
    boardListKeys.list,
  );
  assert.equal(list?.boards[0]?.policy.concurrencyCap, 4);
  assert.equal(list?.boards[0]?.policy.repoHooks, true);
});

test("Save policy refreshes the orchestration summary of the board", async () => {
  const client = newClient();
  client.setQueryData(["orchestration", ACME, "summary"], { groups: [] });
  reply(200, { board: { ...board, policy } });
  await savePolicy(client, policy);
  assert.equal(
    client.getQueryState(["orchestration", ACME, "summary"])?.isInvalidated,
    true,
  );
});

test("a refused policy save maps the code to text and leaves the cache as it was", async () => {
  const client = newClient();
  const cached = { ...board, policy };
  client.setQueryData(boardsKeys.detail(ACME), cached);
  reply(400, { error: "invalid-loopModel" }, "Bad Request");
  const result = await savePolicy(client, policy);
  assert.deepEqual(result, {
    ok: false,
    reason: "the loop model is not a supported model",
    code: "invalid-loopModel",
  });
  assert.equal(client.getQueryData(boardsKeys.detail(ACME)), cached);
});

test("a network failure on Save policy resolves as a refusal", async () => {
  globalThis.fetch = () => Promise.reject(new Error("offline"));
  const result = await savePolicy(newClient(), policy);
  assert.deepEqual(result, { ok: false, reason: "offline" });
});

test("chatMovesQueryOptions reads GET /api/boards/:key/chat-moves fresh", async () => {
  const sessions = [{ cardId: "c1", title: "Fix login" }];
  reply(200, { sessions });
  const options = chatMovesQueryOptions(ACME);
  assert.deepEqual(options.queryKey, ["boards", "chat-moves", "ACME"]);
  assert.equal(options.staleTime, 0);
  assert.deepEqual(await newClient().fetchQuery(options), sessions);
  assert.equal(calls[0]?.url, "/api/boards/ACME/chat-moves");
  reply(500, { error: "boom" });
  await assert.rejects(newClient().fetchQuery(options), /getChatMoves/);
});

test("a chat move posts the card ids, then refreshes the board cards", async () => {
  reply(200, { moved: ["c1"], refused: [{ cardId: "c2", error: "x" }] });
  const client = newClient();
  const invalidated: (readonly unknown[] | undefined)[] = [];
  client.invalidateQueries = (filters) => {
    invalidated.push(filters?.queryKey);
    return Promise.resolve();
  };
  const options = chatMovesMutationOptions(client, ACME);
  const result = await options.mutationFn(["c1", "c2"]);
  assert.deepEqual(result, {
    ok: true,
    moved: ["c1"],
    refused: [{ cardId: "c2", error: "x" }],
  });
  assert.equal(calls[0]?.url, "/api/boards/ACME/chat-moves");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ cardIds: ["c1", "c2"] }));
  await options.onSuccess(result);
  assert.deepEqual(invalidated, [["board-snapshot", "ACME"]]);
});

test("a failed chat move resolves as data and leaves the cache alone", async () => {
  reply(500, { error: "boom" });
  const client = newClient();
  client.invalidateQueries = () => assert.fail("must not invalidate");
  const options = chatMovesMutationOptions(client, ACME);
  const result = await options.mutationFn(["c1"]);
  assert.deepEqual(result, { ok: false });
  await options.onSuccess(result);
  globalThis.fetch = () => Promise.reject(new TypeError("offline"));
  assert.deepEqual(await options.mutationFn(["c1"]), { ok: false });
});
