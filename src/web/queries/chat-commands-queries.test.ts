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
