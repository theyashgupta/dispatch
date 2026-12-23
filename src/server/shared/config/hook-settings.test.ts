import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { CROSS_SESSION_INBOUND_VALUES } from "../../../shared/types.js";

const env = isolateEnv();
const { hookSettingsJson, vaultSettingsJson, writeLoopSettings } =
  await import("./hook-settings.js");
const {
  hookSettingsPath,
  HOOK_SCRIPT_PATH,
  QUESTION_HOOK_SCRIPT_PATH,
  VAULT_GUARD_PATH,
  VAULT_VALUES_PATH,
} = await import("./paths.js");
after(() => env.cleanup());

interface Parsed {
  crossSessionInbound: string;
  hooks: unknown;
  idleCompaction?: boolean;
  permissions: { deny: string[] };
  promptSuggestionEnabled?: boolean;
}

const parse = (json: string) => JSON.parse(json) as Parsed;

void test("every value carries its own crossSessionInbound and the same hooks and deny rule", () => {
  const base = parse(hookSettingsJson("accept"));
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    const settings = parse(hookSettingsJson(value));
    assert.equal(settings.crossSessionInbound, value);
    assert.deepEqual(settings.hooks, base.hooks);
    assert.deepEqual(settings.permissions, base.permissions);
  }
  assert.deepEqual(base.permissions.deny, [
    `Read(//${VAULT_VALUES_PATH.slice(1)})`,
  ]);
});

void test("the card layer and the vault-only layer carry the same vault deny rule and Bash guard", () => {
  const card = parse(hookSettingsJson("accept")) as Parsed & {
    hooks: { PreToolUse: { matcher: string }[] };
  };
  const vault = JSON.parse(vaultSettingsJson()) as {
    permissions: { deny: string[] };
    hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] };
  };
  assert.deepEqual(vault.permissions, card.permissions);
  assert.deepEqual(vault.hooks.PreToolUse, [
    card.hooks.PreToolUse.find((h) => h.matcher === "Bash"),
  ]);
  assert.equal(vault.hooks.PreToolUse[0]?.hooks[0]?.command, VAULT_GUARD_PATH);
});

void test("a question gets its own entry with a 12 hour limit and a status line, and the status entry stays", () => {
  const { hooks } = parse(hookSettingsJson("accept")) as Parsed & {
    hooks: { PreToolUse: { matcher: string; hooks: object[] }[] };
  };
  const [status, question] = hooks.PreToolUse;
  assert.deepEqual(status, {
    matcher: "AskUserQuestion|ExitPlanMode",
    hooks: [{ type: "command", command: HOOK_SCRIPT_PATH, timeout: 5 }],
  });
  assert.equal(question?.matcher, "AskUserQuestion");
  const [hook] = question.hooks as Record<string, unknown>[];
  assert.equal(hook?.command, QUESTION_HOOK_SCRIPT_PATH);
  assert.equal(hook.timeout, 12 * 60 * 60);
  assert.match(String(hook.statusMessage), /Dispatch chat/);
  const others = Object.entries(hooks).filter(
    ([e]) => e !== "PreToolUse" && e !== "PermissionRequest",
  );
  assert.equal(JSON.stringify(others).includes("question-hook"), false);
});

void test("hookSettingsPath names the file of its value", () => {
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    assert.ok(hookSettingsPath(value).endsWith(`hook-settings-${value}.json`));
  }
});

void test("every loop settings file turns idle compaction and prompt suggestions off", () => {
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    assert.equal(parse(hookSettingsJson(value)).idleCompaction, false);
    assert.equal(parse(hookSettingsJson(value)).promptSuggestionEnabled, false);
  }
});

function freshDir(name: string): string {
  const dir = path.join(env.root, name);
  fs.mkdirSync(dir);
  return dir;
}

const readSettings = (dir: string) =>
  JSON.parse(
    fs.readFileSync(path.join(dir, "settings.json"), "utf8"),
  ) as Record<string, unknown>;

void test("writeLoopSettings creates settings.json with both keys in a new config dir", async () => {
  const dir = freshDir("new-dir");
  await writeLoopSettings(dir);
  assert.deepEqual(readSettings(dir), {
    idleCompaction: false,
    promptSuggestionEnabled: false,
  });
});

void test("writeLoopSettings keeps the other keys and overrides a true value", async () => {
  const dir = freshDir("existing-dir");
  fs.writeFileSync(
    path.join(dir, "settings.json"),
    JSON.stringify({
      theme: "dark",
      hooks: { Stop: [] },
      idleCompaction: true,
    }),
  );
  await writeLoopSettings(dir);
  assert.deepEqual(readSettings(dir), {
    theme: "dark",
    hooks: { Stop: [] },
    idleCompaction: false,
    promptSuggestionEnabled: false,
  });
});

void test("writeLoopSettings is idempotent and leaves a settled file untouched", async () => {
  const dir = freshDir("idempotent-dir");
  fs.writeFileSync(path.join(dir, "settings.json"), '{"model":"opus"}');
  await writeLoopSettings(dir);
  const once = fs.readFileSync(path.join(dir, "settings.json"), "utf8");
  const mtime = fs.statSync(path.join(dir, "settings.json")).mtimeMs;
  await writeLoopSettings(dir);
  assert.equal(fs.readFileSync(path.join(dir, "settings.json"), "utf8"), once);
  assert.equal(fs.statSync(path.join(dir, "settings.json")).mtimeMs, mtime);
});

void test("writeLoopSettings writes through a settings.json link and keeps the link", async () => {
  const target = path.join(freshDir("link-home"), "settings.json");
  fs.writeFileSync(target, '{"theme":"light"}');
  const dir = freshDir("link-dir");
  fs.symlinkSync(target, path.join(dir, "settings.json"));
  await writeLoopSettings(dir);
  assert.equal(
    fs.lstatSync(path.join(dir, "settings.json")).isSymbolicLink(),
    true,
  );
  assert.deepEqual(JSON.parse(fs.readFileSync(target, "utf8")), {
    theme: "light",
    idleCompaction: false,
    promptSuggestionEnabled: false,
  });
});

void test("writeLoopSettings leaves a file that is not a JSON object as it is", async () => {
  for (const [i, raw] of ["{ not json", "[1,2]", "null"].entries()) {
    const dir = freshDir(`bad-${i}`);
    fs.writeFileSync(path.join(dir, "settings.json"), raw);
    await writeLoopSettings(dir);
    assert.equal(fs.readFileSync(path.join(dir, "settings.json"), "utf8"), raw);
  }
});

void test("the generated hook settings register SubagentStop with the same entry as Stop", () => {
  const settings = parse(hookSettingsJson("accept")) as unknown as {
    hooks: Record<string, unknown>;
  };
  assert.deepEqual(settings.hooks.SubagentStop, settings.hooks.Stop);
});

void test("permission settings keep observation separate from the silent hold", () => {
  const hooks = parse(hookSettingsJson("accept")).hooks as Record<
    string,
    unknown[]
  >;
  assert.deepEqual(hooks.PermissionRequest, [
    ...hooks.Stop,
    {
      hooks: [
        {
          type: "command",
          command: QUESTION_HOOK_SCRIPT_PATH,
          timeout: 43200,
          statusMessage:
            "Answer this request in the Dispatch chat, or in the terminal",
        },
      ],
    },
  ]);
  assert.equal(hooks.Stop.length, 1);
  assert.doesNotMatch(JSON.stringify(hooks), /onFailure/);
});

void test("display batches never block the session", () => {
  const { hooks } = parse(hookSettingsJson("accept", "2.1.356")) as Parsed & {
    hooks: { MessageDisplay: unknown };
  };
  assert.deepEqual(hooks.MessageDisplay, [
    {
      hooks: [
        { type: "command", command: HOOK_SCRIPT_PATH, timeout: 5, async: true },
      ],
    },
  ]);
});

for (const [version, enabled] of [
  ["2.1.355", false],
  ["2.1.356", true],
  ["2.2.0", true],
  [null, false],
] as const) {
  void test(`MessageDisplay is ${enabled ? "present" : "absent"} for CLI ${version ?? "unknown"}`, () => {
    const { hooks } = parse(hookSettingsJson("accept", version));
    assert.equal(Object.hasOwn(hooks as object, "MessageDisplay"), enabled);
  });
}

void test("the vault deny rule and Bash guard stay identical with and without MessageDisplay", () => {
  const guards = (version: string) => {
    const { permissions, hooks } = parse(
      hookSettingsJson("accept", version),
    ) as Parsed & {
      hooks: { PreToolUse: { matcher: string }[] };
    };
    const bash = hooks.PreToolUse.find((entry) => entry.matcher === "Bash");
    assert.ok(bash);
    assert.ok(permissions.deny.length);
    return {
      deny: permissions.deny,
      bash,
      display: Object.hasOwn(hooks, "MessageDisplay"),
    };
  };
  const before = guards("2.1.355");
  const after = guards("2.1.356");
  assert.equal(before.display, false);
  assert.equal(after.display, true);
  assert.deepEqual(before.deny, after.deny);
  assert.deepEqual(before.bash, after.bash);
});
