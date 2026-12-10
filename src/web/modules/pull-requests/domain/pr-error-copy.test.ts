import assert from "node:assert/strict";
import { test } from "node:test";
import { prFailureText, reviewFailureText } from "./pr-error-copy.js";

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
    "The review action failed: conflict.",
  );
});

test("a clone refusal without a message reads as its own sentence, a message still wins", () => {
  assert.equal(
    reviewFailureText({ error: "clone-choice-needed" }),
    "Several folders on this Mac hold this repository. Choose the local clone to review in.",
  );
  assert.equal(
    reviewFailureText({ error: "no-local-clone" }),
    "No folder on this Mac holds this repository. Connect a local clone first.",
  );
  for (const code of [
    "unknown-clone",
    "unknown-extra-repo",
    "clone-not-this-repository",
    "not-a-repository",
  ]) {
    assert.doesNotMatch(reviewFailureText({ error: code }), /action failed/);
  }
  assert.equal(
    reviewFailureText({
      error: "clone-not-this-repository",
      message: "/w/x has origin acme/other.",
    }),
    "/w/x has origin acme/other.",
  );
  assert.equal(
    reviewFailureText({ error: "constructor" }),
    "The review action failed: constructor.",
  );
});
