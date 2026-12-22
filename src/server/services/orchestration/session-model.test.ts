import test from "node:test";
import assert from "node:assert/strict";
import type {
  SessionModelChoice,
  SessionModelOption,
} from "../../../shared/session-model.js";
import type { Card, Session } from "../../../shared/types.js";
import { setBoardRepository } from "../../store/board-repository.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import {
  dropUnofferedModel,
  modelTools,
  modelUnavailable,
  sessionModelState,
  setSessionModel,
} from "./session-model.js";

const persisted: SessionModelChoice[] = [];
const launched: unknown[] = [];
const cards = new Map<string, Card>();
setBoardRepository(
  fakeBoardRepository({
    getCard: (id) => cards.get(id),
    setSessionModelChoice: (_id, _sid, choice) => {
      persisted.push(choice as SessionModelChoice);
      return Promise.resolve(true);
    },
    setSessionLaunchModel: (_id, _sid, value) => {
      launched.push(value);
      return Promise.resolve(true);
    },
  }),
);
const lists = new Map<string, SessionModelOption[]>();
modelTools.accountModelList = (id) => lists.get(id);

const streamChoices: SessionModelChoice[] = [];
modelTools.setStreamModel = (_c, _s, choice) => {
  streamChoices.push(choice);
  return Promise.resolve();
};
let busy = false;
modelTools.streamBusy = () => busy;
let live: ReturnType<typeof modelTools.streamModelState>;
modelTools.streamModelState = () => live;

const CLI = [
  { value: "claude-haiku-5-5", label: "Haiku 5.5", efforts: ["low"] },
];

function card(session: Partial<Session>, extra: Partial<Card> = {}): Card {
  return {
    id: `C-${Math.random()}`,
    activeSessionId: "s1",
    sessions: [{ id: "s1", ...session }],
    ...extra,
  } as unknown as Card;
}

const terminal = (session: Partial<Session> = {}, extra: Partial<Card> = {}) =>
  card({ tmuxSession: "dsp-C", state: "idle", ...session }, extra);
const stream = (session: Partial<Session> = {}, extra: Partial<Card> = {}) =>
  card({ runtime: "stream", ...session }, extra);

async function refusedWith(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (err: { code?: string }) => err.code === code);
}

void test("the state reads the live child first, then the stored choice, then the meter", () => {
  live = { models: CLI, model: "claude-haiku-5-5", effort: "low" };
  assert.deepEqual(sessionModelState(stream()), {
    model: "claude-haiku-5-5",
    effort: "low",
    options: CLI,
    source: "cli",
    busy: false,
  });
  live = { models: null, model: null, effort: null };
  const cold = sessionModelState(
    stream({ modelChoice: { model: "claude-opus-5-5" }, model: "meter" }),
  );
  assert.equal(cold.model, "claude-opus-5-5");
  assert.equal(cold.source, "settings");
  assert.ok(cold.options.length > 0);
  live = undefined;
  assert.equal(sessionModelState(terminal({ model: "meter" })).model, "meter");
  assert.equal(sessionModelState(terminal({ state: "working" })).busy, true);
  busy = true;
  assert.equal(sessionModelState(stream()).busy, true);
  busy = false;
  assert.deepEqual(sessionModelState({ id: "C-none" } as Card).model, null);
});

void test("a stopped terminal session left in working is not busy", () => {
  live = undefined;
  const working = { state: "working" as const };
  assert.equal(sessionModelState(terminal(working)).busy, true);
  assert.equal(
    sessionModelState(terminal(working, { sessionLost: true })).busy,
    false,
  );
  assert.equal(
    sessionModelState(terminal({ ...working, tmuxSession: undefined })).busy,
    false,
  );
});

void test("a terminal session shows the model and effort it was launched with", () => {
  live = undefined;
  const launched = { model: "claude-sonnet-5-5", effort: "high" };
  const state = sessionModelState(
    terminal({ launchModel: launched, model: "Sonnet 5.5" }),
  );
  assert.equal(state.model, "claude-sonnet-5-5");
  assert.equal(state.effort, "high");
  const chosen = sessionModelState(
    terminal({ launchModel: launched, modelChoice: { effort: "low" } }),
  );
  assert.equal(chosen.model, "claude-sonnet-5-5");
  assert.equal(chosen.effort, "low");
});

void test("a stream session applies the choice through the stream", async () => {
  streamChoices.length = 0;
  live = { models: CLI, model: null, effort: null };
  assert.equal(
    await setSessionModel(stream(), {
      model: "claude-haiku-5-5",
      effort: "low",
    }),
    "applied",
  );
  assert.deepEqual(streamChoices, [
    { model: "claude-haiku-5-5", effort: "low" },
  ]);
  await refusedWith(
    setSessionModel(stream(), { model: "claude-opus-5-5" }),
    "invalid-model",
  );
  await refusedWith(
    setSessionModel(stream({}, { sessionLost: true }), { effort: "low" }),
    "no-live-session",
  );
  await refusedWith(
    setSessionModel(stream({}, { paused: {} as Card["paused"] }), {
      effort: "low",
    }),
    "session-state-refused",
  );
  live = undefined;
});

void test("a terminal choice is stored for the next launch and answers saved", async () => {
  for (const choice of [
    { model: "claude-sonnet-5-5" },
    { effort: "high" },
    { model: "claude-sonnet-5-5", effort: "low" },
  ] as SessionModelChoice[]) {
    persisted.length = 0;
    streamChoices.length = 0;
    assert.equal(await setSessionModel(terminal(), choice), "saved");
    assert.deepEqual(persisted, [choice]);
    assert.deepEqual(streamChoices, []);
  }
  await refusedWith(
    setSessionModel(terminal(), { model: "claude-not-listed" }),
    "invalid-model",
  );
});

void test("a terminal session is refused while working, in a keyless state, paused or without a pane", async () => {
  persisted.length = 0;
  await refusedWith(
    setSessionModel(terminal({ state: "working" }), { effort: "low" }),
    "turn-running",
  );
  for (const state of [
    "permission_prompt",
    "usage_limit_wait",
    "shell_prompt",
  ] as const) {
    await refusedWith(
      setSessionModel(terminal({ state }), { effort: "low" }),
      "session-state-refused",
    );
  }
  await refusedWith(
    setSessionModel(terminal({}, { paused: {} as Card["paused"] }), {
      effort: "low",
    }),
    "session-state-refused",
  );
  await refusedWith(
    setSessionModel(card({}), { effort: "low" }),
    "no-live-session",
  );
  await refusedWith(
    setSessionModel({ id: "C-x" } as Card, { effort: "low" }),
    "no-live-session",
  );
  assert.deepEqual(persisted, []);
});

const OPUS = [
  { value: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "high"] },
];

void test("with no live child the state offers the list a child on the session's account reported", () => {
  live = undefined;
  lists.set("acct-a", CLI);
  const onA = { claudeAccountId: "acct-a" };
  assert.deepEqual(
    [
      sessionModelState(stream(onA)).options,
      sessionModelState(stream(onA)).source,
    ],
    [CLI, "cli"],
  );
  assert.deepEqual(
    [
      sessionModelState(terminal(onA)).options,
      sessionModelState(terminal(onA)).source,
    ],
    [CLI, "cli"],
  );
  assert.equal(
    sessionModelState(stream({ claudeAccountId: "acct-b" })).source,
    "settings",
  );
  live = { models: OPUS, model: null, effort: null };
  assert.deepEqual(sessionModelState(stream(onA)).options, OPUS);
  live = undefined;
  lists.clear();
});

void test("a move to an account that lacks the stored model clears it, keeps the effort, and notes it until the next pick", async () => {
  live = undefined;
  lists.set("acct-a", CLI);
  lists.set("acct-b", OPUS);
  const c = terminal({
    claudeAccountId: "acct-a",
    modelChoice: { model: "claude-haiku-5-5", effort: "low" },
    launchModel: { model: "claude-haiku-5-5", effort: "low" },
  });
  cards.set(c.id, c);
  persisted.length = 0;
  launched.length = 0;

  await dropUnofferedModel(c.id, "s1", "acct-b", "Work");

  assert.deepEqual(persisted, [{ model: undefined }]);
  assert.deepEqual(launched, [{ model: undefined, effort: "low" }]);
  assert.equal(
    sessionModelState(c).note,
    "Haiku 5.5 is not on Work. This session uses the default model of the account.",
  );
  assert.equal(await setSessionModel(c, { effort: "high" }), "saved");
  assert.equal("note" in sessionModelState(c), false);
  lists.clear();
});

void test("an unknown target list or a model the target offers keeps the choice and adds no note", async () => {
  lists.set("acct-b", OPUS);
  const c = terminal({ modelChoice: { model: "claude-opus-5-5" } });
  cards.set(c.id, c);
  persisted.length = 0;
  await dropUnofferedModel(c.id, "s1", "acct-unknown", "Other");
  await dropUnofferedModel(c.id, "s1", "acct-b", "Work");
  await dropUnofferedModel("C-missing", "s1", "acct-b", "Work");
  assert.deepEqual(persisted, []);
  assert.equal("note" in sessionModelState(c), false);
  lists.clear();
});

void test("a launch model the target lacks is cleared when no choice is stored, and a later move that keeps the model clears the note", async () => {
  live = undefined;
  lists.set("acct-b", OPUS);
  lists.set("acct-c", CLI);
  const c = terminal({
    claudeAccountId: "acct-a",
    launchModel: { model: "claude-haiku-5-5", effort: "low" },
  });
  cards.set(c.id, c);
  persisted.length = 0;
  launched.length = 0;

  await dropUnofferedModel(c.id, "s1", "acct-b", "Work");

  assert.deepEqual(persisted, []);
  assert.deepEqual(launched, [{ model: undefined, effort: "low" }]);
  assert.match(sessionModelState(c).note ?? "", /is not on Work\./);
  await dropUnofferedModel(c.id, "s1", "acct-c", "Side");
  assert.equal("note" in sessionModelState(c), false);
  lists.clear();
});

void test("a proposed account can exclude a model without changing the stored choice", () => {
  lists.set("limited", []);
  assert.equal(modelUnavailable("limited", "custom"), true);
  assert.equal(modelUnavailable("unknown", "custom"), false);
});

void test("a terminal resume fills missing choices from the last launch", async () => {
  const { terminalLaunchModel } = await import("./session-model.js");
  const launchModel = { model: "claude-sonnet-5-5", effort: "medium" };
  const session = terminal({ launchModel }).sessions![0];
  assert.deepEqual(terminalLaunchModel(session), launchModel);
  session.modelChoice = { effort: "high" };
  assert.deepEqual(terminalLaunchModel(session), {
    ...launchModel,
    effort: "high",
  });
  session.modelChoice = { model: "claude-opus-5-5" };
  assert.deepEqual(terminalLaunchModel(session), {
    model: "claude-opus-5-5",
    effort: "medium",
  });
});

void test("a padded pane uses only the session account's exact model label", async () => {
  const { rememberTerminalModel } = await import("./session-model.js");
  lists.set("account-pane", CLI);
  const c = terminal({ claudeAccountId: "account-pane" });
  const session = c.sessions![0];
  const before = launched.length;
  const pane = (label: string) =>
    "❯ \n  " + label + " · low  │  ░░░░░░░░░░  warming up" + "\n".repeat(12);
  await rememberTerminalModel(c.id, session, pane("Opus 5.5"));
  assert.equal(launched.length, before);
  await rememberTerminalModel(c.id, session, pane("Haiku 5.5"));
  assert.deepEqual(launched.slice(before), [
    { model: "claude-haiku-5-5", effort: "low" },
  ]);
});

void test("a model without a visible effort updates only the stale composer model", async () => {
  const { rememberTerminalModel } = await import("./session-model.js");
  const c = terminal({
    launchModel: { model: "claude-opus-5-5", effort: "medium" },
    modelChoice: { model: "claude-sonnet-5-5", effort: "high" },
  });
  const before = persisted.length;
  await rememberTerminalModel(
    c.id,
    c.sessions![0],
    "❯ \n  Opus 5.5  │  ░░░░░░░░░░  warming up",
  );
  assert.deepEqual(persisted.slice(before), [{ model: "claude-opus-5-5" }]);
});

void test("the card model list rejects an unknown provider", async () => {
  const { UnknownProviderError } =
    await import("../../modules/providers/index.js");
  assert.throws(
    () =>
      sessionModelState(
        terminal({ provider: "missing", claudeAccountId: "unknown" }),
      ),
    UnknownProviderError,
  );
});
