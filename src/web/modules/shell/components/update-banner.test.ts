import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  UpdateRunResult,
  UpdateStatus,
} from "../../../../shared/types.js";
import { UpdateBanner } from "./UpdateBanner.js";

/** Returns the text of static markup with the apostrophe entity decoded. */
function textOf(html: string): string {
  let text = "";
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag) text += char;
  }
  return text.replaceAll("&#x27;", "'");
}

function status(extra: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    updateAvailable: true,
    current: "1.0.0",
    latest: "1.2.0",
    installMode: "global",
    ...extra,
  };
}

function render(
  props: {
    mode?: "tell" | "idle" | "off";
    status?: UpdateStatus | null;
    dismissedVersion?: string | null;
    pending?: boolean;
    result?: UpdateRunResult;
    failed?: boolean;
  } = {},
): string {
  return renderToStaticMarkup(
    createElement(UpdateBanner, {
      status: status(),
      dismissedVersion: null,
      onDismiss: () => {},
      onRunUpdate: () => {},
      pending: false,
      result: undefined,
      failed: false,
      ...props,
    }),
  );
}

void test("no status and no available update render nothing", () => {
  assert.equal(render({ status: null }), "");
  assert.equal(render({ status: status({ updateAvailable: false }) }), "");
  assert.equal(render({ status: status({ latest: null }) }), "");
});

void test("a dismissed version renders nothing while idle", () => {
  assert.equal(render({ dismissedVersion: "1.2.0" }), "");
  assert.notEqual(render({ dismissedVersion: "1.1.0" }), "");
});

void test("an available global update offers Run update and a dismiss button", () => {
  const html = render();
  assert.match(textOf(html), /Update available: v1\.2\.0/);
  assert.match(textOf(html), /Run update/);
  assert.match(html, /aria-label="Dismiss update notice"/);
  assert.doesNotMatch(html, /Couldn't|Couldn&#x27;t/);
});

void test("an npx install shows the command and a copy button, with no Run update", () => {
  const html = render({ status: status({ installMode: "npx" }) });
  assert.match(
    textOf(html),
    /Update available: v1\.2\.0\. Run:npx @theyashgupta\/dispatch@latest/,
  );
  assert.match(html, /aria-label="Copy update command"/);
  assert.doesNotMatch(textOf(html), /Run update/);
});

void test("a dev checkout says to pull and has no Run update", () => {
  const html = render({ status: status({ installMode: "local" }) });
  assert.match(
    textOf(html),
    /Update available: v1\.2\.0\. This is a dev checkout\. Pull the latest changes to update\./,
  );
  assert.doesNotMatch(textOf(html), /Run update/);
});

void test("a running update shows the progress copy, a busy disabled button and no dismiss", () => {
  const html = render({ pending: true });
  assert.match(textOf(html), /Running update…/);
  assert.match(textOf(html), /Run update/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /disabled=""/);
  assert.doesNotMatch(html, /Dismiss update notice/);
});

void test("a successful update shows the version and no Run update", () => {
  const html = render({ result: { ok: true, version: "1.2.0" } });
  assert.equal(textOf(html), "Updated to v1.2.0. Restart dispatch to use it");
  assert.doesNotMatch(html, /<button/);
});

function assertRetry(html: string, to: string, from: string) {
  assert.ok(
    textOf(html).includes(
      `Couldn't install v${to}. Dispatch stays on v${from}. Select Run update to try again.`,
    ),
  );
  assert.match(
    html,
    /<button[^>]*data-variant="primary"[^>]*>Run update<\/button>/,
  );
  assert.match(html, /aria-label="Dismiss update notice"/);
  assert.equal(html.match(/<button /g)?.length, 2);
  assert.doesNotMatch(html, /npm|font-mono|@theyashgupta|Waiting for idle/);
}

test("a failed manual update offers a retry without a shell command", () => {
  for (const command of ["sudo npm i -g dispatch", ""]) {
    assertRetry(render({ result: { ok: false, command } }), "1.2.0", "1.0.0");
  }
});

test("a thrown update error can be retried or dismissed", () => {
  assertRetry(render({ failed: true }), "1.2.0", "1.0.0");
  assert.equal(render({ failed: true, dismissedVersion: "1.2.0" }), "");
});

test("off hides updates and idle explains the wait", () => {
  assert.equal(render({ mode: "off" }), "");
  assert.match(render({ mode: "idle" }), /Waiting for idle sessions/);
});
test("the release name truncates and links to notes", () => {
  const summary = "Long ".repeat(100);
  const html = render({
    status: status({ summary, notesUrl: "https://example.test/notes" }),
  });
  assert.ok(html.includes(summary));
  assert.match(html, /truncate/);
  assert.match(html, /href="https:\/\/example.test\/notes"/);
  assert.match(html, /rel="noreferrer"/);
});
test("a failed automatic install keeps release notes in the version row and offers one retry", () => {
  const failed = status({
    current: "4.18.0",
    latest: "4.19.0",
    summary: "Answer questions directly in your chat",
    notesUrl: "https://example.test/releases",
    lastAuto: {
      ok: false,
      from: "4.18.0",
      to: "4.19.0",
      error: "install-failed",
      at: "today",
    },
  });
  const html = render({ mode: "idle", status: failed });
  assertRetry(html, "4.19.0", "4.18.0");
  const dismissIcon = html.match(
    /aria-label="Dismiss update notice"[^>]*><svg[^>]*>/,
  )?.[0];
  assert.ok(dismissIcon);
  assert.match(dismissIcon, / max-xs:size-6\b/);
  assert.match(dismissIcon, / max-xs:text-foreground\b/);
  assert.match(dismissIcon, / size-4\b/);
  assert.match(html, /<a [^>]*>Release notes<\/a>/);
  assert.equal(
    render({ mode: "idle", status: failed, dismissedVersion: "4.19.0" }),
    "",
  );
});

test("a failed patch newer than the registry cache reports the actual version", () => {
  const html = render({
    mode: "idle",
    status: status({
      lastAuto: {
        ok: false,
        from: "1.0.1",
        to: "1.2.1",
        requested: "1.2.0",
        error: "start-failed",
        at: "today",
      },
    }),
  });
  assertRetry(html, "1.2.1", "1.0.1");
});
