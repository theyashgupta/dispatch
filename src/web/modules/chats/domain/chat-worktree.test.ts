import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import {
  folderWorktree,
  worktreeRequest,
  worktreeDeleteState,
  worktreeFailure,
} from "./chat-worktree.js";

const repo = { repository: true, base: "release" };
const folder = "/code/app";
const agent = DEFAULT_AGENT_LABEL;

test("scratch has no option and keeps its note", () => {
  assert.deepEqual(folderWorktree(null, undefined, null), {
    option: null,
    note: "No worktree, no branch. Pick a folder to work in a repository.",
  });
});

test("only a repository top enables the option", () => {
  for (const answer of [undefined, { repository: false }]) {
    const view = folderWorktree(folder, answer, folder);
    assert.equal(view.option?.disabled, true);
    assert.equal(view.option?.checked, false);
  }
  assert.equal(
    folderWorktree(folder, { repository: false }, null).note,
    "No worktree, no branch. This folder is not a git repository.",
  );
});

test("a folder change clears the option and the note names the base only when on", () => {
  for (const selected of [null, "/other"]) {
    const view = folderWorktree(folder, repo, selected);
    assert.equal(view.option?.checked, false);
    assert.equal(
      view.note,
      `No worktree, no branch. ${agent} works in the folder itself.`,
    );
  }
  assert.equal(
    folderWorktree(folder, repo, folder).note,
    `${agent} works in a new worktree on a new branch from release.`,
  );
  assert.equal(
    folderWorktree(folder, { repository: true }, folder).note,
    `${agent} works in a new worktree on a new branch.`,
  );
});

test("the worktree flag preserves the account and trust retry and stays absent by default", () => {
  const input = {
    permissionMode: "ask" as const,
    folder,
    accountId: "default",
    trustFolder: true,
    text: "hi",
  };
  assert.deepEqual(worktreeRequest(input, false), input);
  assert.deepEqual(worktreeRequest(input, true), { ...input, worktree: true });
});

test("keep is available during a check or failure and remove stays blocked", () => {
  for (const state of [
    "loading",
    "error",
    { state: "unknown", changed: 0 },
  ] as const) {
    assert.equal(worktreeDeleteState(state, "keep", null).disabled, false);
    const remove = worktreeDeleteState(state, "remove", 1);
    assert.ok(remove.reason);
    assert.equal(remove.disabled, true);
    assert.equal(remove.request.discard, undefined);
  }
});

test("clean removal sends no discard", () => {
  const clean = worktreeDeleteState(
    { state: "clean", changed: 0 },
    "remove",
    null,
  );
  assert.equal(clean.disabled, false);
  assert.equal(clean.warning, null);
  assert.deepEqual(clean.request, { worktree: "remove" });
});

test("only clean removal warns about ignored items without requiring confirmation", () => {
  for (const [ignored, warning] of [
    [0, null],
    [1, "1 item that git ignores is deleted too."],
    [2, "2 items that git ignores are deleted too."],
  ] as const) {
    const status = { state: "clean" as const, changed: 0, ignored };
    assert.equal(worktreeDeleteState(status, "keep", null).warning, null);
    const remove = worktreeDeleteState(status, "remove", null);
    assert.equal(remove.warning, warning);
    assert.equal(remove.label, null);
    assert.equal(remove.disabled, false);
    assert.deepEqual(remove.request, { worktree: "remove" });
  }
  const dirty = { state: "dirty" as const, changed: 1, ignored: 2 };
  assert.equal(
    worktreeDeleteState(dirty, "remove", null).warning,
    "1 file has changes that are not committed. A remove deletes it. Files that git ignores go too.",
  );
});

test("a missing folder shows the prune notice and always requests removal without discard", () => {
  for (const choice of ["keep", "remove"] as const) {
    const view = worktreeDeleteState(
      { state: "missing", changed: 0 },
      choice,
      3,
    );
    assert.deepEqual(view.request, { worktree: "remove" });
    assert.equal(
      view.missingNotice,
      "The worktree folder is gone. Dispatch removes its record from the repository. The branch stays.",
    );
    assert.equal(view.disabled, false);
    assert.equal(view.warning, null);
    assert.equal(view.label, null);
    assert.equal(view.reason, null);
  }
});

for (const changed of [1, 3, 500]) {
  test(`removal of ${changed} changed files requires explicit consent`, () => {
    const status = { state: "dirty" as const, changed };
    const remove = worktreeDeleteState(status, "remove", null);
    assert.equal(remove.disabled, true);
    assert.equal(
      remove.label,
      `Delete the ${changed} changed ${changed === 1 ? "file" : "files"}`,
    );
    assert.match(remove.warning ?? "", /Files that git ignores go too/);
    const confirmed = worktreeDeleteState(status, "remove", changed);
    assert.equal(confirmed.disabled, false);
    assert.deepEqual(confirmed.request, {
      worktree: "remove",
      discard: changed,
    });
    assert.deepEqual(worktreeDeleteState(status, "keep", changed).request, {
      worktree: "keep",
    });
  });
}

test("the server codes without a message have actionable copy", () => {
  for (const code of [
    "branch-exists",
    "not-a-repository",
    "worktree-dirty",
    "worktree-unknown",
  ])
    assert.ok(worktreeFailure(code));
  assert.equal(worktreeFailure("worktree-failed"), null);
});

test("confirmation of an earlier count cannot authorize a new one", () => {
  for (const changed of [1, 3]) {
    const view = worktreeDeleteState({ state: "dirty", changed }, "remove", 2);
    assert.equal(view.disabled, true);
    assert.equal(view.request.discard, undefined);
  }
});

test("a count conflict after confirmation does not assume changes remain", () => {
  assert.equal(
    worktreeFailure("worktree-dirty", 2),
    "The changes of this worktree are not the same as before. Check the list and confirm again.",
  );
  assert.equal(
    worktreeFailure("worktree-dirty", 0),
    "The worktree has changes. Check the changed files before you remove it.",
  );
});

test("branch conflicts name the attempted branch and support older responses", () => {
  const branch = "chat/ab12cd34";
  assert.equal(
    worktreeFailure("branch-exists", 0, { branch }),
    "The branch chat/ab12cd34 already exists. Send again to use a new branch.",
  );
  const message =
    "Git cannot create the branch chat/ab12cd34 because the branch chat already exists.";
  assert.equal(
    worktreeFailure("branch-exists", 0, { branch, message }),
    message,
  );
  assert.equal(
    worktreeFailure("branch-exists"),
    "The branch already exists. Send again to use a new branch.",
  );
});
