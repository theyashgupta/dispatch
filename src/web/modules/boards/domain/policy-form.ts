import {
  CROSS_SESSION_INBOUND_VALUES,
  type BoardPolicy,
  type CrossSessionInbound,
} from "../../../../shared/types.js";
import { isLoopModel } from "../../../../shared/orchestrator-models.js";
import {
  loopModelValue,
  SESSION_SETTINGS,
  storedLoopModel,
  type SelectOption,
} from "./loop-models.js";

export type PolicyPayload = Omit<BoardPolicy, "defaultAccountId"> & {
  defaultAccountId?: string | null;
};

export interface PolicyFormValues {
  concurrencyCap: string;
  loopModel: string;
  handoffPercent: string;
  handoffHardPercent: string;
  usageLimit: BoardPolicy["usageLimit"];
  budgetPerGroup: string;
  budgetWarnPercent: string;
  supervisor: BoardPolicy["supervisor"];
  groupPlaybook: string | null;
  crossSessionInbound: CrossSessionInbound | null;
  memoryFloorMb: string;
  swapCeilingMb: string;
  sessionRuntime: BoardPolicy["sessionRuntime"];
  defaultAccountId: string | null;
}

export type PolicyFormErrors = Partial<
  Record<
    | "concurrencyCap"
    | "handoffPercent"
    | "handoffHardPercent"
    | "memoryFloorMb"
    | "swapCeilingMb"
    | "budgetPerGroup"
    | "budgetWarnPercent",
    string
  >
>;

export const USAGE_LIMIT_OPTIONS: {
  value: BoardPolicy["usageLimit"];
  label: string;
}[] = [
  { value: "wait", label: "Wait for the reset" },
  { value: "stop", label: "Stop and ask me" },
];

export const SESSION_RUNTIME_OPTIONS: {
  value: BoardPolicy["sessionRuntime"];
  label: string;
}[] = [
  { value: "tmux", label: "Terminal" },
  { value: "stream", label: "Chat (stream-json, preview)" },
];

export const POLICY_ERRORS = {
  concurrencyCap: "Enter a number from 1 to 10.",
  handoffPercent: "Enter a number from 10 to 95.",
  handoffHardPercent: "Enter a number above the handoff percent.",
  memoryFloorMb: "Enter a whole number from 0 to 65536.",
  swapCeilingMb: "Enter a whole number from 256 to 65536.",
  budgetPerGroup: "Enter an amount above 0, or leave it empty for no limit.",
  budgetPerGroupMax: "Enter an amount of 100000 or less.",
  budgetWarnPercent: "Enter a whole number from 1 to 99.",
} as const;

export const MAX_BUDGET_PER_GROUP = 100_000;

export const NO_GROUP_PLAYBOOK = "__none__";

export const POLICY_INBOUND_UNSET = "__default__";

export const crossSessionInboundOptions: SelectOption[] = [
  { value: POLICY_INBOUND_UNSET, label: "Refuse (default)" },
  { value: "accept", label: "Accept" },
  { value: "hold", label: "Hold for review" },
];

/** Show a stored `refuse` and an unset value as the same Refuse (default) item. */
export function crossSessionInboundSelectValue(
  stored: CrossSessionInbound | null,
): string {
  return stored === null || stored === "refuse" ? POLICY_INBOUND_UNSET : stored;
}

/** Map the Refuse (default) item back to null, so a policy never stores `refuse`. */
export function crossSessionInboundFromSelect(
  value: string,
): CrossSessionInbound | null {
  return CROSS_SESSION_INBOUND_VALUES.find((v) => v === value) ?? null;
}

/**
 * Build the Group playbook options: None, each playbook name, then the stored name if unlisted.
 *
 * @remarks
 * While `names` is undefined (the picker query is loading or failed) the stored name shows as a plain option.
 * Once the names are known, an unlisted stored name reads "<name> (not found)", so the select still shows it and a save keeps it.
 */
export function groupPlaybookOptions(
  names: readonly string[] | undefined,
  stored: string | null,
): SelectOption[] {
  const options: SelectOption[] = [
    { value: NO_GROUP_PLAYBOOK, label: "None" },
    ...(names ?? []).map((name) => ({ value: name, label: name })),
  ];
  if (stored !== null && !names?.includes(stored)) {
    options.push({
      value: stored,
      label: names === undefined ? stored : `${stored} (not found)`,
    });
  }
  return options;
}

/** Map the stored group playbook to the value of the select item. */
export function groupPlaybookSelectValue(stored: string | null): string {
  return stored ?? NO_GROUP_PLAYBOOK;
}

/** Map the value of the select item back to the group playbook, null for None. */
export function groupPlaybookFromSelect(value: string): string | null {
  return value === NO_GROUP_PLAYBOOK ? null : value;
}

/** Fill the form values from the stored board policy. */
export function policyFormValues(policy: BoardPolicy): PolicyFormValues {
  return {
    concurrencyCap: String(policy.concurrencyCap),
    loopModel: loopModelValue(policy.loopModel),
    handoffPercent: String(policy.handoffPercent),
    handoffHardPercent: String(policy.handoffHardPercent),
    usageLimit: policy.usageLimit,
    budgetPerGroup:
      policy.budgetPerGroup === null ? "" : String(policy.budgetPerGroup),
    budgetWarnPercent: String(policy.budgetWarnPercent),
    supervisor: policy.supervisor,
    groupPlaybook: policy.groupPlaybook,
    crossSessionInbound: policy.crossSessionInbound,
    memoryFloorMb: String(policy.memoryFloorMb),
    swapCeilingMb: String(policy.swapCeilingMb),
    sessionRuntime: policy.sessionRuntime,
    defaultAccountId: policy.defaultAccountId,
  };
}

/**
 * Replace a loop model that is not on the shared list with Session settings.
 *
 * @remarks
 * The saved values keep the stored model, so the form counts as changed and Save writes a valid value, which the policy route requires.
 */
export function listedModels(values: PolicyFormValues): PolicyFormValues {
  return isLoopModel(storedLoopModel(values.loopModel))
    ? values
    : { ...values, loopModel: SESSION_SETTINGS };
}

function wholeNumber(text: string): number | null {
  return /^\d{1,6}$/.test(text.trim()) ? Number(text.trim()) : null;
}

function inRange(text: string, min: number, max: number): boolean {
  const n = wholeNumber(text);
  return n !== null && n >= min && n <= max;
}

function budgetAmount(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : Number.NaN;
}

/**
 * Check the number fields of the policy form and return the contract error for each bad one.
 *
 * @remarks
 * The hard handoff has to be above the handoff percent, so it stays clean while the handoff percent itself is not a number.
 */
export function validatePolicyForm(values: PolicyFormValues): PolicyFormErrors {
  const errors: PolicyFormErrors = {};
  if (!inRange(values.concurrencyCap, 1, 10)) {
    errors.concurrencyCap = POLICY_ERRORS.concurrencyCap;
  }
  if (!inRange(values.handoffPercent, 10, 95)) {
    errors.handoffPercent = POLICY_ERRORS.handoffPercent;
  }
  const soft = wholeNumber(values.handoffPercent);
  const hard = wholeNumber(values.handoffHardPercent);
  if (hard === null || hard > 100 || (soft !== null && hard <= soft)) {
    errors.handoffHardPercent = POLICY_ERRORS.handoffHardPercent;
  }
  if (!inRange(values.memoryFloorMb, 0, 65536)) {
    errors.memoryFloorMb = POLICY_ERRORS.memoryFloorMb;
  }
  if (!inRange(values.swapCeilingMb, 256, 65536)) {
    errors.swapCeilingMb = POLICY_ERRORS.swapCeilingMb;
  }
  const budget = budgetAmount(values.budgetPerGroup);
  if (budget !== null && !(budget > 0)) {
    errors.budgetPerGroup = POLICY_ERRORS.budgetPerGroup;
  } else if (budget !== null && budget > MAX_BUDGET_PER_GROUP) {
    errors.budgetPerGroup = POLICY_ERRORS.budgetPerGroupMax;
  }
  if (!inRange(values.budgetWarnPercent, 1, 99)) {
    errors.budgetWarnPercent = POLICY_ERRORS.budgetWarnPercent;
  }
  return errors;
}

/** Map a refusal code of the policy route to the field error it belongs to, or none. */
export function serverFieldErrors(code: string | undefined): PolicyFormErrors {
  if (code === "invalid-memoryFloorMb") {
    return { memoryFloorMb: POLICY_ERRORS.memoryFloorMb };
  }
  if (code === "invalid-swapCeilingMb") {
    return { swapCeilingMb: POLICY_ERRORS.swapCeilingMb };
  }
  if (code === "invalid-budgetWarnPercent") {
    return { budgetWarnPercent: POLICY_ERRORS.budgetWarnPercent };
  }
  return {};
}

/** True when a field of the form differs from the saved values. */
export function isPolicyDirty(
  values: PolicyFormValues,
  saved: PolicyFormValues,
): boolean {
  return (Object.keys(saved) as (keyof PolicyFormValues)[]).some(
    (key) => values[key] !== saved[key],
  );
}

/**
 * Build the body of the policy save: the thirteen policy fields, plus the default account when it changed.
 *
 * @remarks
 * The route keeps the stored default account when the key is absent, so an unchanged default is never sent and never refused while the account list is unknown. The route uses a strict schema, so a retired key in the body is refused.
 */
export function policyPayload(
  values: PolicyFormValues,
  saved: PolicyFormValues = values,
): PolicyPayload {
  return {
    concurrencyCap: Number(values.concurrencyCap),
    loopModel: storedLoopModel(values.loopModel),
    handoffPercent: Number(values.handoffPercent),
    handoffHardPercent: Number(values.handoffHardPercent),
    usageLimit: values.usageLimit,
    budgetPerGroup: budgetAmount(values.budgetPerGroup),
    budgetWarnPercent: Number(values.budgetWarnPercent),
    supervisor: values.supervisor,
    groupPlaybook: values.groupPlaybook,
    crossSessionInbound: values.crossSessionInbound,
    memoryFloorMb: Number(values.memoryFloorMb),
    swapCeilingMb: Number(values.swapCeilingMb),
    sessionRuntime: values.sessionRuntime,
    ...(values.defaultAccountId === saved.defaultAccountId
      ? {}
      : { defaultAccountId: values.defaultAccountId }),
  };
}

const HARD_HANDOFF_REFUSAL =
  "hard handoff has to be a number above the handoff percent, up to 100";

const POLICY_REFUSALS: Record<string, string> = {
  "unknown-board": "that board no longer exists",
  "invalid-usageLimit": "usage limit has to be wait or stop",
  "invalid-supervisor": "the supervisor has to be on or off",
  "invalid-loopModel": "the loop model is not a supported model",
  "invalid-concurrencyCap": "loops at once has to be a number from 1 to 10",
  "invalid-handoffPercent": "handoff has to be a number from 10 to 95",
  "invalid-handoffHardPercent": HARD_HANDOFF_REFUSAL,
  "hard-below-handoff": HARD_HANDOFF_REFUSAL,
  "invalid-memoryFloorMb":
    "the free memory floor has to be a whole number from 0 to 65536",
  "invalid-swapCeilingMb":
    "the swap ceiling has to be a whole number from 256 to 65536",
  "invalid-budgetPerGroup":
    "the budget has to be an amount above 0 and at most 100000",
  "invalid-budgetWarnPercent":
    "the budget warning has to be a whole number from 1 to 99",
  "invalid-groupPlaybook": "the group playbook name is not valid",
  "invalid-crossSessionInbound":
    "messages from other sessions has to be refuse, accept or hold",
  "invalid-sessionRuntime": "the session runtime has to be terminal or chat",
  "unknown-defaultAccountId":
    "the default account is no longer in Dispatch, pick another account",
  "invalid-policy": "the policy has a field that is not valid",
  "unknown-field": "the request has a field that is not allowed",
  "invalid-body": "the request is not valid",
};

const GENERIC_REFUSAL = "the request failed";

/**
 * Turn a refusal code of the policy route and its optional server reason into plain text.
 *
 * @remarks
 * A mapped code wins over the server reason. An unmapped code with no reason names the code, so support can trace it.
 */
export function policyRefusalText(
  code: string | null,
  reason: string | null,
): string {
  if (code !== null && Object.hasOwn(POLICY_REFUSALS, code)) {
    return POLICY_REFUSALS[code];
  }
  if (reason !== null) return reason;
  return code === null ? GENERIC_REFUSAL : `${GENERIC_REFUSAL} (${code})`;
}

/** The toast of a failed save, for example "Save policy failed: the request failed.". */
export function policySaveFailedText(message: string): string {
  return `Save policy failed: ${message.replace(/\.+$/, "")}.`;
}

/** True when a save turns the board runtime to chat from anything else. */
export function runtimeTurnedStream(
  saved: Pick<PolicyFormValues, "sessionRuntime">,
  next: Pick<PolicyFormValues, "sessionRuntime">,
): boolean {
  return saved.sessionRuntime !== "stream" && next.sessionRuntime === "stream";
}

/** The title of the prompt that offers to move idle terminal sessions to chat. */
export function chatMovePromptTitle(count: number): string {
  return count === 1
    ? "Move 1 idle terminal session to chat"
    : `Move ${count} idle terminal sessions to chat`;
}

/** The toast after a board move, for example "Moved 2 to chat. 1 stayed in the terminal.". */
export function chatMovedText(moved: number, refused: number): string {
  const base = `Moved ${moved} to chat.`;
  return refused === 0 ? base : `${base} ${refused} stayed in the terminal.`;
}
