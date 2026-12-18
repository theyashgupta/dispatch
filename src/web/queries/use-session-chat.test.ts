import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { createElement, useState } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mergeTranscriptDelta } from "../../shared/chat-merge.js";
import { emptySessionUsage } from "../../shared/session-usage.js";
import { stoppedLabel } from "../../shared/chat-activity.js";
import { TERMINAL_QUESTION_REASON } from "../../shared/composer-state.js";
import type { SessionModelState } from "../../shared/session-model.js";
import { streamActionFailureCopy } from "../../shared/stream-chat.js";
import type { StreamStatus } from "../../shared/stream-session.js";
import type { TranscriptPage } from "../../shared/transcript-events.js";
import { accountsKeys } from "./accounts-queries.js";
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
  format: { unknownCount: 0, versions: [], testedVersion: "2.1.352" },
};

const NO_REQUEST: StreamStatus = { ...ASKING, requests: [] };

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
  page: TranscriptPage | null = PAGE,
  status: StreamStatus = ASKING,
): Output {
  const input: Input = {
    meters: { costUsd: null, panePercent: null, budget: null },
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
  client.setQueryData(streamKeys.status(input.owner, SESSION), status);
  client.setQueryData(modelKeys.session(input.owner, SESSION), MODEL);
  const queryKey = transcriptKeys.pages(input.owner, SESSION);
  if (page === null)
    client
      .getQueryCache()
      .build(client, { queryKey })
      .setState({ status: "error", error: new Error("Unreadable transcript") });
  else
    client.setQueryData(queryKey, {
      pages: [page],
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
    assert.equal(chat.working, false);
    assert.equal(chat.load, "success");
    assert.notEqual(chat.model, null);
  }
});

test("an open request hides the working row, and a closed one gives it back", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
  });
  assert.equal(read({}, client).chat.working, false);
  client.setQueryData(streamKeys.status("card-1", SESSION), {
    ...ASKING,
    requests: [],
  });
  const Probe = () => {
    assert.equal(
      useSessionChat({
        meters: { costUsd: null, panePercent: null, budget: null },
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
      }).chat.working,
      true,
    );
    return null;
  };
  renderToString(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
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
  assert.deepEqual([...new Set(turns)], [undefined, "running"]);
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
    PAGE,
    { ...ASKING, requests: [] },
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

const HELD: StreamStatus = {
  ...ASKING,
  requests: [{ ...ASKING.requests[0], id: "hook:t1" }],
  terminal: true,
};
const NOT_HELD: StreamStatus = { ...HELD, turn: "idle", requests: [] };
const QUESTION_PAGE: TranscriptPage = {
  ...PAGE,
  events: [
    {
      id: "t1",
      seq: 1,
      type: "tool",
      name: "AskUserQuestion",
      summary: "Question",
      detail: {
        kind: "question",
        questions: ASKING.requests[0].questions ?? [],
      },
    },
  ],
};

/** Render a terminal card at needs input; `polls` lists the status answers, one for each render. */
function readTerminal(
  polls: (StreamStatus | "failed" | undefined)[],
  over: Partial<Input> = {},
  page = QUESTION_PAGE,
): Output[] {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
  });
  client.setQueryData(transcriptKeys.pages("card-1", SESSION), {
    pages: [page],
    pageParams: [undefined],
  });
  const input: Input = {
    meters: { costUsd: null, panePercent: null, budget: null },
    owner: "card-1",
    sessionId: SESSION,
    cardOf: () => ({
      id: "card-1",
      activeSessionId: SESSION,
      tmuxSession: "dsp-1",
      column: "needs_input",
      state: "working",
    }),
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
  const seen: Output[] = [];
  const Probe = () => {
    const [step, setStep] = useState(0);
    const poll = polls[step];
    if (poll === "failed") {
      client
        .getQueryCache()
        .find({ queryKey: streamKeys.status("card-1", SESSION) })
        ?.setState({ status: "error", errorUpdatedAt: 1_000 + step });
    } else if (poll !== undefined) {
      client.setQueryData(streamKeys.status("card-1", SESSION), poll, {
        updatedAt: 1_000 + step,
      });
    }
    seen[step] = useSessionChat(input);
    if (step < polls.length - 1) setStep(step + 1);
    return null;
  };
  renderToString(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  return seen;
}

function activityLabel({ activityStatus }: Output["chat"]) {
  return stoppedLabel(activityStatus);
}

test("a stream permission request hides the activity label until it closes", () => {
  const input: Partial<Input> = {
    owner: { chatId: "c1" },
    cardOf: () => ({ ...streamCard, state: "permission_prompt" }),
  };
  const { chat } = read(input, undefined, PAGE, {
    ...ASKING,
    requests: [
      {
        ...ASKING.requests[0],
        kind: "permission",
        questions: undefined,
        summary: "Allow read",
        toolName: "Read",
      },
    ],
  });
  assert.equal(chat.status?.label, "Permission prompt");
  assert.equal(activityLabel(chat), null);
  assert.equal(
    activityLabel(
      read(input, undefined, PAGE, { ...ASKING, requests: [] }).chat,
    ),
    "Permission prompt",
  );
});

test("a tmux question hides the activity label even during the first poll", () => {
  const input: Partial<Input> = {
    cardOf: () => ({
      id: "card-1",
      activeSessionId: SESSION,
      tmuxSession: "dsp-1",
      state: "needs_input",
    }),
  };
  for (const { chat, questionOpen } of readTerminal([undefined, HELD], input)) {
    assert.equal(questionOpen, true);
    assert.equal(chat.status?.label, "Needs input");
    assert.equal(activityLabel(chat), null);
  }
  assert.equal(
    activityLabel(readTerminal([NOT_HELD], input, PAGE)[0].chat),
    "Needs input",
  );
});

test("an open stream question keeps error labels visible", () => {
  for (const state of ["lost", "shell_prompt"] as const) {
    const { chat } = read({ cardOf: () => ({ ...streamCard, state }) });
    assert.equal(chat.status?.tone, "error");
    assert.equal(activityLabel(chat), chat.status.label);
  }
});

test("a held question of a terminal card reaches the chat and can be answered there", () => {
  const { chat, questionOpen } = readTerminal([HELD])[0];
  assert.deepEqual(chat.stream?.requests, HELD.requests);
  assert.equal(chat.stream?.answerInTerminal?.readOnly, false);
  assert.equal(chat.stream?.stop, null);
  assert.equal(chat.composer.enabled, false);
  assert.equal(chat.working, false);
  assert.equal(questionOpen, true);
});

test("a terminal question waits for the first status, then shows read only", () => {
  const seen = readTerminal([undefined, NOT_HELD]);
  assert.equal(seen[0].chat.stream, null);
  assert.equal(seen[0].chat.composer.enabled, false);
  assert.equal(seen[0].questionOpen, true);
  assert.equal(seen[0].chat.working, false);
  const { stream, composer, working } = seen[1].chat;
  assert.equal(stream?.answerInTerminal?.readOnly, true);
  assert.equal(working, false);
  assert.equal(stream?.requests[0].id, "hook:t1");
  assert.equal(
    composer.enabled ? null : composer.reason,
    TERMINAL_QUESTION_REASON,
  );
});

test("a failed status poll still shows the question with its terminal action", () => {
  const { stream } = readTerminal([undefined, "failed"])[1].chat;
  assert.equal(stream?.answerInTerminal?.readOnly, true);
});

test("an answer to a held terminal question posts to the same request path as a stream chat", async () => {
  const urls: unknown[] = [];
  globalThis.fetch = (url) => {
    urls.push(url);
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  await new Promise<void>((resolve) => {
    readTerminal([HELD], { onAnswered: resolve })[0].chat.stream?.onAnswer(
      "hook:t1",
      { choice: "answer", answers: { "Pick a color": "Red" } },
    );
  });
  assert.deepEqual(urls, ["/api/sessions/card-1/stream/requests/hook%3At1"]);
});

test("a status from before the question does not show the read only panel", () => {
  const seen = readTerminal([NOT_HELD, HELD]);
  assert.equal(seen[0].chat.stream, null);
  assert.equal(seen[1].chat.stream?.answerInTerminal?.readOnly, false);
});

test("a terminal card at needs input with no question keeps its chat", () => {
  const { chat, questionOpen } = readTerminal(
    [NOT_HELD, NOT_HELD],
    {},
    PAGE,
  )[1];
  assert.equal(chat.stream, null);
  assert.deepEqual(chat.composer, { enabled: true });
  assert.equal(questionOpen, false);
});

test("Answer in terminal of a read only question opens the terminal with no request", () => {
  let opened = 0;
  globalThis.fetch = () => assert.fail("no request expected");
  const { chat } = readTerminal([undefined, NOT_HELD], {
    onOpenTerminal: () => opened++,
  })[1];
  chat.stream?.answerInTerminal?.onOpen("hook:t1");
  assert.equal(opened, 1);
});

test("Answer in terminal of a held question releases it, then opens the terminal unless that failed", async () => {
  for (const [status, expected] of [
    [204, 1],
    [404, 1],
    [500, 0],
  ] as const) {
    const urls: unknown[] = [];
    globalThis.fetch = (url) => {
      urls.push(url);
      return Promise.resolve(
        new Response(status === 204 ? null : "{}", { status }),
      );
    };
    let opened = 0;
    const { chat } = readTerminal([HELD], {
      onOpenTerminal: () => {
        assert.equal(urls.length, 1);
        opened++;
      },
    })[0];
    chat.stream?.answerInTerminal?.onOpen("hook:t1");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(urls, [
      "/api/sessions/card-1/stream/requests/hook%3At1/release",
    ]);
    assert.equal(opened, expected, String(status));
  }
});

test("a stream chat has no terminal answer and no open terminal question", () => {
  const { chat, questionOpen } = read();
  assert.equal(chat.stream?.answerInTerminal, null);
  assert.equal(questionOpen, false);
});

const PERMISSION: StreamStatus = {
  ...HELD,
  requests: [
    {
      id: "hook:p-10-1000",
      kind: "permission",
      toolName: "Bash",
      summary: "List files",
      input: "ls",
      canAllowSession: false,
      at: "t",
      options: [
        { id: "allow_once", kind: "allow", label: "Allow once", scope: "once" },
        { id: "deny", kind: "deny", label: "Deny", scope: "once" },
      ],
    },
  ],
};

test("Open in terminal for a terminal permission never releases a request", async () => {
  let opened = 0;
  const urls: unknown[] = [];
  globalThis.fetch = (url) => {
    urls.push(url);
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  const request = { ...PERMISSION.requests[0], options: [] };
  const { chat } = readTerminal(
    [{ ...PERMISSION, requests: [request] }],
    { onOpenTerminal: () => opened++ },
    PAGE,
  )[0];
  const action = chat.stream?.answerInTerminal;
  assert.ok(action);
  action.onOpen(request.id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(urls, []);
  assert.equal(opened, 1);
  assert.equal(action.readOnly, true);
  assert.deepEqual(chat.composer, {
    enabled: false,
    reason: "Answer in the terminal",
    permission: false,
  });
});

test("a held permission releases before opening the terminal", async () => {
  const actions: unknown[] = [];
  globalThis.fetch = (url) => {
    actions.push(url);
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  const { chat } = readTerminal(
    [PERMISSION],
    { onOpenTerminal: () => actions.push("open") },
    PAGE,
  )[0];
  chat.stream?.answerInTerminal?.onOpen(PERMISSION.requests[0].id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(actions, [
    "/api/sessions/card-1/stream/requests/hook%3Ap-10-1000/release",
    "open",
  ]);
});

test("the composer waits for terminal status even without a transcript question", () => {
  const [loading, held] = readTerminal([undefined, PERMISSION], {}, PAGE);
  assert.equal(loading.chat.composer.enabled, false);
  assert.equal(held.chat.stream?.answerInTerminal?.readOnly, false);
});

test("a held permission blocks typed sends in card, plain and review chat", async () => {
  let sends = 0;
  globalThis.fetch = () => {
    sends++;
    return Promise.resolve(Response.json({ result: "confirmed" }));
  };
  const owners: ChatOwner[] = [{ chatId: "c1" }, { reviewId: "r1" }];
  const chats = [
    readTerminal([PERMISSION], {}, PAGE)[0],
    ...owners.map((owner) =>
      read({ owner }, undefined, PAGE, { ...PERMISSION, terminal: false }),
    ),
  ];
  for (const { chat } of chats) {
    assert.deepEqual(chat.stream?.requests, PERMISSION.requests);
    assert.equal(chat.stop?.pending, false);
    assert.equal(chat.composer.enabled, false);
    assert.equal(await chat.onSend("yes", []), false);
  }
  assert.equal(sends, 0);
});

test("a missing permission explains where it was answered", () => {
  assert.equal(
    streamActionFailureCopy({ status: 404, error: "unknown-request" }),
    "This request was answered in another tab or in the terminal.",
  );
});

const CHATS = [
  "modules/chats/containers/ChatContainer.tsx",
  "modules/detail/containers/SessionChatContainer.tsx",
  "modules/pull-requests/containers/PrReviewChatContainer.tsx",
];
const OWN_WIRING =
  /\buse(?:StreamAnswerMutation|StreamReleaseMutation|StreamInterruptMutation|StreamStatusQuery|SendInputMutation|SessionModelMutation|SessionModelQuery|TranscriptQuery|TranscriptStream)\b/;

for (const file of CHATS) {
  test(`${file} gets its chat state from useSessionChat only`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.match(source, /\buseSessionChat\(\{/);
    assert.match(source, /<SessionChat\s+\{\.\.\.\w+\}/);
    assert.doesNotMatch(source, OWN_WIRING);
  });
}

test("all owners join the transcript, current stream window and selected account", () => {
  for (const owner of ["card-1", { chatId: "a" }, { reviewId: "b" }]) {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
    });
    client.setQueryData(accountsKeys.list, {
      accounts: [
        {
          id: "team",
          displayName: "Team",
          isDefault: true,
          usage: {
            windows: [
              {
                kind: "session",
                label: "Session",
                percent: 40,
                resetsAt: null,
              },
            ],
          },
        },
      ],
    });
    const usage = {
      ...emptySessionUsage(),
      contextUsed: 50000,
      contextMax: 100000,
      model: "x",
    };
    const { chat } = read(
      {
        owner,
        meters: {
          costUsd: 1,
          panePercent: null,
          budget: { spent: 3, limit: 4 },
          effort: "high",
        },
      },
      client,
      { ...PAGE, usage },
      { ...ASKING, contextMax: 200000 },
    );
    assert.deepEqual(
      chat.statusBar.items.map((item) => item.text),
      ["25% 50k/200k", "5h 40%", "$3.00 of $4.00", "$1.00"],
    );
  }
});
test("terminal context uses the pane percentage and restart restores the saved window", () => {
  const usage = { ...emptySessionUsage(), contextUsed: 76000, model: "x" };
  const meters = {
    costUsd: null,
    panePercent: 38,
    budget: null,
    effort: "high",
  };
  const view = (contextMax: number | null) =>
    readTerminal(
      [undefined],
      { meters },
      { ...PAGE, usage: { ...usage, contextMax } },
    )[0].chat.statusBar;
  assert.deepEqual(
    view(null).items.map((item) => item.text),
    ["x", "high", "38% 76k"],
  );
  assert.equal(view(1000000).items.at(-1)?.text, "8% 76k/1.0M");
});
test("loading keeps the row reserved even with known cost", () => {
  const { chat } = read({
    starting: true,
    meters: { costUsd: 2, panePercent: null, budget: null },
  });
  assert.equal(chat.statusBar.reserved, true);
  assert.deepEqual(chat.statusBar.items, []);
});

test("a transcript error leaves independent meters available", () => {
  const { chat } = read(
    { meters: { costUsd: 0.4, budget: null, panePercent: 55 } },
    new QueryClient({
      defaultOptions: { queries: { retryOnMount: false, gcTime: Infinity } },
    }),
    null,
  );
  assert.equal(chat.load, "error");
  assert.deepEqual(
    chat.statusBar.items.map((item) => item.text),
    ["55%", "$0.40"],
  );
});
test("a turn without usage retains the latest context and its breakdown", () => {
  const usage = {
    ...emptySessionUsage(),
    contextUsed: 200,
    contextMax: 1000,
    tokens: { input: 10, cacheRead: 170, cacheWrite: 20, output: 21 },
  };
  const pages = mergeTranscriptDelta([{ ...PAGE, usage }], {
    generation: PAGE.generation,
    rev: 2,
    format: PAGE.format,
    events: [],
  });
  assert.ok(pages);
  const { chat } = read({}, undefined, pages[0]);
  assert.equal(chat.statusBar.items[0].text, "20% 200/1k");
  assert.deepEqual(chat.statusBar.tokens, usage.tokens);
});

test("the stored chat permission takes precedence over older transcript metadata", () => {
  for (const permissionMode of ["ask", "skip"] as const) {
    const usage = { ...emptySessionUsage(), permissionMode: "plan" as const };
    const { chat } = read(
      {
        owner: { chatId: "c1" },
        meters: {
          costUsd: null,
          budget: null,
          panePercent: null,
          permissionMode,
        },
      },
      undefined,
      { ...PAGE, usage },
    );
    assert.equal(
      chat.statusBar.items.find((item) => item.kind === "permission")?.text,
      permissionMode === "ask" ? "Ask" : "Skip permissions",
    );
  }
});

test("model or effort sent with attachments is refused and keeps the draft", async () => {
  const calls: unknown[] = [];
  globalThis.fetch = () => {
    calls.push(1);
    return Promise.resolve(new Response("{}", { status: 200 }));
  };
  const { chat } = read();
  const file = { name: "a.txt", mimeType: "text/plain", dataBase64: "YQ==" };
  assert.equal(await chat.onSend("/model opus", [file as never]), false);
  assert.equal(calls.length, 0);
});

test("a typed clear goes through the clear request, not a plain send", async () => {
  const calls: unknown[] = [];
  globalThis.fetch = () => {
    calls.push(1);
    return Promise.resolve(new Response("{}", { status: 200 }));
  };
  const { chat } = read({}, undefined, PAGE, NO_REQUEST);
  assert.equal(await chat.onSend("/clear", []), true);
  assert.equal(calls.length, 0);
});

test("a typed clear with arguments is refused and sends nothing", async () => {
  const calls: unknown[] = [];
  globalThis.fetch = () => {
    calls.push(1);
    return Promise.resolve(new Response("{}", { status: 200 }));
  };
  const { chat } = read({}, undefined, PAGE, NO_REQUEST);
  assert.equal(await chat.onSend("/clear foo", []), false);
  assert.equal(calls.length, 0);
});

test("a typed clear is refused while the composer takes no input", async () => {
  const { chat } = read();
  assert.equal(await chat.onSend("/clear", []), false);
});

test("a stop posts the interrupt, refreshes the stream status and survives a result with no text", async () => {
  const posts: string[] = [];
  globalThis.fetch = (input, init) => {
    posts.push(
      `${init?.method} ${input instanceof Request ? input.url : input.toString()}`,
    );
    return Promise.resolve(
      new Response(JSON.stringify({ stopped: true, restoreText: "hello" })),
    );
  };
  const client = new QueryClient();
  const refreshed: unknown[] = [];
  const invalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = (filters, options) => {
    refreshed.push(filters?.queryKey);
    return invalidate(filters, options);
  };
  const { chat } = read({}, client);
  assert.equal(chat.stop?.pending, false);
  assert.equal(chat.restore, null);
  await chat.stop?.onStop();
  assert.deepEqual(posts, ["POST /api/sessions/card-1/stream/interrupt"]);
  assert.deepEqual(refreshed, [streamKeys.card("card-1")]);
});

test("Working and Stop agree for the shown live tmux turn", () => {
  const card = {
    id: "card-1",
    activeSessionId: SESSION,
    tmuxSession: "dsp-1",
    state: "working",
  } as const;
  const indicators = (over: Partial<Input> = {}) => {
    const { chat } = read({ cardOf: () => card, ...over });
    return { working: chat.working, stop: chat.stop !== null };
  };
  const hidden = { working: false, stop: false };
  assert.deepEqual(indicators(), { working: true, stop: true });
  assert.deepEqual(
    indicators({ cardOf: () => ({ ...card, state: "idle" }) }),
    hidden,
  );
  assert.deepEqual(indicators({ shown: false }), hidden);
  assert.deepEqual(indicators({ sessionId: "older" }), hidden);
  assert.deepEqual(
    indicators({ cardOf: () => ({ ...card, sessionLost: true }) }),
    hidden,
  );
});

test("a hidden stream chat ignores a cached running turn", () => {
  const { chat } = read({ shown: false }, undefined, PAGE, {
    ...ASKING,
    requests: [],
  });
  assert.equal(chat.working, false);
  assert.equal(chat.stop, null);
});

test("a stream request hides Working and terminal ownership hides Stop", () => {
  const { chat } = read();
  assert.equal(chat.working, false);
  assert.notEqual(chat.stop, null);
  const forked = read({
    cardOf: () => ({ ...streamCard, tmuxSession: "dsp-1" }),
  });
  assert.equal(forked.chat.working, true);
  assert.equal(forked.chat.stop, null);
});

test("the stop handler skips only null before updating the composer", () => {
  const source = readFileSync(
    new URL("./use-session-chat.ts", import.meta.url),
    "utf8",
  );
  const handler = source.slice(
    source.indexOf("const text = result.ok ? result.restoreText"),
    source.indexOf("setRestoreState({"),
  );
  assert.match(handler, /if \(text === null\) return;/);
});

test("an install hold keeps the draft and shows the server message", async () => {
  reply(409, {
    error: "update-installing",
    message: "Send again in a minute.",
  });
  let fallback = false;
  const { sent } = await sendOnce({
    sendFailureText: () => {
      fallback = true;
      return "unknown";
    },
  });
  assert.equal(sent, false);
  assert.equal(fallback, false);
});
