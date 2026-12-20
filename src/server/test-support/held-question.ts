import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import express from "express";
import type { HoldPermissionInput } from "../modules/questions/index.js";
import { waitFor } from "./fixtures.js";

interface HeldQuestion {
  reply: Promise<{ status: number; text: string }>;
  end: () => Promise<void>;
}

/**
 * Post one question for a session as the hook script does, and resolve once it is held.
 *
 * @remarks The server modules load on the first call, so a test can isolate its environment before.
 * `end` drops the token of the post, which ends the hold as a stopped session does. It also runs
 * after the test, so a failed test leaves no open connection.
 */
export async function holdTestQuestion(
  t: TestContext,
  cardId: string,
  sessionId: string,
  toolUseId = "toolu_1",
): Promise<HeldQuestion> {
  const { questionsRouter, questionOpen } =
    await import("../modules/questions/index.js");
  const { registerHookToken, unregisterHookToken } =
    await import("../services/orchestration/hook-tokens.js");
  const app = express();
  app.use("/api", express.json(), questionsRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const token = `held-${sessionId}-${toolUseId}`;
  registerHookToken(token, cardId, sessionId);
  const { port } = server.address() as AddressInfo;
  const reply = fetch(`http://127.0.0.1:${port}/api/hook/question`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dispatch-token": token },
    body: JSON.stringify({
      tool_name: "AskUserQuestion",
      tool_use_id: toolUseId,
      tool_input: {
        questions: [
          { question: "Which?", options: [{ label: "A" }, { label: "B" }] },
        ],
      },
    }),
  }).then(async (res) => ({ status: res.status, text: await res.text() }));
  const end = async () => {
    unregisterHookToken(token);
    await reply;
    server.close();
  };
  t.after(end);
  await waitFor(
    () => Promise.resolve(questionOpen(sessionId)),
    5_000,
    "the question is held",
  );
  return { reply, end };
}

export const permissionPost = {
  session_id: "09e68229-117e-4794-ab33-c23dbf59b7f7",
  transcript_path:
    "/home/user/.claude/projects/-home-user-dispatch-workspaces-LOCAL-324-realcheck-work/09e68229-117e-4794-ab33-c23dbf59b7f7.jsonl",
  cwd: "/home/user/dispatch-workspaces/LOCAL-324/realcheck/work",
  scratchpad_dir: "/private/tmp/claude-501/s/194492739530/scratchpad",
  prompt_id: "7db17d12-1bed-42bc-a170-6aa610d53a1c",
  permission_mode: "default",
  effort: { level: "medium" },
  model: "claude-haiku-5-5",
  context_window: { context_window_size: 1000000 },
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  tool_input: {
    command: "touch f.txt",
    description: "Create empty file f.txt in working directory",
  },
  permission_suggestions: [
    {
      type: "addDirectories",
      directories: ["/home/user/dispatch-workspaces/LOCAL-324/realcheck/work"],
      destination: "session",
    },
    { type: "setMode", mode: "acceptEdits", destination: "session" },
  ],
} as const;

/** Use the hook callback directly so a test can order a completion and a second post precisely. */
export async function holdTestPermission(
  t: TestContext,
  cardId: string,
  sessionId: string,
  holdId = "10-1000",
  post: HoldPermissionInput = permissionPost,
) {
  const { holdPermission, dropQuestions } =
    await import("../modules/questions/index.js");
  const replies: unknown[] = [];
  const close = holdPermission({ cardId, sessionId }, post, holdId, (reply) =>
    replies.push(reply),
  );
  t.after(() => dropQuestions(sessionId));
  return { replies, close, id: "hook:p-" + holdId };
}
