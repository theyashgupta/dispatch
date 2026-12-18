import assert from "node:assert/strict";
import test from "node:test";
import {
  permissionCall,
  permissionHookReply,
  permissionOptions,
  readPermissionHook,
} from "./claude-permission-request.js";

const payload = {
  session_id: "8599fd7f-888f-4a4e-a314-e7a0d2979cc8",
  transcript_path:
    "/home/user/.claude/projects/-home-user-dispatch-workspaces-LOCAL-324-realcheck-work/8599fd7f-888f-4a4e-a314-e7a0d2979cc8.jsonl",
  cwd: "/home/user/dispatch-workspaces/LOCAL-324/realcheck/work",
  scratchpad_dir: "/private/tmp/claude-501/s/042762537978/scratchpad",
  prompt_id: "1f453067-d999-499b-a754-82ccb9c31848",
  permission_mode: "default",
  effort: { level: "medium" },
  model: "claude-haiku-5-5",
  context_window: { context_window_size: 1000000 },
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  tool_input: {
    command: "touch a.txt",
    description: "Create empty file a.txt",
  },
  permission_suggestions: [
    {
      type: "addDirectories",
      directories: ["/home/user/dispatch-workspaces/LOCAL-324/realcheck/work"],
      destination: "session",
    },
    { type: "setMode", mode: "acceptEdits", destination: "session" },
  ],
};

void test("a permission hook identifies the same call across events and keeps its folder", () => {
  const call = permissionCall(payload);
  assert.match(call, /^[a-f0-9]{64}$/);
  assert.equal(permissionCall({ ...payload }), call);
  assert.notEqual(permissionCall({ ...payload, tool_input: {} }), call);
  assert.deepEqual(readPermissionHook(payload), {
    toolName: "Bash",
    input: payload.tool_input,
    folder: payload.cwd,
    call,
  });
  assert.equal(readPermissionHook({ ...payload, agent_id: "child" }), null);
  for (const tool_name of ["AskUserQuestion", "ExitPlanMode"])
    assert.equal(readPermissionHook({ ...payload, tool_name }), null);
});

void test("only stream requests with session rules offer session approval", () => {
  const ids = (
    source: "hook" | "stream",
    canAllowSession: boolean,
    tooLong = false,
  ) => permissionOptions({ source, canAllowSession, tooLong }).map((o) => o.id);
  assert.deepEqual(ids("hook", true), ["allow_once", "deny"]);
  assert.deepEqual(ids("stream", false), ["allow_once", "deny"]);
  assert.deepEqual(ids("stream", true), [
    "allow_once",
    "allow_session",
    "deny",
  ]);
  assert.deepEqual(ids("hook", true, true), ["deny"]);
});

void test("permission replies omit input, rules and interrupt", () => {
  const allow = {
    behavior: "allow" as const,
    updatedInput: payload.tool_input,
    updatedPermissions: payload.permission_suggestions,
  };
  const deny = { behavior: "deny" as const, message: "Leave it alone" };
  for (const decision of [allow, deny])
    assert.deepEqual(permissionHookReply(decision), {
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: decision === allow ? { behavior: "allow" } : deny,
      },
    });
});

void test("a terminal subagent record keeps the agent in the call identity", () => {
  const child = { ...payload, agent_id: "child" };
  const record = readPermissionHook(child, "include-terminal");
  assert.equal(record?.terminalOnly, true);
  assert.equal(record?.call, permissionCall(child));
  assert.notEqual(record?.call, permissionCall(payload));
});
