import assert from "node:assert/strict";
import { test } from "node:test";
import {
  githubConnectionNotice,
  prFailureText,
  reviewFailureText,
} from "./pr-error-copy.js";

const KNOWN: [string, string][] = [
  ["rejected", "GitHub rejected the token. Reconnect GitHub in Settings."],
  ["no-credential", "GitHub is not connected. Connect it in Settings."],
  ["not-found", "GitHub could not find this pull request."],
  ["no-workspace", "No board repository matches this pull request."],
  [
    "sso-required",
    "GitHub needs you to authorize the token for this organization's SAML single sign-on.",
  ],
  ["rate-limited", "GitHub's rate limit was reached. Try again in a minute."],
  ["refused", "GitHub refused the request."],
  [
    "unreachable",
    "Couldn't reach GitHub. Check your connection and try again.",
  ],
];

test("every known code maps to its sentence", () => {
  for (const [code, text] of KNOWN) assert.equal(prFailureText(code), text);
});

test("an unknown code reads as unreachable", () => {
  assert.equal(prFailureText("teapot"), prFailureText("unreachable"));
});

test("an inherited object key reads as unreachable", () => {
  assert.equal(prFailureText("constructor"), prFailureText("unreachable"));
});

test("a GitHub message is appended to the sentence", () => {
  assert.equal(
    prFailureText("not-found", "Gone"),
    "GitHub could not find this pull request. GitHub said: Gone",
  );
});

test("a single sign-on link replaces the GitHub message", () => {
  assert.equal(
    prFailureText("sso-required", "ignored", "https://sso.example"),
    "GitHub needs you to authorize the token for this organization's SAML single sign-on. Authorize it at https://sso.example",
  );
});

test("a review failure shows the server message, else a sentence for its code", () => {
  assert.equal(
    reviewFailureText({ error: "conflict", message: "The head moved." }),
    "The head moved.",
  );
  assert.equal(
    reviewFailureText({ error: "unreachable" }),
    prFailureText("unreachable"),
  );
  assert.equal(
    reviewFailureText({ error: "conflict" }),
    "The review action failed. Try again.",
  );
});

test("BT-ADV-10: a GitHub refusal names the refusal before GitHub's message", () => {
  assert.equal(
    reviewFailureText({
      error: "refused",
      message: "Resource not accessible by integration",
    }),
    "GitHub refused the request. GitHub said: Resource not accessible by integration",
  );
  assert.equal(
    reviewFailureText({
      error: "not-mergeable",
      message: "Base branch was modified.",
    }),
    "GitHub refused the merge. GitHub said: Base branch was modified.",
  );
  assert.equal(
    reviewFailureText({
      error: "merge-refused",
      message: "Resource not accessible by integration",
    }),
    "GitHub refused the merge. GitHub said: Resource not accessible by integration",
  );
  assert.equal(
    reviewFailureText({
      error: "invalid review",
      message: "The comment is empty.",
    }),
    "The comment is empty.",
  );
});

test("BT-ADV-13: a review failure without a message never shows the raw code", () => {
  assert.equal(
    reviewFailureText({ error: "rate-limited" }),
    prFailureText("rate-limited"),
  );
  assert.equal(
    reviewFailureText({ error: "rejected" }),
    prFailureText("rejected"),
  );
  assert.equal(
    reviewFailureText({ error: "not-found" }),
    prFailureText("not-found"),
  );
  for (const code of [
    "invalid review",
    "unknown-run",
    "dismissed-finding",
    "empty-review",
    "constructor",
  ]) {
    assert.doesNotMatch(reviewFailureText({ error: code }), new RegExp(code));
  }
});

test("BT-07: a rejected or missing GitHub token shows a notice while GitHub is on", () => {
  assert.equal(
    githubConnectionNotice(true, {
      configured: true,
      connected: false,
      error: "rejected",
    }),
    prFailureText("rejected"),
  );
  assert.equal(
    githubConnectionNotice(true, { configured: false, connected: false }),
    prFailureText("no-credential"),
  );
  assert.equal(
    githubConnectionNotice(true, { configured: true, connected: true }),
    null,
  );
  assert.equal(githubConnectionNotice(true, undefined), null);
  assert.equal(
    githubConnectionNotice(false, { configured: true, connected: false }),
    null,
  );
});

test("a clone refusal without a message reads as its own sentence, a message still wins", () => {
  assert.equal(
    reviewFailureText({ error: "clone-choice-needed" }),
    "Several folders hold this repository. Select the workspace folder to review in.",
  );
  assert.equal(
    reviewFailureText({ error: "no-local-clone" }),
    "No workspace folder holds this repository. Select or add the folder that holds it.",
  );
  for (const code of ["unknown-clone", "unknown-extra-repo"]) {
    assert.doesNotMatch(reviewFailureText({ error: code }), /action failed/);
  }
  assert.equal(
    reviewFailureText({
      error: "unknown-extra-repo",
      message: "/w/x is not another repository in a workspace folder.",
    }),
    "/w/x is not another repository in a workspace folder.",
  );
  assert.equal(
    reviewFailureText({ error: "constructor" }),
    "The review action failed. Try again.",
  );
});

test("re-review refusals explain what changed", () => {
  for (const error of [
    "nothing-to-re-review",
    "head-moved",
    "pr-not-open",
    "approve-blocked",
    "stale-run",
    "no-thread-to-reply",
    "playbook-needed",
  ])
    assert.notEqual(
      reviewFailureText({ error }),
      reviewFailureText({ error: "unknown" }),
    );
});
