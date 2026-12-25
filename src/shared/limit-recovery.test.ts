import test from "node:test";
import assert from "node:assert/strict";
import { nextRecovery, type LimitRecovery } from "./limit-recovery.js";

const now = Date.parse("2026-10-01T12:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60000).toISOString();

test("only a future reset offers scheduling and it starts off", () => {
  for (const value of [undefined, "invalid", at(-1), at(0)])
    assert.equal(nextRecovery(value, now), undefined);
  assert.deepEqual(nextRecovery(at(1), now), {
    resetAt: at(1),
    autoResume: false,
  });
});

test("a refused continuation backs off three times then stops", () => {
  let previous: LimitRecovery = { resetAt: at(0), autoResume: true };
  let elapsed = 0;
  for (const [index, delay] of [2, 5, 15].entries()) {
    const next = nextRecovery(
      index === 2 ? undefined : at(0),
      now + elapsed * 60000,
      previous,
    );
    elapsed += delay;
    assert.deepEqual(next, {
      resetAt: at(elapsed),
      retries: index + 1,
      autoResume: true,
    });
    assert.ok(next);
    previous = next;
  }
  assert.deepEqual(nextRecovery(at(-1), now + elapsed * 60000, previous), {
    ...previous,
    autoResume: false,
  });
});

test("a later window keeps the opt in and starts a new retry sequence", () => {
  assert.deepEqual(
    nextRecovery(at(60), now, { resetAt: at(0), autoResume: true, retries: 2 }),
    { resetAt: at(60), autoResume: true, retries: 0 },
  );
});
