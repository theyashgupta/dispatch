import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { SessionModelState } from "../../shared/session-model.js";
import type { StreamStatus } from "../../shared/stream-session.js";
import type { TranscriptPage } from "../../shared/transcript-events.js";
import { modelKeys, streamKeys } from "./stream-queries.js";
import type { ChatOwner } from "./transcript-api.js";
import { transcriptKeys } from "./transcript-queries.js";
import { useSessionChat } from "./use-session-chat.js";

type Input = Parameters<typeof useSessionChat>[0];
type Output = ReturnType<typeof useSessionChat>;

const SESSION = "s1";

const ASKING: StreamStatus = {
  alive: true,
  turn: "running",
  queued: 0,
  requests: [
    {
      id: "r1",
      kind: "question",
      toolName: "AskUserQuestion",
      summary: "Question Pick a color",
      input: "",
      questions: [
        {
          question: "Pick a color",
          options: ["Red", "Blue"],
          multiSelect: false,
        },
      ],
      canAllowSession: false,
      toolUseId: "t1",
      at: "2026-12-17T10:00:00.000Z",
    },
  ],
  terminal: false,
  notice: null,
  unsent: null,
};

const MODEL: SessionModelState = {
  model: null,
  effort: null,
  options: [],
  source: "settings",
  busy: false,
  note: "Opus is not on Team.",
};

const PAGE: TranscriptPage = {
  sessionId: SESSION,
  found: true,
  generation: "g1",
  rev: 1,
  events: [],
  hasOlder: false,
  format: { unknownCount: 0, versions: [], testedVersion: "2.1.340" },
};

const streamCard = {
  id: "card-1",
  activeSessionId: SESSION,
  sessionRuntime: "stream",
} as const;

/** Render the hook once over a cache that holds the server's answers. */
function read(
  over: Partial<Input> = {},
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
  }),
): Output {
  const input: Input = {
    owner: "card-1",
    sessionId: SESSION,
    cardOf: () => streamCard,
    shown: true,
    isLive: () => true,
    account: {
      id: undefined,
      pendingId: undefined,
      moving: false,
      move: () => Promise.resolve({ ok: true, outcome: "same" }),
    },
    ...over,
  };
  client.setQueryData(streamKeys.status(input.owner, SESSION), ASKING);
  client.setQueryData(modelKeys.session(input.owner, SESSION), MODEL);
  client.setQueryData(transcriptKeys.pages(input.owner, SESSION), {
    pages: [PAGE],
    pageParams: [undefined],
  });
  const seen: Output[] = [];
  const Probe = () => {
    seen.push(useSessionChat(input));
    return null;
  };
  renderToString(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  return seen[0];
}

test("an open question reaches the chat of a card, a plain chat and a review", () => {
  const owners: ChatOwner[] = ["card-1", { chatId: "c1" }, { reviewId: "r1" }];
  for (const owner of owners) {
    const { chat } = read({ owner });
    assert.deepEqual(chat.stream?.requests, ASKING.requests);
    assert.equal(chat.working, true);
    assert.equal(chat.load, "success");
    assert.notEqual(chat.model, null);
  }
});

test("a terminal card has no stream, and a stream card open in a terminal shows no request", () => {
  const terminal = (state: "working" | "idle") =>
    read({
      cardOf: () => ({
        id: "card-1",
        activeSessionId: SESSION,
        tmuxSession: "dsp-1",
        state,
      }),
    }).chat;
  assert.equal(terminal("working").stream, null);
  assert.equal(terminal("working").working, true);
  assert.equal(terminal("idle").working, false);

  const forked = read({
    cardOf: () => ({ ...streamCard, tmuxSession: "dsp-1" }),
  });
  assert.deepEqual(forked.chat.stream?.requests, []);
  assert.equal(forked.chat.stream?.stop, null);
});

test("cardOf gets the turn of the stream status", () => {
  const turns: unknown[] = [];
  read({
    cardOf: (turn) => {
      turns.push(turn);
      return streamCard;
    },
  });
  assert.deepEqual(turns, [undefined, "running"]);
});

test("a starting session loads, and a closed chat keeps its own composer reason", () => {
  assert.equal(read({ starting: true }).chat.load, "pending");
  const closed = { enabled: false, reason: "Merged", permission: false };
  assert.deepEqual(read({ closed }).chat.composer, closed);
});

test("the stored model note shows unless the chat turns it off", () => {
  assert.equal(read().chat.model?.note?.text, MODEL.note);
  assert.equal(read({ showStoredModelNote: false }).chat.model?.note, null);
});

test("the model list of each chat belongs to the account the session runs on", () => {
  const owners: ChatOwner[] = ["card-1", { chatId: "c1" }, { reviewId: "r1" }];
  for (const owner of owners) {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
    });
    client.setQueryData(modelKeys.session(owner, SESSION, "team"), {
      ...MODEL,
      note: "The list of Team.",
    });
    const account = {
      id: "team",
      pendingId: undefined,
      moving: false,
      move: () => Promise.resolve({ ok: true, outcome: "same" } as const),
    };
    assert.equal(
      read({ owner, account }, client).chat.model?.note?.text,
      "The list of Team.",
    );
  }
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answer the next request with a JSON body. */
function reply(status: number, body: unknown): void {
  globalThis.fetch = () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
}

/** Send one message and report the result, the hook callbacks and the refreshed queries. */
async function sendOnce(over: Partial<Input> = {}) {
  const client = new QueryClient();
  const refreshed: unknown[] = [];
  const invalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = (filters, options) => {
    refreshed.push(filters?.queryKey);
    return invalidate(filters, options);
  };
  const results: boolean[] = [];
  const { chat } = read(
    { ...over, onSent: (result) => results.push(result.ok) },
    client,
  );
  return { sent: await chat.onSend("hello", []), results, refreshed };
}

test("a send refreshes the stream and the model and tells the container the result", async () => {
  reply(200, { result: "confirmed" });
  assert.deepEqual(await sendOnce(), {
    sent: true,
    results: [true],
    refreshed: [streamKeys.card("card-1"), modelKeys.card("card-1")],
  });
});

test("a send to a terminal card does not refresh the stream", async () => {
  reply(200, { result: "confirmed" });
  const { refreshed } = await sendOnce({
    cardOf: () => ({
      id: "card-1",
      activeSessionId: SESSION,
      tmuxSession: "dsp-1",
    }),
  });
  assert.deepEqual(refreshed, [modelKeys.card("card-1")]);
});

test("a refused send tells the container and uses the failure text of the chat", async () => {
  reply(409, { error: "cap-reached" });
  const codes: (string | null)[] = [];
  const { sent, results } = await sendOnce({
    sendFailureText: (failure) => {
      codes.push(failure.error);
      return "";
    },
  });
  assert.equal(sent, false);
  assert.deepEqual(results, [false]);
  assert.deepEqual(codes, ["cap-reached"]);
});

test("an answered request tells the container, also when the server refuses it", async () => {
  for (const status of [200, 404]) {
    reply(status, {});
    await new Promise<void>((resolve) => {
      read({ onAnswered: resolve }).chat.stream?.onAnswer("r1", {
        choice: "deny",
      });
    });
  }
});

const CHATS = [
  "modules/chats/containers/ChatContainer.tsx",
  "modules/detail/containers/SessionChatContainer.tsx",
  "modules/pull-requests/containers/PrReviewChatContainer.tsx",
];
const OWN_WIRING =
  /\buse(?:StreamAnswerMutation|StreamInterruptMutation|StreamStatusQuery|SendInputMutation|SessionModelMutation|SessionModelQuery|TranscriptQuery|TranscriptStream)\b/;

for (const file of CHATS) {
  test(`${file} gets its chat state from useSessionChat only`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.match(source, /\buseSessionChat\(\{/);
    assert.match(source, /<SessionChat\s+\{\.\.\.\w+\}/);
    assert.doesNotMatch(source, OWN_WIRING);
  });
}
