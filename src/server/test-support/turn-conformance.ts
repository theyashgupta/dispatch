import assert from "node:assert/strict";
import test from "node:test";
import type {
  ProviderSession,
  TurnEvent,
  TurnOptions,
} from "../modules/providers/index.js";

export function isTurnEvent(
  e: TurnEvent,
): e is Extract<TurnEvent, { type: "turn.started" | "turn.ended" }> {
  return ["turn.started", "turn.ended"].includes(e.type);
}

export function assertTurnRules(
  events: readonly TurnEvent[],
  sent: readonly string[],
  sessionId = "dispatch",
) {
  const seen = new Set<string>();
  const chats: string[] = [];
  let open: string | undefined;
  for (const [seq, event] of events.entries()) {
    assert.equal(event.seq, seq);
    assert.equal(event.sessionId, sessionId);
    assert.equal(new Date(event.at).toISOString(), event.at);
    if (!isTurnEvent(event)) continue;
    assert.ok(event.turnId);
    if (event.type === "turn.started") {
      assert.equal(open, undefined);
      assert.ok(!seen.has(event.turnId));
      seen.add(event.turnId);
      open = event.turnId;
      if (event.source === "chat") chats.push(open);
    } else {
      assert.equal(event.type, "turn.ended");
      assert.equal(event.turnId, open);
      open = undefined;
      if (event.status === "failed") {
        assert.ok(event.failure);
        assert.ok(
          [
            "limit",
            "auth",
            "context",
            "busy",
            "policy",
            "transport",
            "sandbox",
            "other",
          ].includes(event.failure.kind),
        );
      } else {
        assert.equal(event.failure, undefined);
      }
    }
  }
  assert.equal(open, undefined);
  assert.deepEqual(chats, sent);
}

interface Harness {
  sessionId: string;
  session: ProviderSession;
  turn: TurnOptions;
  partial(text: string): void;
  ok(): void;
  error(code?: string): void;
  limit(): void;
  start(): void;
  exit(): Promise<void>;
  spawnError(): Promise<void>;
}

export function turnConformance(
  provider: string,
  spendCapCode: string,
  open: (onEvent: (event: TurnEvent) => void) => Promise<Harness>,
  allowSession = false,
) {
  function check(
    name: string,
    expected: string[],
    run: (driver: Harness & { send(): Promise<void> }) => Promise<void>,
  ) {
    void test(`${provider} turns: ${name}`, async (t) => {
      const events: TurnEvent[] = [];
      const sent: string[] = [];
      const driver = await open((event) => events.push(event));
      const { session, turn } = driver;
      async function send() {
        const { turnId } = await session.send("hello", turn);
        sent.push(turnId);
        assert.equal(events.at(-1)?.turnId, turnId);
        assert.equal(events.at(-1)?.type, "turn.started");
      }
      function turnEvents() {
        if (expected.includes("auto")) return events.filter(isTurnEvent);
        const turns = allowSession
          ? events.filter((e) => e.type !== "session")
          : events;
        assert.ok(turns.every(isTurnEvent));
        return turns;
      }
      t.after(async () => {
        await session.close();
        assertTurnRules(events, sent, driver.sessionId);
        assert.equal(turnEvents().length, expected.length);
      });
      await run(Object.assign(driver, { send }));
      const actual = turnEvents().map((event) => {
        if (event.type === "turn.started") return event.source;
        if (event.status !== "failed") return event.status;
        const failure = event.failure;
        assert.ok(failure);
        if (failure.kind === "limit") {
          assert.equal(failure.retry, "at");
          assert.equal(failure.retryAt, undefined);
        } else if (failure.kind === "transport") {
          assert.equal(failure.retry, "now");
        } else {
          assert.equal(
            failure.retry,
            failure.code === spendCapCode ? "no" : "now",
          );
          return failure.kind + " " + failure.code;
        }
        return failure.kind;
      });
      assert.deepEqual(actual, expected);
    });
  }

  const done = ["chat", "completed"];
  const cancelled = ["chat", "cancelled"];
  const failed = ["chat", "other failure"];
  check("success", done, async (d) => {
    await d.send();
    d.ok();
  });
  for (const cancel of [true, false]) {
    check(
      `partial text survives ${cancel ? "cancel" : "failure"}`,
      cancel ? cancelled : failed,
      async (d) => {
        await d.send();
        d.partial("unfinished");
        if (cancel) await d.session.cancel();
        d.error();
        const { events } = await d.session.history();
        assert.ok(
          events.some((e) => e.type === "assistant" && e.text === "unfinished"),
        );
      },
    );
  }
  check("success after cancel", done, async (d) => {
    await d.send();
    await d.session.cancel();
    d.ok();
  });
  check("cancel between turns", [...done, ...failed], async (d) => {
    await d.send();
    d.ok();
    await d.session.cancel();
    await d.send();
    d.error();
  });
  check("exit during turn", ["chat", "transport"], async (d) => {
    await d.send();
    await d.exit();
  });
  check("exit after cancel", cancelled, async (d) => {
    await d.send();
    await d.session.cancel();
    await d.exit();
  });
  check("exit between turns", done, async (d) => {
    await d.send();
    d.ok();
    await d.exit();
  });
  check("send after exit", [], async (d) => {
    await d.exit();
    await assert.rejects(d.session.send("late", d.turn));
  });
  check("spawn error after write", ["chat", "transport"], async (d) => {
    await d.send();
    await d.spawnError();
  });
  check("limit error", ["chat", "limit"], async (d) => {
    await d.send();
    d.limit();
    d.error();
  });
  check("success clears limit", [...done, ...failed], async (d) => {
    await d.send();
    d.limit();
    d.ok();
    await d.send();
    d.error();
  });
  check("late result after close", cancelled, async (d) => {
    await d.send();
    await d.session.close();
    d.ok();
  });
  check("unmatched result", ["auto", "completed"], async (d) => {
    d.ok();
    await d.exit();
  });
  check("automatic turn", ["auto", "completed"], async (d) => {
    d.start();
    d.ok();
    await d.exit();
  });
  check("cancel and exit in one tick", cancelled, async (d) => {
    await d.send();
    await Promise.all([d.session.cancel(), d.exit()]);
  });
  check("close before result in one tick", cancelled, async (d) => {
    await d.send();
    const closing = d.session.close();
    d.ok();
    await closing;
  });
  check("result before close in one tick", done, async (d) => {
    await d.send();
    d.ok();
    await d.session.close();
  });
  check("spend cap", ["chat", "other " + spendCapCode], async (d) => {
    await d.send();
    d.error(spendCapCode);
  });
}
