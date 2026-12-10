import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrDetail } from "../../../../shared/types.js";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  briefingContext,
  checksSummary,
  prGone,
  prHeaderLine,
} from "./pr-detail-state.js";
import type { PrReviewSession } from "../../../../shared/pr-review.js";

const row = { repo: "acme/api", number: 12, author: "ana" } as PrRow;

test("the header line names repo, number, author, branches and the short head", () => {
  const detail = {
    author: "ana",
    base: "main",
    head: "fix/retry",
    headSha: "a1b2c3d4e5f6",
  } as PrDetail;
  assert.equal(
    prHeaderLine(row, detail),
    "acme/api #12 · ana · main ← fix/retry · head a1b2c3d",
  );
});

test("the header line before the detail loads has repo, number and author", () => {
  assert.equal(prHeaderLine(row, null), "acme/api #12 · ana");
});

test("checks summarise by state with the worst tone", () => {
  const check = (state: "pass" | "fail" | "pending") => ({
    name: state,
    state,
  });
  assert.deepEqual(checksSummary([]), { text: "None", tone: "neutral" });
  assert.deepEqual(checksSummary([check("pass"), check("pass")]), {
    text: "2 passed",
    tone: "success",
  });
  assert.deepEqual(checksSummary([check("pass"), check("pending")]), {
    text: "1 pending, 1 passed",
    tone: "warning",
  });
  assert.deepEqual(
    checksSummary([check("pending"), check("fail"), check("pass")]),
    { text: "1 failing, 1 pending, 1 passed", tone: "danger" },
  );
});

test("the strip line says whose pull request it is and how old", () => {
  const asked = { ...row, reviewRequestedFromMe: true } as PrRow;
  assert.equal(
    briefingContext(asked, false, "3h ago"),
    "Review requested from you, opened by ana 3h ago",
  );
  assert.equal(
    briefingContext(row, true, "3h ago"),
    "Your pull request, opened 3h ago",
  );
  assert.equal(briefingContext(row, false, "2d ago"), "Opened by ana 2d ago");
  assert.equal(briefingContext({ ...row, author: "" }, false, ""), "Opened");
});

test("the loaded detail says merged or closed; the session counts only before the detail loads", () => {
  const detail = (state: PrDetail["state"]) => ({ state }) as PrDetail;
  const stopped = (stoppedReason: PrReviewSession["stoppedReason"]) =>
    ({ stoppedReason }) as PrReviewSession;
  assert.equal(prGone(detail("merged"), undefined), "merged");
  assert.equal(prGone(detail("closed"), stopped("user")), "closed");
  assert.equal(
    prGone(detail("open"), stopped("closed")),
    null,
    "a reopened pull request is open again",
  );
  assert.equal(prGone(null, stopped("merged")), "merged");
  assert.equal(prGone(null, stopped("lost")), null);
  assert.equal(prGone(null, undefined), null);
});
