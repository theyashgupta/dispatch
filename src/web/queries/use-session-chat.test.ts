import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import { boardSnapshotKeys } from "./board-snapshot-queries.js";
import { groupChatEvents, openGroupIds } from "../../shared/chat-groups.js";
import { PERMISSION_MARKER_PREFIX } from "../../shared/marker-key.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test, type TestContext } from "node:test";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { mergeTranscriptDelta } from "../../shared/chat-merge.js";
import { emptySessionUsage } from "../../shared/session-usage.js";
import { activityView, stoppedLabel } from "../../shared/chat-activity.js";
import { TERMINAL_QUESTION_REASON } from "../../shared/composer-state.js";
import type { SessionModelState } from "../../shared/session-model.js";
import { streamActionFailureCopy } from "../../shared/stream-chat.js";
import type { StreamStatus } from "../../shared/stream-session.js";
import type {
  ChatEvent,
  TranscriptPage,
} from "../../shared/transcript-events.js";
import { chatCommandsKeys } from "./chat-commands-queries.js";
import { accountsKeys } from "./accounts-queries.js";
import {
  modelKeys,
  streamKeys,
  streamStatusQueryOptions,
} from "./stream-queries.js";
import type { ChatOwner } from "./transcript-api.js";
import { transcriptActivityKey, transcriptKeys } from "./transcript-queries.js";
import { toast } from "sonner";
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
  format: { unknownCount: 0 },
};

const NO_REQUEST: StreamStatus = { ...ASKING, requests: [] };

const streamCard = {
  id: "card-1",
  activeSessionId: SESSION,
  sessionRuntime: "stream",
} as const;

function chatInput(over: Partial<Input>): Input {
  return {
    onRestore: () => undefined,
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
}

function read(
  over: Partial<Input> = {},
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
  }),
  page: TranscriptPage | null = PAGE,
  status: StreamStatus = ASKING,
  model: SessionModelState = MODEL,
): Output {
  const input = chatInput(over);
  client.setQueryData(streamKeys.status(input.owner, SESSION), status);
  client.setQueryData(modelKeys.session(input.owner, SESSION), model);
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
        onRestore: () => undefined,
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

function reply(status: number, body: unknown): void {
  globalThis.fetch = () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
}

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

test("a chat reopened after acceptance while away has no unsent text", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const owner = { chatId: "c1" };
  const options = streamStatusQueryOptions(owner, SESSION);
  const { chat, status } = read({ owner }, client, PAGE, {
    ...NO_REQUEST,
    unsent: "V",
  });
  const response = deferred<Response>();
  const started = deferred<void>();
  globalThis.fetch = (url) => {
    const path = url instanceof Request ? url.url : url.toString();
    if (path.endsWith("/stream"))
      return Promise.resolve(Response.json(NO_REQUEST));
    assert.ok(path.endsWith("/input"));
    started.resolve();
    return response.promise;
  };
  const observer = new QueryObserver(client, {
    ...options,
    refetchOnMount: false,
  });
  const leave = observer.subscribe(() => {});
  assert.equal(status?.unsent, "V");
  const sent = chat.onSend(status.unsent, []);
  await started.promise;
  leave();
  assert.equal(observer.getCurrentQuery().getObserversCount(), 0);
  response.resolve(Response.json({ result: "confirmed" }));
  assert.equal(await sent, true);
  const reopened = new QueryObserver(client, options);
  assert.equal(reopened.getCurrentResult().data?.unsent, null);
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

function readTurns(
  polls: (StreamStatus | "failed" | undefined)[],
  over: Partial<Input> = {},
  page = QUESTION_PAGE,
  before?: (step: number, client: QueryClient) => void,
  after?: (step: number, chat: Output["chat"]) => void,
): Output[] {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity } },
  });
  const owner = over.owner ?? "card-1";
  client.setQueryData(transcriptKeys.pages(owner, SESSION), {
    pages: [page],
    pageParams: [undefined],
  });
  const input: Input = {
    onRestore: () => undefined,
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
        .find({ queryKey: streamKeys.status(owner, SESSION) })
        ?.setState({ status: "error", errorUpdatedAt: 1_000 + step });
    } else if (poll !== undefined) {
      client.setQueryData(streamKeys.status(owner, SESSION), poll, {
        updatedAt: 1_000 + step,
      });
    }
    before?.(step, client);
    seen[step] = useSessionChat(input);
    after?.(step, seen[step].chat);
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
  for (const { chat, questionOpen } of readTurns([undefined, HELD], input)) {
    assert.equal(questionOpen, true);
    assert.equal(chat.status?.label, "Needs input");
    assert.equal(activityLabel(chat), null);
  }
  assert.equal(
    activityLabel(readTurns([NOT_HELD], input, PAGE)[0].chat),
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
  const { chat, questionOpen } = readTurns([HELD])[0];
  assert.deepEqual(chat.stream?.requests, HELD.requests);
  assert.equal(chat.stream?.answerInTerminal?.readOnly, false);
  assert.equal(chat.stream?.stop, null);
  assert.equal(chat.composer.enabled, false);
  assert.equal(chat.working, false);
  assert.equal(questionOpen, true);
});

test("a terminal question waits for the first status, then shows read only", () => {
  const seen = readTurns([undefined, NOT_HELD]);
  assert.equal(seen[0].chat.stream, null);
  assert.equal(seen[0].chat.composer.enabled, false);
  assert.equal(seen[0].questionOpen, true);
  assert.equal(seen[0].chat.requestOpen, true);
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
  const { stream } = readTurns([undefined, "failed"])[1].chat;
  assert.equal(stream?.answerInTerminal?.readOnly, true);
});

test("an answer to a held terminal question posts to the same request path as a stream chat", async () => {
  const urls: unknown[] = [];
  globalThis.fetch = (url) => {
    urls.push(url);
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  await new Promise<void>((resolve) => {
    readTurns([HELD], { onAnswered: resolve })[0].chat.stream?.onAnswer(
      "hook:t1",
      { choice: "answer", answers: { "Pick a color": "Red" } },
    );
  });
  assert.deepEqual(urls, ["/api/sessions/card-1/stream/requests/hook%3At1"]);
});

test("a status from before the question does not show the read only panel", () => {
  const seen = readTurns([NOT_HELD, HELD]);
  assert.equal(seen[0].chat.stream, null);
  assert.equal(seen[1].chat.stream?.answerInTerminal?.readOnly, false);
});

test("a terminal card at needs input with no question keeps its chat", () => {
  const { chat, questionOpen } = readTurns([NOT_HELD, NOT_HELD], {}, PAGE)[1];
  assert.equal(chat.stream, null);
  assert.deepEqual(chat.composer, { enabled: true });
  assert.equal(questionOpen, false);
});

test("Answer in terminal of a read only question opens the terminal with no request", () => {
  let opened = 0;
  globalThis.fetch = () => assert.fail("no request expected");
  const { chat } = readTurns([undefined, NOT_HELD], {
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
    const { chat } = readTurns([HELD], {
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
  const { chat } = readTurns(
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
  const { chat } = readTurns(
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
  const [loading, held] = readTurns([undefined, PERMISSION], {}, PAGE);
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
    readTurns([PERMISSION], {}, PAGE)[0],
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
    readTurns(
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

test("a stop posts the interrupt and refreshes the stream status", async () => {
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
  const returns: string[][] = [];
  const { chat } = read(
    {
      onRestore: (id, text) => returns.push([id, text]),
    },
    client,
  );
  assert.equal(chat.stop?.pending, false);
  await chat.stop?.onStop();
  assert.deepEqual(returns, [[SESSION, "hello"]]);
  assert.deepEqual(posts, ["POST /api/sessions/card-1/stream/interrupt"]);
  assert.deepEqual(refreshed, [streamKeys.card("card-1")]);
});

test("a Stop reply with null restoreText skips onRestore", async () => {
  reply(200, { stopped: true, restoreText: null });
  let calls = 0;
  const { chat } = read({
    onRestore: () => {
      calls += 1;
    },
  });
  assert.ok(chat.stop);
  await chat.stop.onStop();
  assert.equal(calls, 0);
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
  assert.equal(forked.chat.working, false);
  assert.equal(forked.chat.stop, null);
});

test("the stop handler skips only null before updating the composer", () => {
  const source = readFileSync(
    new URL("./use-session-chat.ts", import.meta.url),
    "utf8",
  );
  const handler = source.slice(
    source.indexOf("const text = result.ok ? result.restoreText"),
    source.indexOf("onRestore(sessionId"),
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

for (const runtime of ["stream", "tmux"] as const) {
  test(`${runtime} shows work from send through thought, tool and text until idle`, async () => {
    reply(200, { result: "confirmed" });
    const owner = runtime === "stream" ? { chatId: "c1" } : "card-1";
    const word = runtime === "stream" ? "Working" : "Pondering";
    const idle: StreamStatus = { ...NO_REQUEST, turn: "idle" };
    let running = false;
    let sent: Promise<boolean> | undefined;
    const rows = readTurns(
      [idle, idle, idle, NO_REQUEST, NO_REQUEST, NO_REQUEST, idle],
      {
        owner,
        cardOf: () =>
          runtime === "stream"
            ? streamCard
            : {
                id: "card-1",
                activeSessionId: SESSION,
                tmuxSession: "dsp-1",
                state: running ? "working" : "idle",
              },
      },
      PAGE,
      (step, client) => {
        running = step >= 3 && step < 6;

        const items =
          step === 2
            ? [{ kind: "status", label: word, thinking: true }]
            : step === 4
              ? [{ kind: "tool", label: "Search" }]
              : [];
        client.setQueryData(
          transcriptActivityKey(owner, SESSION),
          items.length ? { items, at: new Date(0).toISOString() } : null,
        );
        if (step === 5)
          client.setQueryData(transcriptKeys.pages(owner, SESSION), {
            pages: [
              {
                ...PAGE,
                events: [{ id: "a", seq: 1, type: "assistant", text: "Done" }],
              },
            ],
            pageParams: [undefined],
          });
      },
      (step, chat) => {
        if (step === 0) sent = chat.onSend("Check", []);
      },
    );
    assert.equal(await sent, true);
    assert.deepEqual(
      rows.map(({ chat }) => {
        if (!chat.working || activityLabel(chat) !== null) return null;
        const view = activityView(chat.activity, chat.events, 0);
        return [
          view.word,
          view.thinking,
          view.tool?.label,
          chat.events.at(-1)?.type,
        ];
      }),
      [
        null,
        ["Working", false, undefined, undefined],
        [word, true, undefined, undefined],
        ["Working", false, undefined, undefined],
        ["Working", false, "Running Search", undefined],
        ["Working", false, undefined, "assistant"],
        null,
      ],
    );
  });
}

test("a new stream chat shows its active turn before the first status poll", () => {
  const input: Partial<Input> = {
    cardOf: () => ({ ...streamCard, state: "working" }),
  };
  const rows = readTurns([undefined, NOT_HELD], input, PAGE);
  assert.deepEqual(
    rows.map(({ chat }) => chat.working),
    [true, false],
  );
});

for (const kind of ["question", "permission", "plan"] as const) {
  test(`a ${kind} request hides the line until the turn resumes`, async () => {
    const asking = { ...ASKING, requests: [{ ...ASKING.requests[0], kind }] };
    reply(200, { result: "confirmed" });
    const idle: StreamStatus = { ...NO_REQUEST, turn: "idle" };
    let sent: Promise<boolean> | undefined;
    const rows = readTurns(
      [idle, idle, asking, NO_REQUEST, idle],
      { cardOf: () => streamCard },
      PAGE,
      undefined,
      (step, chat) => {
        if (step === 0) sent = chat.onSend("Check", []);
      },
    );
    assert.equal(await sent, true);
    assert.deepEqual(
      rows.map(({ chat }) => chat.working),
      [false, true, false, true, false],
    );
  });
}

for (const state of ["api_error", "stopped", "lost"] as const) {
  test(`a terminal send clears its line at ${state}`, async () => {
    reply(409, { error: "session-state-refused" });
    let changed = false;
    let sent: Promise<boolean> | undefined;
    const rows = readTurns(
      [NOT_HELD, NOT_HELD, NOT_HELD, NOT_HELD],
      {
        cardOf: () => ({
          id: "card-1",
          activeSessionId: SESSION,
          tmuxSession: "dsp-1",
          state: changed ? state : "needs_input",
        }),
      },
      PAGE,
      (step) => {
        changed = step === 2;
      },
      (step, chat) => {
        if (step === 0) sent = chat.onSend("Check", []);
      },
    );
    assert.equal(await sent, false);
    assert.equal(activityLabel(rows[1].chat), null);
    assert.deepEqual(
      rows.map(({ chat }) => chat.working),
      [false, true, false, false],
    );
  });
}

test("a send cannot start a line in a different session", async () => {
  reply(200, { result: "confirmed" });
  const idle: StreamStatus = { ...NO_REQUEST, turn: "idle" };
  let sent: Promise<boolean> | undefined;
  let activeSessionId = SESSION;
  const rows = readTurns(
    [idle, idle, idle, idle],
    { cardOf: () => ({ ...streamCard, activeSessionId }) },
    PAGE,
    (step) => {
      activeSessionId = step === 2 ? "other" : SESSION;
    },
    (step, chat) => {
      if (step === 0) sent = chat.onSend("Check", []);
    },
  );
  assert.equal(await sent, true);
  assert.deepEqual(
    rows.map(({ chat }) => chat.working),
    [false, true, false, false],
  );
});

const idleCard = {
  id: "card-1",
  activeSessionId: SESSION,
  tmuxSession: "dsp-1",
  state: "idle",
} as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function mountChat(
  t: TestContext,
  cardOf: Input["cardOf"],
  {
    autoSend = true,
    permission = false,
    ...over
  }: Partial<Input> & { permission?: boolean; autoSend?: boolean } = {},
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const document = Object.assign(new EventTarget(), {
    visibilityState: "hidden",
  });
  const window = { document, HTMLIFrameElement: class {} };
  Object.assign(globalThis, {
    document,
    window,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  const client = new QueryClient({
    defaultOptions: {
      queries: { gcTime: Infinity, retry: false, refetchOnMount: false },
    },
  });
  const input = chatInput({ cardOf, ...over });
  client.setQueryData(
    streamKeys.status(input.owner, SESSION),
    permission
      ? PERMISSION
      : {
          ...NO_REQUEST,
          turn: "idle",
        },
  );
  client.setQueryData(transcriptKeys.pages(input.owner, SESSION), {
    pages: [permission ? toolPage : PAGE],
    pageParams: [undefined],
  });
  let chat: Output["chat"];
  function Probe() {
    chat = useSessionChat(input).chat;
    return null;
  }
  const render = () =>
    act(() => {
      root.render(
        createElement(QueryClientProvider, { client }, createElement(Probe)),
      );
    });
  t.after(() => {
    act(() => root.unmount());
    client.clear();
  });
  t.after(() => {
    for (const key of ["document", "window", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, key);
  });
  const response = deferred<Response>();
  const refresh = deferred<void>();
  client.invalidateQueries = (filters) =>
    filters?.queryKey?.at(-1) === "stream"
      ? refresh.promise
      : Promise.resolve();
  globalThis.fetch = (url) =>
    (url instanceof Request ? url.url : url.toString()).endsWith("/input")
      ? response.promise
      : Promise.resolve(Response.json({}));
  render();
  let sent: Promise<boolean>;
  if (autoSend && !permission)
    act(() => {
      sent = chat.onSend("Check", []);
    });
  return {
    chat: () => chat,
    client,
    input,
    render,
    reply: (
      status = 200,
      result:
        | string
        | { error: string; reason: string; message: string } = "confirmed",
    ) =>
      act(async () => {
        response.resolve(
          Response.json(typeof result === "string" ? { result } : result, {
            status,
          }),
        );
        assert.equal(await sent, status === 200);
      }),
    refresh: () =>
      act(async () => {
        refresh.resolve();
        await refresh.promise;
      }),
  };
}

test("a parked send shows work while the terminal resumes", async (t) => {
  const parked = {
    id: "card-1",
    activeSessionId: SESSION,
    state: "released",
    claudeSessionId: "saved",
  } as const;
  let resumed = false;
  const view = mountChat(t, () => (resumed ? idleCard : parked));
  assert.equal(view.chat().composer.enabled, true);
  assert.equal(view.chat().working, true);
  act(() => t.mock.timers.tick(5000));
  assert.equal(view.chat().working, true);
  resumed = true;
  const key = transcriptKeys.pages("card-1", SESSION);
  view.client.setQueryData(key, { pages: [toolPage], pageParams: [undefined] });
  view.render();
  assert.equal(view.chat().working, true);
  view.client.setQueryData(key, { pages: [PAGE], pageParams: [undefined] });
  view.render();
  assert.equal(view.chat().working, true);
  await view.reply();
  assert.equal(view.chat().working, true);
});

test("a stream send stays visible when the board changes before the status refresh", async (t) => {
  let state: "idle" | "working" = "idle";
  const view = mountChat(t, () => ({ ...streamCard, state }));
  assert.equal(view.chat().working, true);
  state = "working";
  view.render();
  assert.equal(view.chat().working, true);
  await view.reply();
  assert.equal(view.chat().working, true);
  await view.refresh();
  assert.equal(view.chat().working, false);
});

test("the terminal grace period starts after the send reply", async (t) => {
  const view = mountChat(t, () => idleCard);
  await view.reply();
  act(() => t.mock.timers.tick(2999));
  assert.equal(view.chat().working, true);
  act(() => t.mock.timers.tick(1));
  assert.equal(view.chat().working, false);
});

for (const [status, result] of [
  [409, "refused"],
  [200, "queued"],
] as const) {
  test(`a ${result} send reply clears the line before refresh`, async (t) => {
    const view = mountChat(t, () => streamCard);
    assert.equal(view.chat().working, true);
    await view.reply(status, result);
    assert.equal(view.chat().working, false);
  });
}

for (const observeStart of [true, false]) {
  test(`a new send shows work until the next end when the start is ${observeStart ? "seen" : "missed"}`, async (t) => {
    const old = "2026-01-01T00:00:00.000Z";
    let state: "idle" | "working" = observeStart ? "working" : "idle";
    let turnEndedAt: string | undefined = old;
    const view = mountChat(t, () => ({
      ...idleCard,
      state,
      sessionSummaries: [
        {
          id: SESSION,
          active: true,
          ordinal: 1,
          lost: false,
          createdAt: old,
          updatedAt: old,
          turnEndedAt,
        },
      ],
    }));
    assert.equal(view.chat().working, true);
    await view.reply();
    assert.equal(view.chat().working, true);
    state = "working";
    view.render();
    assert.equal(view.chat().working, true);
    if (observeStart) {
      turnEndedAt = undefined;
      view.render();
      act(() => t.mock.timers.tick(5000));
      assert.equal(view.chat().working, true);
    }
    turnEndedAt = "2026-01-01T00:00:01.000Z";
    view.render();
    assert.equal(view.chat().working, false);
    assert.equal(view.chat().stop, null);
  });
}

const toolPage: TranscriptPage = {
  ...PAGE,
  events: [
    {
      id: "t1",
      seq: 1,
      type: "tool",
      name: "Read",
      summary: "Read a",
      detail: { kind: "read", path: "a" },
      at: "2026-12-18T00:00:00Z",
    },
  ],
};
test("a resumed idle session ignores an old pending tool without a turn end", () => {
  for (const card of [idleCard, { ...streamCard, state: "idle" as const }]) {
    const { chat } = read({ cardOf: () => card }, undefined, toolPage, {
      ...NO_REQUEST,
      turn: "idle",
    });
    assert.equal(chat.working, false);
    assert.equal(chat.stop, null);
  }
});

test("the shared chat follows idle terminal work but excludes inactive sessions and requests", () => {
  const card = {
    ...idleCard,
    sessionSummaries: [
      {
        id: SESSION,
        active: true,
        lost: false,
        ordinal: 1,
        createdAt: "",
        updatedAt: "",
        turnEndedAt: "2026-12-17T00:00:00Z",
      },
    ],
  };
  for (const owner of ["card-1", { chatId: "c" }, { reviewId: "r" }]) {
    const show = (
      change: Partial<ReturnType<Input["cardOf"]>>,
      status = NOT_HELD,
    ) =>
      read(
        { owner, cardOf: () => ({ ...card, ...change }) },
        undefined,
        toolPage,
        status,
      ).chat.working;
    assert.equal(show({}), true);
    assert.equal(show({ sessionLost: true }), false);
    assert.equal(
      show({ paused: { by: "user", at: "", sessionId: SESSION, pids: [] } }),
      false,
    );
    assert.equal(show({ state: "released" }), false);
    assert.equal(show({ column: "needs_input" }, PERMISSION), false);
  }
});
test("dead, paused and released streams ignore running status", () => {
  for (const state of ["paused", "released", "stopped", "lost"] as const)
    assert.equal(
      read(
        { cardOf: () => ({ ...streamCard, state }) },
        undefined,
        toolPage,
        NO_REQUEST,
      ).chat.working,
      false,
    );
  assert.equal(
    read({}, undefined, toolPage, { ...NO_REQUEST, alive: false }).chat.working,
    false,
  );
});

for (const choice of ["allow_once", "deny"] as const) {
  test(`card permission keeps its label until the accepted ${choice} leaves the request list`, async (t) => {
    let lastMarker: string | undefined = PERMISSION_MARKER_PREFIX + "1";
    let turnEndedAt: string | undefined = undefined;
    const view = mountChat(
      t,
      () => ({
        ...idleCard,
        state: "permission_prompt",
        column: "needs_input",
        sessionSummaries: [
          {
            id: SESSION,
            active: true,
            lost: false,
            ordinal: 1,
            createdAt: "",
            updatedAt: "",
            lastMarker,
            turnEndedAt,
          },
        ],
      }),
      { permission: true },
    );
    view.client.setQueryData(transcriptKeys.pages("card-1", SESSION), {
      pages: [PAGE],
      pageParams: [undefined],
    });
    view.render();
    const held = () => {
      assert.equal(view.chat().requestOpen, true);
      assert.equal(view.chat().working, false);
      assert.equal(activityLabel(view.chat()), "Permission prompt");
    };
    held();
    act(() =>
      view.chat().stream?.onAnswer(PERMISSION.requests[0].id, { choice }),
    );
    held();
    await view.refresh();
    lastMarker = undefined;
    view.render();
    held();
    view.client.setQueryData(streamKeys.status("card-1", SESSION), NOT_HELD);
    view.render();
    assert.equal(view.chat().requestOpen, false);
    assert.equal(activityLabel(view.chat()), null);
    assert.equal(view.chat().working, true);
    turnEndedAt = "2026-12-18T01:00:00Z";
    view.render();
    assert.equal(view.chat().working, false);
  });
}

test("a cleared permission marker restores work and a new prompt needs its own answer", () => {
  let lastMarker: string | undefined;
  const rows = readTurns(
    [NOT_HELD, NOT_HELD, NOT_HELD, NOT_HELD],
    {
      cardOf: () => ({
        ...idleCard,
        state: "permission_prompt",
        sessionSummaries: [
          {
            id: SESSION,
            active: true,
            lost: false,
            ordinal: 1,
            createdAt: "",
            updatedAt: "",
            lastMarker,
          },
        ],
      }),
    },
    toolPage,
    (step) => {
      lastMarker =
        step === 1 || step === 3 ? PERMISSION_MARKER_PREFIX + step : undefined;
    },
  );
  assert.deepEqual(
    rows.map(({ chat }) => [chat.working, activityLabel(chat)]),
    [
      [false, "Permission prompt"],
      [false, "Permission prompt"],
      [true, null],
      [false, "Permission prompt"],
    ],
  );
});

test("a terminal permission stays open until the pane reports it gone", () => {
  const terminal = {
    ...PERMISSION,
    requests: [{ ...PERMISSION.requests[0], options: [] }],
  };
  const rows = readTurns(
    [terminal, terminal, NOT_HELD],
    {
      cardOf: () => ({
        ...idleCard,
        state: "permission_prompt",
        column: "needs_input",
      }),
    },
    toolPage,
  );
  assert.deepEqual(
    rows.map(({ chat }) => [chat.working, activityLabel(chat)]),
    [
      [false, "Permission prompt"],
      [false, "Permission prompt"],
      [true, null],
    ],
  );
});

test("a running stream request hides work even when a terminal owns the session", () => {
  const card = { ...streamCard, tmuxSession: "dsp-1" };
  const { chat } = read(
    { cardOf: () => card },
    undefined,
    toolPage,
    PERMISSION,
  );
  assert.equal(chat.working, false);
  assert.equal(chat.stop, null);
});

test("stream chats show a new tool before the running poll and clear stale work at the result", () => {
  const idle = { ...NO_REQUEST, turn: "idle" as const };
  for (const owner of ["card-1", { chatId: "c" }, { reviewId: "r" }]) {
    const rows = readTurns(
      [idle, NO_REQUEST, idle, idle],
      {
        owner,
        cardOf: () => ({
          ...streamCard,
          state: "idle",
          sessionSummaries: [
            {
              id: SESSION,
              active: true,
              lost: false,
              ordinal: 1,
              createdAt: "",
              updatedAt: "",
              turnEndedAt: "2026-12-17T00:00:00Z",
            },
          ],
        }),
      },
      toolPage,
      (step, client) => {
        if (step === 3)
          client.setQueryData(transcriptKeys.pages(owner, SESSION), {
            pages: [
              {
                ...toolPage,
                events: [{ ...toolPage.events[0], id: "second", seq: 2 }],
              },
            ],
            pageParams: [undefined],
          });
      },
    );
    assert.deepEqual(
      rows.map((row) => row.chat.working),
      [true, true, false, true],
    );
  }
});

test("a permission click with a missing request cannot clear the label while the answer is pending", async (t) => {
  const view = mountChat(
    t,
    () => ({ ...idleCard, state: "permission_prompt", column: "needs_input" }),
    { permission: true },
  );
  act(() =>
    view
      .chat()
      .stream?.onAnswer(PERMISSION.requests[0].id, { choice: "allow_once" }),
  );
  view.client.setQueryData(streamKeys.status("card-1", SESSION), NOT_HELD);
  view.render();
  assert.equal(activityLabel(view.chat()), "Permission prompt");
  assert.equal(view.chat().working, false);
  await view.refresh();
  view.render();
  assert.equal(activityLabel(view.chat()), null);
  assert.equal(view.chat().working, true);
});

test("a denied tool cannot restart the line when the card returns to idle", async (t) => {
  let closed = false;
  const view = mountChat(
    t,
    () =>
      closed
        ? idleCard
        : { ...idleCard, state: "permission_prompt", column: "needs_input" },
    { permission: true },
  );
  act(() =>
    view.chat().stream?.onAnswer(PERMISSION.requests[0].id, { choice: "deny" }),
  );
  await view.refresh();
  view.client.setQueryData(streamKeys.status("card-1", SESSION), NOT_HELD);
  closed = true;
  view.render();
  assert.equal(view.chat().working, false);
});

test("an unresolved card prompt cannot enable terminal stop from the transcript alone", () => {
  const { chat } = read(
    { cardOf: () => ({ ...idleCard, state: "permission_prompt" }) },
    undefined,
    toolPage,
    NOT_HELD,
  );
  assert.equal(chat.stop, null);
  assert.equal(activityLabel(chat), "Permission prompt");
});

test("a refused answer cannot dismiss a card permission", async (t) => {
  const view = mountChat(
    t,
    () => ({ ...idleCard, state: "permission_prompt", column: "needs_input" }),
    { permission: true },
  );
  globalThis.fetch = () =>
    Promise.resolve(
      Response.json({ error: "invalid-answer" }, { status: 409 }),
    );
  act(() =>
    view
      .chat()
      .stream?.onAnswer(PERMISSION.requests[0].id, { choice: "allow_once" }),
  );
  await view.refresh();
  view.client.setQueryData(streamKeys.status("card-1", SESSION), NOT_HELD);
  view.render();
  assert.equal(activityLabel(view.chat()), "Permission prompt");
  assert.equal(view.chat().working, false);
});

for (const runtime of ["stream", "terminal"] as const) {
  test(`a denied tool leaves the ${runtime} working line and group open while work continues`, async (t) => {
    let waiting = true;
    const view = mountChat(
      t,
      () => ({
        ...(runtime === "stream" ? streamCard : idleCard),
        state: waiting ? "permission_prompt" : "working",
        column: "needs_input",
      }),
      { permission: true },
    );
    const events: TranscriptPage["events"] = [
      { type: "thinking", id: "thought", seq: 0, text: "Checking" },
      ...toolPage.events,
    ];
    view.client.setQueryData(transcriptKeys.pages("card-1", SESSION), {
      pages: [{ ...toolPage, events }],
      pageParams: [undefined],
    });
    view.render();
    act(() =>
      view
        .chat()
        .stream?.onAnswer(PERMISSION.requests[0].id, { choice: "deny" }),
    );
    await view.refresh();
    view.client.setQueryData(
      streamKeys.status("card-1", SESSION),
      runtime === "stream" ? NO_REQUEST : NOT_HELD,
    );
    if (runtime === "stream") {
      view.render();
      assert.equal(view.chat().working, true);
      assert.equal(activityLabel(view.chat()), null);
    }
    waiting = false;
    view.render();
    const { working, requestOpen } = view.chat();
    assert.equal(working, true);
    assert.equal(requestOpen, false);
    const items = groupChatEvents(events, working);
    assert.ok(openGroupIds(items, working, new Map()).has("thought"));
  });
}

test("a second permission marker keeps the prompt after an accepted answer", async (t) => {
  let marker = PERMISSION_MARKER_PREFIX + "1";
  const view = mountChat(
    t,
    () => ({
      ...idleCard,
      state: "permission_prompt",
      column: "needs_input",
      sessionSummaries: [
        {
          id: SESSION,
          active: true,
          lost: false,
          ordinal: 1,
          createdAt: "",
          updatedAt: "",
          lastMarker: marker,
        },
      ],
    }),
    { permission: true },
  );
  act(() =>
    view
      .chat()
      .stream?.onAnswer(PERMISSION.requests[0].id, { choice: "allow_once" }),
  );
  await view.refresh();
  marker = PERMISSION_MARKER_PREFIX + "2";
  view.render();
  view.client.setQueryData(streamKeys.status("card-1", SESSION), NOT_HELD);
  view.render();
  assert.equal(activityLabel(view.chat()), "Permission prompt");
  assert.equal(view.chat().working, false);
  marker = "";
  view.render();
  assert.equal(view.chat().working, true);
});

test("a missing worktree refusal clears the working line before the stream refresh", async (t) => {
  const reason = "The worktree folder of this chat is gone. Start a new chat.";
  const view = mountChat(t, () => ({ ...streamCard, state: "idle" }), {
    owner: { chatId: "c1" },
    sendFailureText: (failure) => failure.message ?? "failed",
  });
  assert.equal(view.chat().working, true);
  await view.reply(409, { error: "worktree-missing", reason, message: reason });
  assert.equal(view.chat().working, false);
  assert.deepEqual(view.chat().sendFeedback, { text: reason, error: true });
});

test("both chats pass partial answers through the ordinary event list", () => {
  const answer: ChatEvent = {
    type: "assistant",
    id: "live",
    seq: 1,
    text: "hello",
    partial: true,
  };
  for (const owner of ["card-1", { chatId: "c1" }]) {
    const { chat } = read({ owner }, undefined, { ...PAGE, events: [answer] });
    assert.deepEqual(chat.events, [answer]);
  }
});

for (const owner of ["card-1", { chatId: "a" }, { reviewId: "b" }]) {
  test(
    "account move offers only Claude logins for " + JSON.stringify(owner),
    () => {
      const client = new QueryClient();
      client.setQueryData(["providers", "codex", "account"], {
        state: "ready",
        version: null,
      });
      client.setQueryData(accountsKeys.list, {
        accounts: ["default", "team"].map((id) => ({
          id,
          displayName: id,
          usage: { windows: [] },
        })),
      });
      const { chat } = read({ owner }, client);
      assert.deepEqual(
        chat.account?.options.map((o) => o.id),
        ["default", "team"],
      );
      client.clear();
    },
  );
}

function returnedChat(
  t: TestContext,
  status: () => Promise<Response>,
  over: Partial<Input> = {},
  accepted = true,
) {
  const client = new QueryClient();
  t.after(() => client.clear());
  const owner = over.owner ?? { chatId: "c1" };
  const options = streamStatusQueryOptions(owner, SESSION);
  const { chat } = read({ ...over, owner }, client, PAGE, {
    ...NO_REQUEST,
    unsent: "V",
  });
  globalThis.fetch = (url) => {
    const path = url instanceof Request ? url.url : url.toString();
    if (path.endsWith("/stream")) return status();
    assert.ok(path.endsWith("/input"));
    return Promise.resolve(
      accepted
        ? Response.json({ result: "confirmed" })
        : Response.json({ error: "cap-reached" }, { status: 409 }),
    );
  };
  return {
    client,
    options,
    send: () => chat.onSend("V", []),
    unsent: () => client.getQueryData(options.queryKey)?.unsent,
  };
}

test("a late poll cannot restore accepted text", async (t) => {
  const poll = deferred<Response>();
  let reads = 0;
  const view = returnedChat(t, () =>
    ++reads === 1
      ? poll.promise
      : Promise.resolve(Response.json({ ...NO_REQUEST, unsent: "W" })),
  );
  const pending = view.client.fetchQuery(view.options).catch(() => undefined);
  const sent = view.send();
  await new Promise<void>((resolve) => setImmediate(resolve));
  poll.resolve(Response.json({ ...NO_REQUEST, unsent: "V" }));
  await pending;
  assert.equal(await sent, true);
  assert.equal(view.unsent(), "W");
});

test("a failed read leaves the next mount able to recover returned text", async (t) => {
  let reads = 0;
  const view = returnedChat(t, () =>
    Promise.resolve(
      ++reads === 1
        ? Response.json({}, { status: 500 })
        : Response.json({ ...NO_REQUEST, unsent: "W" }),
    ),
  );
  assert.equal(await view.send(), true);
  assert.equal(view.unsent(), null);
  assert.equal(
    view.client.getQueryState(view.options.queryKey)?.isInvalidated,
    true,
  );
  const observer = new QueryObserver(view.client, view.options);
  const leave = observer.subscribe(() => {});
  t.after(leave);
  await observer.getCurrentQuery().promise;
  assert.equal(observer.getCurrentResult().data?.unsent, "W");
});

test("a hung status read releases the send at five seconds and frees the next poll", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const view = returnedChat(t, () =>
    ++reads === 1
      ? deferred<Response>().promise
      : Promise.resolve(Response.json({ ...NO_REQUEST, unsent: "W" })),
  );
  let done = false;
  const sent = view.send().then((ok) => {
    done = ok;
  });
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  await flush();
  t.mock.timers.tick(4999);
  await flush();
  assert.equal(done, false);
  assert.equal(view.unsent(), null);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(done, true);
  await sent;
  const state = view.client.getQueryState(view.options.queryKey);
  assert.equal(state?.fetchStatus, "idle");
  assert.equal(state?.isInvalidated, true);
  assert.equal((await view.client.fetchQuery(view.options)).unsent, "W");
});

test("a card send clears the inactive session and refreshes only the active one", async (t) => {
  let reads = 0;
  const view = returnedChat(
    t,
    () => {
      reads++;
      return Promise.resolve(Response.json({ ...NO_REQUEST, unsent: "W" }));
    },
    { owner: "card-1" },
  );
  const active = streamStatusQueryOptions("card-1", "s2");
  view.client.setQueryData(active.queryKey, NO_REQUEST);
  const observer = new QueryObserver(view.client, {
    ...active,
    refetchOnMount: false,
  });
  t.after(observer.subscribe(() => {}));
  assert.equal(await view.send(), true);
  await observer.getCurrentQuery().promise;
  assert.equal(reads, 1);
  assert.equal(observer.getCurrentResult().data?.unsent, "W");
  const old = view.client.getQueryState(view.options.queryKey);
  assert.equal(old?.data?.unsent, null);
  assert.equal(old?.isInvalidated, true);
  assert.equal(old?.fetchStatus, "idle");
});

test("a refusal immediately refreshes an active chat", async (t) => {
  const view = returnedChat(
    t,
    () => Promise.resolve(Response.json({ ...NO_REQUEST, unsent: "W" })),
    {},
    false,
  );
  const observer = new QueryObserver(view.client, {
    ...view.options,
    refetchOnMount: false,
  });
  t.after(observer.subscribe(() => {}));
  assert.equal(await view.send(), false);
  await observer.getCurrentQuery().promise;
  assert.equal(view.unsent(), "W");
});

for (const terminal of [true, false]) {
  test(`a ${terminal ? "terminal send" : "refusal in an inactive chat"} does no status read`, async (t) => {
    let reads = 0;
    const view = returnedChat(
      t,
      () => {
        reads++;
        return Promise.resolve(Response.json(NO_REQUEST));
      },
      terminal
        ? {
            owner: "card-1",
            cardOf: () => ({
              id: "card-1",
              activeSessionId: SESSION,
              tmuxSession: "dsp-1",
            }),
          }
        : {},
      terminal,
    );
    assert.equal(await view.send(), terminal);
    assert.equal(reads, 0);
    assert.equal(view.unsent(), "V");
  });
}

test("a disabled review reads after acceptance but does not retry a failure on mount", async (t) => {
  let reads = 0;
  const view = returnedChat(
    t,
    () => {
      reads++;
      return Promise.resolve(Response.json({}, { status: 500 }));
    },
    { owner: { reviewId: "r1" } },
  );
  const options = { ...view.options, enabled: false };
  const observer = new QueryObserver(view.client, options);
  const leave = observer.subscribe(() => {});
  assert.equal(await view.send(), true);
  leave();
  assert.equal(reads, 1);
  const reopened = new QueryObserver(view.client, options);
  t.after(reopened.subscribe(() => {}));
  assert.equal(reopened.getCurrentResult().data?.unsent, null);
  assert.equal(reopened.getCurrentResult().fetchStatus, "idle");
  assert.equal(reads, 1);
});

test("card acceptance clears the return while its chat is closed", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const options = streamStatusQueryOptions(streamCard.id, SESSION);
  const { chat } = read({}, client, PAGE, {
    ...NO_REQUEST,
    sessionId: SESSION,
    unsent: "returned",
  });
  const response = deferred<Response>();
  globalThis.fetch = () => response.promise;
  const observer = new QueryObserver(client, {
    ...options,
    refetchOnMount: false,
  });
  const leave = observer.subscribe(() => {});
  const sent = chat.onSend("returned", []);
  leave();
  assert.equal(observer.getCurrentQuery().getObserversCount(), 0);
  response.resolve(Response.json({ result: "confirmed" }));
  assert.equal(await sent, true);
  const reopened = new QueryObserver(client, options);
  assert.equal(reopened.getCurrentResult().data?.unsent, null);
});

test("an enabled card composer lets the server decide when the session id is missing", async () => {
  const bodies: unknown[] = [];
  globalThis.fetch = (_, init) => {
    bodies.push(JSON.parse(init?.body as string));
    return Promise.resolve(Response.json({ result: "confirmed" }));
  };
  const { chat } = read({ sessionId: undefined, cardOf: () => idleCard });
  assert.equal(await chat.onSend("hello", []), true);
  assert.deepEqual(bodies, [{ text: "hello" }]);
});

for (const card of [streamCard, idleCard]) {
  test(
    "only card sends and clears name the displayed session for " +
      ("tmuxSession" in card ? "tmux" : "stream"),
    async () => {
      for (const owner of [{ chatId: "c" }, { reviewId: "r" }, "card-1"]) {
        const bodies: unknown[] = [];
        globalThis.fetch = (url, init) => {
          if (
            (url instanceof Request ? url.url : url.toString()).endsWith(
              "/input",
            )
          )
            bodies.push(JSON.parse(init?.body as string));
          return Promise.resolve(Response.json({ result: "confirmed" }));
        };
        const { chat } = read({ owner, cardOf: () => card }, undefined, PAGE, {
          ...NO_REQUEST,
          turn: "idle",
        });
        assert.equal(await chat.onSend("hello", []), true);
        assert.equal(await chat.onSend("/clear", []), true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        const target = typeof owner === "string" ? { sessionId: SESSION } : {};
        assert.deepEqual(bodies, [
          { text: "hello", ...target },
          { text: "/clear", ...target },
        ]);
      }
    },
  );
}

test("confirming clear keeps the session shown when the dialog opened", async (t) => {
  const view = mountChat(t, () => ({ ...idleCard, state: "working" }), {
    autoSend: false,
  });
  const bodies: unknown[] = [];
  globalThis.fetch = (url, init) => {
    if ((url instanceof Request ? url.url : url.toString()).endsWith("/input"))
      bodies.push(JSON.parse(init?.body as string));
    return Promise.resolve(Response.json({ result: "confirmed" }));
  };
  await act(async () => {
    await view.chat().onSend("/clear", []);
  });
  view.client.setQueryData(transcriptKeys.pages("card-1", "b"), {
    pages: [{ ...PAGE, sessionId: "b" }],
    pageParams: [undefined],
  });
  view.input.sessionId = "b";
  view.input.cardOf = () => ({ ...idleCard, activeSessionId: "b" });
  view.render();
  await act(() => {
    view.chat().clearConfirm?.onConfirm();
    return Promise.resolve();
  });
  assert.deepEqual(bodies, [{ text: "/clear", sessionId: SESSION }]);
});

test("a late refusal keeps returned text with the first session and reports the error", async (t) => {
  const view = mountChat(t, () => streamCard, { autoSend: false });
  assert.equal(view.chat().draftKey, SESSION);
  const key = streamKeys.status("card-1", SESSION);
  view.client.setQueryData(key, {
    ...NO_REQUEST,
    sessionId: SESSION,
    unsent: "returned",
  });
  const response = deferred<Response>();
  globalThis.fetch = (url) =>
    (url instanceof Request ? url.url : url.toString()).endsWith("/input")
      ? response.promise
      : Promise.resolve(Response.json({}));
  let sent!: Promise<boolean>;
  act(() => {
    sent = view.chat().onSend("Check", []);
  });
  view.client.setQueryData(transcriptKeys.pages("card-1", "b"), {
    pages: [{ ...PAGE, sessionId: "b" }],
    pageParams: [undefined],
  });
  view.input.sessionId = "b";
  view.input.cardOf = () => ({ ...streamCard, activeSessionId: "b" });
  view.render();
  await act(async () => {
    response.resolve(
      Response.json({ error: "session-changed" }, { status: 409 }),
    );
    assert.equal(await sent, false);
  });
  assert.equal(view.chat().draftKey, "b");
  assert.equal(view.client.getQueryData<StreamStatus>(key)?.unsent, "returned");
  assert.equal(
    view.chat().sendFeedback?.text,
    "This card changed session. Your text was not sent.",
  );
});

test("card Stop names the session and explains a switch", async (t) => {
  const note = t.mock.method(toast, "error", () => 1);
  let body: unknown;
  globalThis.fetch = (_, init) => {
    body = init?.body;
    return Promise.resolve(
      Response.json({ error: "session-changed" }, { status: 409 }),
    );
  };
  const { chat } = read();
  await chat.stop?.onStop();
  assert.equal(body, JSON.stringify({ sessionId: SESSION }));
  assert.equal(
    note.mock.calls[0].arguments[0],
    "This card changed session. Nothing was stopped.",
  );
});

test("a started chat locks the provider and uses its label during a turn", () => {
  const { chat } = read(
    {
      owner: { chatId: "c" },
      picker: {
        id: "codex",
        catalog: [
          { id: "claude", label: "Claude", state: "ready", models: [] },
          {
            id: "codex",
            label: "Codex",
            state: "ready",
            models: [{ value: "other", label: "Other", efforts: [] }],
          },
        ],
        onOpen: () => {},
      },
    },
    undefined,
    PAGE,
    NO_REQUEST,
    { ...MODEL, options: [{ value: "b", label: "B", efforts: ["fast"] }] },
  );
  assert.equal(chat.model?.selection.providerId, "codex");
  assert.equal(
    chat.model?.providers[0].disabledReason,
    "A started chat stays on its provider",
  );
  assert.match(chat.model?.disabledReason ?? "", /Codex is working/);
  assert.equal(
    chat.model?.providers[1].models[0].optionSets[0].choices[0].value,
    "fast",
  );
});

test("chat effort commands stay local with an empty provider command list", async (t) => {
  const owner = { chatId: "c" };
  const client = new QueryClient();
  client.setQueryData(chatCommandsKeys.list(owner, SESSION), { commands: [] });
  const { chat } = read(
    { owner, picker: { id: "codex", onOpen: () => {} } },
    client,
    PAGE,
    { ...NO_REQUEST, turn: "idle" },
  );
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json({})),
  );
  assert.ok(
    chat.commands.some((c) => c.name === "effort" && c.run === "client"),
  );
  assert.equal(await chat.onSend("/effort missing", []), false);
  assert.equal(fetch.mock.callCount(), 0);
  client.clear();
});

test("a Claude model change remembers the effort without posting another effort turn", async (t) => {
  const applied = deferred<unknown>();
  let body: unknown;
  t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => {
    if (typeof init?.body === "string") body = JSON.parse(init.body);
    return Promise.resolve(Response.json({ result: "applied" }));
  });
  const { chat } = read(
    {
      owner: { chatId: "c" },
      picker: { id: "claude", onOpen: () => {}, onApplied: applied.resolve },
    },
    undefined,
    PAGE,
    { ...NO_REQUEST, turn: "idle" },
    {
      ...MODEL,
      model: "old",
      effort: "high",
      options: [{ value: "next", label: "Next", efforts: ["high"] }],
    },
  );
  assert.ok(chat.model);
  chat.model.onPick({ kind: "model", providerId: "claude", modelId: "next" });
  assert.deepEqual(await applied.promise, { model: "next", effort: "high" });
  assert.deepEqual(body, { model: "next" });
});

test("file search and input mode follow the chat owner", async () => {
  const urls: string[] = [];
  globalThis.fetch = (url) => {
    if (typeof url === "string") urls.push(url);
    return Promise.resolve(Response.json([]));
  };
  const { chat } = read({ owner: { chatId: "one" } });
  assert.equal(chat.runtime, "stream");
  await chat.searchFiles("x", new AbortController().signal);
  assert.deepEqual(urls, ["/api/chats/one/files?q=x"]);
  assert.equal(
    read({ cardOf: () => ({ id: "c", tmuxSession: "dsp" }) }).chat.runtime,
    "tmux",
  );
});

test("a failed commands read settles mention support as unavailable", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  assert.equal(read({}, client).chat.capabilities, undefined);
  await assert.rejects(
    client.fetchQuery({
      queryKey: chatCommandsKeys.list("card-1", SESSION),
      queryFn: () => Promise.reject(new Error("commands unavailable")),
    }),
    /commands unavailable/,
  );
  assert.equal(read({}, client).chat.capabilities?.readsFileMentions, false);
});

test("idle and paused command reads do not hold the composer", () => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  for (const fetchStatus of ["idle", "paused"] as const) {
    client
      .getQueryCache()
      .build(client, { queryKey: chatCommandsKeys.list("card-1", SESSION) })
      .setState({ status: "pending", fetchStatus });
    assert.equal(
      read({ shown: false }, client).chat.capabilities?.readsFileMentions,
      false,
    );
  }
});

for (const outcome of ["idle", "switch", "restart", "timeout", "new run"]) {
  test(`Stop follows the running turn through ${outcome}`, async (t) => {
    const view = mountChat(t, () => streamCard, { autoSend: false });
    const key = streamKeys.status("card-1", SESSION);
    view.client.setQueryData(key, { ...NO_REQUEST, runId: "one" });
    view.render();
    const requests: unknown[] = [];
    t.mock.method(toast, "error", () => 1);
    globalThis.fetch = (_url, init) => {
      if (typeof init?.body === "string") requests.push(JSON.parse(init.body));
      if (outcome === "restart") return Promise.reject(new Error("offline"));
      return Promise.resolve(
        Response.json({ stopped: true, restoreText: null }),
      );
    };
    const stop = view.chat().stop;
    assert.ok(stop);
    assert.equal(stop.onForceStop, undefined);
    await view.refresh();
    await act(async () => {
      await Promise.all([stop.onStop(), stop.onStop()]);
    });
    assert.equal(requests.length, 1);
    assert.equal(view.chat().stop?.pending, outcome !== "restart");
    act(() => t.mock.timers.tick(9999));
    assert.equal(view.chat().stop?.onForceStop, undefined);
    if (outcome === "switch") {
      view.input.sessionId = "other";
      view.input.cardOf = () => ({ ...streamCard, activeSessionId: "other" });
      view.client.setQueryData(
        streamKeys.status("card-1", "other"),
        NO_REQUEST,
      );
    } else if (outcome !== "timeout") {
      view.client.setQueryData(
        key,
        outcome === "new run"
          ? { ...NO_REQUEST, runId: "two" }
          : { ...NO_REQUEST, alive: outcome !== "restart", turn: "idle" },
      );
    }
    view.render();
    act(() => t.mock.timers.tick(1));
    assert.ok(!view.chat().stop?.pending);
    if (outcome === "timeout") {
      const force = view.chat().stop?.onForceStop;
      assert.ok(force);
      await act(async () => {
        await force();
      });
      assert.deepEqual(requests[1], {
        sessionId: SESSION,
        force: true,
        runId: "one",
      });
    } else {
      assert.equal(view.chat().stop?.onForceStop, undefined);
      assert.equal(requests.length, 1);
    }
  });
}

for (const owner of ["card-1", { chatId: "chat" }, { reviewId: "review" }]) {
  const name =
    typeof owner === "string" ? "card" : "chatId" in owner ? "chat" : "review";
  for (const failure of ["refused", "offline", "ineffective"]) {
    test(`${name} returns to Stop immediately when the request is ${failure}`, async (t) => {
      const note = t.mock.method(toast, "error", () => 1);
      const view = mountChat(t, () => streamCard, { owner, autoSend: false });
      const status = { ...NO_REQUEST, agentLabel: "Helper", runId: "one" };
      view.client.setQueryData(streamKeys.status(owner, SESSION), status);
      view.render();
      await view.refresh();
      if (failure === "ineffective")
        globalThis.fetch = (_url, init) =>
          Promise.resolve(
            Response.json(
              init?.method === "POST"
                ? { stopped: false, restoreText: null }
                : status,
            ),
          );
      else if (failure === "refused") reply(409, { error: "session-busy" });
      else globalThis.fetch = () => Promise.reject(new Error("offline"));
      await act(async () => {
        await view.chat().stop?.onStop();
      });
      assert.equal(view.chat().stop?.pending, false);
      assert.equal(
        note.mock.calls[0]?.arguments[0],
        "Could not stop Helper. Try again.",
      );
      act(() => t.mock.timers.tick(10000));
      assert.equal(view.chat().stop?.onForceStop, undefined);
      reply(200, { stopped: true, restoreText: null });
      await act(async () => {
        await view.chat().stop?.onStop();
      });
      assert.equal(view.chat().stop?.pending, true);
    });
  }
}

for (const result of ["same", "idle", "new", "refused", "offline"]) {
  test(`Force stop handles ${result} without hiding a retry or targeting a later run`, async (t) => {
    const note = t.mock.method(toast, "error", () => 1);
    const view = mountChat(t, () => streamCard, { autoSend: false });
    const status = { ...NO_REQUEST, agentLabel: "Helper", runId: "one" };
    view.client.setQueryData(streamKeys.status("card-1", SESSION), status);
    view.render();
    await view.refresh();
    reply(200, { stopped: true, restoreText: null });
    await act(async () => {
      await view.chat().stop?.onStop();
    });
    act(() => t.mock.timers.tick(10000));
    const force = view.chat().stop?.onForceStop;
    assert.ok(force);
    let reads = 0;
    globalThis.fetch = (url, init) => {
      if (init?.method === "POST") {
        if (result === "offline") return Promise.reject(new Error("offline"));
        if (result === "refused")
          return Promise.resolve(
            Response.json({ error: "session-busy" }, { status: 409 }),
          );
        return Promise.resolve(
          Response.json({ stopped: false, restoreText: null }),
        );
      }
      if (
        (url instanceof Request ? url.url : url.toString()).endsWith("/stream")
      )
        reads++;
      return Promise.resolve(
        Response.json({
          ...status,
          runId: result === "new" ? "two" : "one",
          turn: result === "idle" ? "idle" : "running",
        }),
      );
    };
    await act(async () => {
      await force();
    });
    view.render();
    if (result === "idle" || result === "new") {
      assert.equal(reads, 1);
      assert.equal(note.mock.callCount(), 0);
      assert.equal(view.chat().stop?.onForceStop, undefined);
      assert.ok(!view.chat().stop?.pending);
    } else {
      if (result === "same") assert.equal(reads, 1);
      assert.equal(
        note.mock.calls[0]?.arguments[0],
        "Could not stop Helper. Try again.",
      );
      assert.equal(view.chat().stop?.pending, false);
      assert.ok(view.chat().stop?.onForceStop);
    }
  });
}

for (const changed of [false, true]) {
  test(`terminal force refusal checks the refreshed board when the run ${changed ? "changed" : "still runs"}`, async (t) => {
    const note = t.mock.method(toast, "error", () => 1);
    const start = "2026-01-01T00:00:00.000Z";
    const card = {
      ...idleCard,
      sessionSummaries: [
        {
          id: SESSION,
          active: true,
          ordinal: 1,
          lost: false,
          createdAt: start,
          updatedAt: start,
          turnStartedAt: start,
        },
      ],
    };
    const view = mountChat(t, () => card, { autoSend: false });
    await view.refresh();
    reply(200, { stopped: true, restoreText: null });
    await act(async () => {
      await view.chat().stop?.onStop();
    });
    act(() => t.mock.timers.tick(10000));
    const force = view.chat().stop?.onForceStop;
    assert.ok(force);
    let refreshed = false;
    view.client.invalidateQueries = (filters) => {
      if (filters?.queryKey?.[0] === "board-snapshot") {
        refreshed = true;
        view.client.setQueryData(
          boardSnapshotKeys.detail(DEFAULT_BOARD_KEY, 50),
          {
            cards: [
              {
                ...card,
                sessionSummaries: [
                  {
                    ...card.sessionSummaries[0],
                    turnStartedAt: changed ? "2026-01-01T00:00:01.000Z" : start,
                  },
                ],
              },
            ],
          },
        );
      }
      return Promise.resolve();
    };
    reply(200, { stopped: false, restoreText: null });
    await act(async () => {
      await force();
    });
    assert.ok(refreshed);
    assert.equal(note.mock.callCount(), changed ? 0 : 1);
    if (!changed) {
      assert.equal(view.chat().stop?.pending, false);
      assert.ok(view.chat().stop?.onForceStop);
    }
  });
}
