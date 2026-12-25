import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { BUILTIN_COMMANDS } from "../../shared/chat-commands.js";
import { getChatCommands, getChatFiles } from "./chat-commands-api.js";
import {
  chatCommandsKeys,
  chatCommandsQueryOptions,
} from "./chat-commands-queries.js";

const realFetch = globalThis.fetch;
const urls: string[] = [];

function reply(status: number, body: unknown): void {
  globalThis.fetch = (url: string | URL | Request) => {
    urls.push(
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
    );
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

afterEach(() => {
  globalThis.fetch = realFetch;
  urls.length = 0;
});

test("each owner reads its own commands route", async () => {
  reply(200, { commands: BUILTIN_COMMANDS });
  await getChatCommands("c 1");
  await getChatCommands({ reviewId: "r1" });
  await getChatCommands({ chatId: "h1" });
  assert.deepEqual(urls, [
    "/api/sessions/c%201/commands",
    "/api/pr-reviews/r1/commands",
    "/api/chats/h1/commands",
  ]);
});

test("a failed read throws so the hook falls back to the built-in list", async () => {
  reply(500, {});
  await assert.rejects(getChatCommands({ chatId: "h1" }));
});

test("the query is keyed by owner path and stored for the shown owner", async () => {
  reply(200, { commands: [BUILTIN_COMMANDS[0]] });
  const client = new QueryClient();
  const data = await client.fetchQuery(
    chatCommandsQueryOptions({ chatId: "h1" }),
  );
  assert.equal(data.commands.length, 1);
  assert.deepEqual(
    client.getQueryData(chatCommandsKeys.list({ chatId: "h1" })),
    data,
  );
});

test("file lookups encode the query for each owner without a root", async () => {
  reply(200, []);
  for (const owner of ["c 1", { reviewId: "r1" }, { chatId: "h1" }]) {
    assert.deepEqual(
      await getChatFiles(owner, "a&b", new AbortController().signal),
      [],
    );
  }
  assert.deepEqual(urls, [
    "/api/sessions/c%201/files?q=a%26b",
    "/api/pr-reviews/r1/files?q=a%26b",
    "/api/chats/h1/files?q=a%26b",
  ]);
});

test("one failed command read retries without a remount", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  globalThis.fetch = () =>
    Promise.resolve(
      ++calls === 1
        ? new Response(null, { status: 500 })
        : Response.json({
            commands: [],
            capabilities: { readsFileMentions: true },
          }),
    );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 0, gcTime: Infinity } },
  });
  const result = client
    .fetchQuery(chatCommandsQueryOptions("card"))
    .catch(() => null);
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1000);
  assert.equal((await result)?.capabilities.readsFileMentions, true);
  assert.equal(calls, 2);
});

test("commands run without waiting for connectivity", () => {
  assert.equal(chatCommandsQueryOptions("card").networkMode, "always");
});

for (const name of ["commands", "files"]) {
  test(`${name} aborts a stalled read after eight seconds`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const signals: AbortSignal[] = [];
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        signals.push(signal);
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const pending =
      name === "commands"
        ? getChatCommands("card")
        : getChatFiles("card", "src", new AbortController().signal);
    const settled = pending.then(
      () => false,
      () => true,
    );
    t.mock.timers.tick(7999);
    assert.equal(signals[0]?.aborted, false);
    t.mock.timers.tick(1);
    assert.equal(signals[0]?.aborted, true);
    assert.equal(await settled, true);
  });
}
