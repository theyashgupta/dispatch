import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
} from "../../../../shared/board-key.js";
import {
  crossSessionInboundFromSelect,
  crossSessionInboundOptions,
  crossSessionInboundSelectValue,
  POLICY_INBOUND_UNSET,
  groupPlaybookFromSelect,
  groupPlaybookOptions,
  groupPlaybookSelectValue,
  isPolicyDirty,
  listedModels,
  NO_GROUP_PLAYBOOK,
  POLICY_ERRORS,
  policyFormValues,
  policyPayload,
  policyRefusalText,
  policySaveFailedText,
  serverFieldErrors,
  SESSION_RUNTIME_OPTIONS,
  USAGE_LIMIT_OPTIONS,
  validatePolicyForm,
  type PolicyFormValues,
  chatMovedText,
  chatMovePromptTitle,
  runtimeTurnedStream,
} from "./policy-form.js";

const saved = policyFormValues(defaultBoardPolicy(DEFAULT_BOARD_KEY));

function edit(patch: Partial<PolicyFormValues>): PolicyFormValues {
  return { ...saved, ...patch };
}

test("the stored default policy fills a clean form", () => {
  assert.equal(saved.loopModel, "session-settings");
  assert.deepEqual(validatePolicyForm(saved), {});
  assert.equal(isPolicyDirty(saved, saved), false);
});

test("loops at once accepts 1 to 10 and refuses the rest", () => {
  const table: [string, boolean][] = [
    ["1", true],
    ["10", true],
    ["0", false],
    ["11", false],
    ["2.5", false],
    ["", false],
    ["abc", false],
    ["-1", false],
  ];
  for (const [text, ok] of table) {
    const errors = validatePolicyForm(edit({ concurrencyCap: text }));
    assert.equal(errors.concurrencyCap === undefined, ok, text);
    if (!ok)
      assert.equal(errors.concurrencyCap, "Enter a number from 1 to 10.");
  }
});

test("the handoff percent accepts 10 to 95 and refuses the rest", () => {
  const table: [string, boolean][] = [
    ["10", true],
    ["95", true],
    ["9", false],
    ["96", false],
    ["", false],
  ];
  for (const [text, ok] of table) {
    const errors = validatePolicyForm(
      edit({ handoffPercent: text, handoffHardPercent: "100" }),
    );
    assert.equal(errors.handoffPercent === undefined, ok, text);
    if (!ok) {
      assert.equal(errors.handoffPercent, "Enter a number from 10 to 95.");
    }
  }
});

test("the hard handoff has to be above the handoff percent and at most 100", () => {
  const table: [string, string, boolean][] = [
    ["50", "51", true],
    ["50", "100", true],
    ["50", "50", false],
    ["50", "40", false],
    ["50", "101", false],
    ["50", "", false],
  ];
  for (const [soft, hard, ok] of table) {
    const errors = validatePolicyForm(
      edit({ handoffPercent: soft, handoffHardPercent: hard }),
    );
    assert.equal(
      errors.handoffHardPercent === undefined,
      ok,
      `${soft}/${hard}`,
    );
    if (!ok) {
      assert.equal(
        errors.handoffHardPercent,
        "Enter a number above the handoff percent.",
      );
    }
  }
});

test("the budget is empty or above 0", () => {
  const table: [string, boolean][] = [
    ["", true],
    ["  ", true],
    ["0.5", true],
    ["25", true],
    ["100000", true],
    ["0", false],
    ["-3", false],
    ["abc", false],
  ];
  for (const [text, ok] of table) {
    const errors = validatePolicyForm(edit({ budgetPerGroup: text }));
    assert.equal(errors.budgetPerGroup === undefined, ok, text);
    if (!ok) assert.equal(errors.budgetPerGroup, POLICY_ERRORS.budgetPerGroup);
  }
});

test("the budget has an upper limit of 100000 with its own error", () => {
  for (const text of ["100001", "10000000"]) {
    const errors = validatePolicyForm(edit({ budgetPerGroup: text }));
    assert.equal(errors.budgetPerGroup, POLICY_ERRORS.budgetPerGroupMax, text);
  }
});

test("a form is dirty when any field differs from the saved values", () => {
  const patches: Partial<PolicyFormValues>[] = [
    { concurrencyCap: "4" },
    { loopModel: "claude-opus-5-5:high" },
    { handoffPercent: "60" },
    { handoffHardPercent: "90" },
    { usageLimit: "stop" },
    { budgetPerGroup: "10" },
    { supervisor: saved.supervisor === "on" ? "off" : "on" },
    { groupPlaybook: "Write code directly" },
    { crossSessionInbound: "accept" },
    { sessionRuntime: "stream" },
  ];
  for (const patch of patches) {
    assert.equal(
      isPolicyDirty(edit(patch), saved),
      true,
      JSON.stringify(patch),
    );
  }
});

test("The policy form omits repository hooks before and after edits to every field", () => {
  const policy = { ...defaultBoardPolicy(DEFAULT_BOARD_KEY), repoHooks: true };
  const values = policyFormValues(policy);
  assert.equal("repoHooks" in values, false);
  assert.equal("repoHooks" in policyPayload(values), false);

  const edited = edit({
    concurrencyCap: "4",
    loopModel: "claude-fable-5-1:max",
    handoffPercent: "60",
    handoffHardPercent: "90",
    usageLimit: "stop",
    budgetPerGroup: "12.5",
    budgetWarnPercent: "70",
    supervisor: "on",
    groupPlaybook: "Write code directly",
    crossSessionInbound: "accept",
    memoryFloorMb: "2048",
    swapCeilingMb: "4096",
    sessionRuntime: "stream",
    defaultAccountId: "0a0a0a0a-0000-4000-8000-000000000001",
  } satisfies Required<PolicyFormValues>);
  const body = policyPayload(edited, values);
  assert.equal(body.defaultAccountId, edited.defaultAccountId);
  assert.equal("repoHooks" in body, false);
});

test("the payload holds the thirteen policy fields with numbers, null and the stored model", () => {
  const payload = policyPayload(
    edit({
      concurrencyCap: "4",
      loopModel: "claude-fable-5-1:max",
      budgetPerGroup: "12.5",
    }),
  );
  assert.deepEqual(Object.keys(payload).sort(), [
    "budgetPerGroup",
    "budgetWarnPercent",
    "concurrencyCap",
    "crossSessionInbound",
    "groupPlaybook",
    "handoffHardPercent",
    "handoffPercent",
    "loopModel",
    "memoryFloorMb",
    "sessionRuntime",
    "supervisor",
    "swapCeilingMb",
    "usageLimit",
  ]);
  assert.equal(payload.concurrencyCap, 4);
  assert.equal(payload.loopModel, "claude-fable-5-1:max");
  assert.equal(payload.budgetPerGroup, 12.5);
  assert.equal(policyPayload(saved).loopModel, null);
  assert.equal(policyPayload(saved).budgetPerGroup, null);
});

test("the memory floor accepts 0 to 65536 and refuses the rest", () => {
  const table: [string, boolean][] = [
    ["0", true],
    ["1024", true],
    ["65536", true],
    ["-1", false],
    ["65537", false],
    ["1.5", false],
    ["", false],
  ];
  for (const [text, ok] of table) {
    const errors = validatePolicyForm(edit({ memoryFloorMb: text }));
    assert.equal(errors.memoryFloorMb === undefined, ok, text);
    if (!ok)
      assert.equal(
        errors.memoryFloorMb,
        "Enter a whole number from 0 to 65536.",
      );
  }
});

test("the swap ceiling accepts 256 to 65536 and refuses the rest", () => {
  const table: [string, boolean][] = [
    ["256", true],
    ["8192", true],
    ["65536", true],
    ["255", false],
    ["65537", false],
    ["abc", false],
    ["", false],
  ];
  for (const [text, ok] of table) {
    const errors = validatePolicyForm(edit({ swapCeilingMb: text }));
    assert.equal(errors.swapCeilingMb === undefined, ok, text);
    if (!ok)
      assert.equal(
        errors.swapCeilingMb,
        "Enter a whole number from 256 to 65536.",
      );
  }
});

test("the memory fields fill from the policy and reach the payload as numbers", () => {
  assert.equal(saved.memoryFloorMb, "1024");
  assert.equal(saved.swapCeilingMb, "8192");
  const payload = policyPayload(
    edit({ memoryFloorMb: "0", swapCeilingMb: "65536" }),
  );
  assert.equal(payload.memoryFloorMb, 0);
  assert.equal(payload.swapCeilingMb, 65536);
  assert.equal(isPolicyDirty(edit({ memoryFloorMb: "512" }), saved), true);
});

test("the server codes of the memory fields map to their field copy", () => {
  assert.equal(
    policyRefusalText("invalid-memoryFloorMb", null),
    "the free memory floor has to be a whole number from 0 to 65536",
  );
  assert.equal(
    policyRefusalText("invalid-swapCeilingMb", null),
    "the swap ceiling has to be a whole number from 256 to 65536",
  );
});

test("a refused memory code shows its field error and any other code shows none", () => {
  assert.deepEqual(serverFieldErrors("invalid-memoryFloorMb"), {
    memoryFloorMb: POLICY_ERRORS.memoryFloorMb,
  });
  assert.deepEqual(serverFieldErrors("invalid-swapCeilingMb"), {
    swapCeilingMb: POLICY_ERRORS.swapCeilingMb,
  });
  assert.deepEqual(serverFieldErrors("invalid-concurrencyCap"), {});
  assert.deepEqual(serverFieldErrors(undefined), {});
});

test("the form values and the payload keep the group playbook, a name or null", () => {
  assert.equal(saved.groupPlaybook, null);
  assert.equal(policyPayload(saved).groupPlaybook, null);
  const named = policyFormValues({
    ...defaultBoardPolicy(DEFAULT_BOARD_KEY),
    groupPlaybook: "Write code directly",
  });
  assert.equal(named.groupPlaybook, "Write code directly");
  assert.equal(policyPayload(named).groupPlaybook, "Write code directly");
});

test("the form values and the payload carry the cross-session messages value", () => {
  assert.equal(saved.crossSessionInbound, null);
  assert.equal(policyPayload(saved).crossSessionInbound, null);
  const hold = policyFormValues({
    ...defaultBoardPolicy(DEFAULT_BOARD_KEY),
    crossSessionInbound: "hold",
  });
  assert.equal(hold.crossSessionInbound, "hold");
  assert.equal(policyPayload(hold).crossSessionInbound, "hold");
});

test("the cross-session messages options read Refuse (default), Accept, Hold for review", () => {
  assert.deepEqual(
    crossSessionInboundOptions.map((o) => o.label),
    ["Refuse (default)", "Accept", "Hold for review"],
  );
});

test("Refuse (default) stores null and each option round-trips", () => {
  assert.equal(crossSessionInboundFromSelect(POLICY_INBOUND_UNSET), null);
  assert.equal(crossSessionInboundSelectValue(null), POLICY_INBOUND_UNSET);
  assert.equal(crossSessionInboundSelectValue("refuse"), POLICY_INBOUND_UNSET);
  for (const option of crossSessionInboundOptions) {
    const stored = crossSessionInboundFromSelect(option.value);
    assert.equal(crossSessionInboundSelectValue(stored), option.value);
  }
  const picked = edit({
    crossSessionInbound: crossSessionInboundFromSelect("accept"),
  });
  assert.equal(policyPayload(picked).crossSessionInbound, "accept");
  const cleared = edit({
    crossSessionInbound: crossSessionInboundFromSelect(POLICY_INBOUND_UNSET),
  });
  assert.equal(policyPayload(cleared).crossSessionInbound, null);
});

test("the group playbook options list None first, then the names in order", () => {
  assert.deepEqual(groupPlaybookOptions(["B", "A"], null), [
    { value: NO_GROUP_PLAYBOOK, label: "None" },
    { value: "B", label: "B" },
    { value: "A", label: "A" },
  ]);
  assert.equal(groupPlaybookOptions(["B", "A"], "A").length, 3);
});

test("a stored playbook missing from the list adds a not found option and keeps the value", () => {
  const options = groupPlaybookOptions(["A"], "Gone");
  assert.deepEqual(options.at(-1), {
    value: "Gone",
    label: "Gone (not found)",
  });
  assert.equal(options.length, 3);
  assert.deepEqual(
    groupPlaybookOptions([], "Gone").map((o) => o.label),
    ["None", "Gone (not found)"],
  );
});

test("while the names are loading a stored playbook shows as a plain option", () => {
  assert.deepEqual(groupPlaybookOptions(undefined, null), [
    { value: NO_GROUP_PLAYBOOK, label: "None" },
  ]);
  assert.deepEqual(groupPlaybookOptions(undefined, "Gone"), [
    { value: NO_GROUP_PLAYBOOK, label: "None" },
    { value: "Gone", label: "Gone" },
  ]);
});

test("the sentinel maps to null and a name maps to itself", () => {
  assert.equal(groupPlaybookFromSelect(NO_GROUP_PLAYBOOK), null);
  assert.equal(groupPlaybookFromSelect("A"), "A");
  assert.equal(groupPlaybookSelectValue(null), NO_GROUP_PLAYBOOK);
  assert.equal(groupPlaybookSelectValue("A"), "A");
  const picked = edit({ groupPlaybook: groupPlaybookFromSelect("A") });
  assert.equal(policyPayload(picked).groupPlaybook, "A");
  const cleared = edit({
    groupPlaybook: groupPlaybookFromSelect(NO_GROUP_PLAYBOOK),
  });
  assert.equal(policyPayload(cleared).groupPlaybook, null);
});

test("clearing a saved group playbook makes the form dirty", () => {
  const named = edit({ groupPlaybook: "A" });
  assert.equal(isPolicyDirty(edit({ groupPlaybook: null }), named), true);
});

test("no option or payload holds a usage credits value", () => {
  assert.deepEqual(
    USAGE_LIMIT_OPTIONS.map((o) => o.value),
    ["wait", "stop"],
  );
  const everything = JSON.stringify([
    USAGE_LIMIT_OPTIONS,
    policyPayload(saved),
  ]);
  assert.equal(/credit/i.test(everything), false);
});

test("a stored loop model outside the list shows Session settings and counts as changed", () => {
  const stale = policyFormValues({
    ...defaultBoardPolicy(DEFAULT_BOARD_KEY),
    loopModel: "claude-sonnet-4",
  });
  const shown = listedModels(stale);
  assert.equal(shown.loopModel, "session-settings");
  assert.equal(isPolicyDirty(shown, stale), true);
  assert.equal(policyPayload(shown).loopModel, null);
  assert.equal(isPolicyDirty(listedModels(saved), saved), false);
});

test("the budget warning accepts 1 to 99 and refuses the rest", () => {
  const table: [string, boolean][] = [
    ["1", true],
    ["80", true],
    ["99", true],
    ["0", false],
    ["100", false],
    ["80.5", false],
    ["", false],
  ];
  for (const [text, ok] of table) {
    const errors = validatePolicyForm(edit({ budgetWarnPercent: text }));
    assert.equal(errors.budgetWarnPercent === undefined, ok, text);
    if (!ok) {
      assert.equal(
        errors.budgetWarnPercent,
        "Enter a whole number from 1 to 99.",
      );
    }
  }
});

test("the budget warning fills from the policy, reaches the payload as a number and maps its server code", () => {
  assert.equal(saved.budgetWarnPercent, "80");
  assert.equal(
    policyPayload(edit({ budgetWarnPercent: "70" })).budgetWarnPercent,
    70,
  );
  assert.equal(isPolicyDirty(edit({ budgetWarnPercent: "70" }), saved), true);
  assert.deepEqual(serverFieldErrors("invalid-budgetWarnPercent"), {
    budgetWarnPercent: POLICY_ERRORS.budgetWarnPercent,
  });
  assert.equal(
    policyRefusalText("invalid-budgetWarnPercent", null),
    "the budget warning has to be a whole number from 1 to 99",
  );
});

test("an unmapped code shows the server reason, then a line that names the code", () => {
  assert.equal(policyRefusalText("odd-code", "it broke"), "it broke");
  assert.equal(
    policyRefusalText("odd-code", null),
    "the request failed (odd-code)",
  );
  assert.equal(policyRefusalText(null, null), "the request failed");
});

test("the save failure toast names the action and ends with one period", () => {
  assert.equal(
    policySaveFailedText("the request failed."),
    "Save policy failed: the request failed.",
  );
});

test("the session runtime defaults to Terminal and round-trips through the payload", () => {
  assert.equal(saved.sessionRuntime, "tmux");
  assert.deepEqual(
    SESSION_RUNTIME_OPTIONS.map((o) => [o.value, o.label]),
    [
      ["tmux", "Terminal"],
      ["stream", "Chat (stream-json, preview)"],
    ],
  );
  assert.equal(
    policyPayload(edit({ sessionRuntime: "stream" })).sessionRuntime,
    "stream",
  );
  assert.equal(
    policyRefusalText("invalid-sessionRuntime", null),
    "the session runtime has to be terminal or chat",
  );
});

test("the runtime turns to chat only from terminal to stream", () => {
  const tmux = { sessionRuntime: "tmux" } as const;
  const stream = { sessionRuntime: "stream" } as const;
  assert.equal(runtimeTurnedStream(tmux, stream), true);
  assert.equal(runtimeTurnedStream(stream, stream), false);
  assert.equal(runtimeTurnedStream(tmux, tmux), false);
  assert.equal(runtimeTurnedStream(stream, tmux), false);
});

test("the chat move prompt title counts the sessions", () => {
  assert.equal(chatMovePromptTitle(1), "Move 1 idle terminal session to chat");
  assert.equal(chatMovePromptTitle(3), "Move 3 idle terminal sessions to chat");
});

test("the chat move toast adds the refused count only when one stayed", () => {
  assert.equal(chatMovedText(2, 0), "Moved 2 to chat.");
  assert.equal(
    chatMovedText(1, 1),
    "Moved 1 to chat. 1 stayed in the terminal.",
  );
});

test("the payload sends the default account only when it changed", () => {
  const work = "0a0a0a0a-0000-4000-8000-000000000001";
  const stored = { ...saved, defaultAccountId: work };
  assert.equal("defaultAccountId" in policyPayload(stored, stored), false);
  assert.equal(
    policyPayload({ ...stored, defaultAccountId: null }, stored)
      .defaultAccountId,
    null,
  );
  assert.equal(
    policyPayload({ ...saved, defaultAccountId: work }, saved).defaultAccountId,
    work,
  );
  assert.equal(
    policyFormValues(defaultBoardPolicy(DEFAULT_BOARD_KEY)).defaultAccountId,
    null,
  );
});

test("a refused default account reads as plain text", () => {
  assert.equal(
    policyRefusalText("unknown-defaultAccountId", null),
    "the default account is no longer in Dispatch, pick another account",
  );
});
