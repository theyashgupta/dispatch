import { run } from "../../shared/exec/index.js";
import { resolveBinaryPath } from "../../shared/binary/index.js";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { hasDispatchMarker } from "../../modules/playbooks/index.js";
import { managedClaudeEnv } from "./claude-accounts.js";
import type { DecodedImage } from "../infra/attachments.js";

const TITLE_HEADER = "## Title";
const DESCRIPTION_HEADER = "## Description";

function buildPrompt(direction: string): string {
  return `You are drafting a ticket for Dispatch, a local kanban tool. Turn the user's freeform direction into a concise title and a well-structured markdown description for a coding ticket.

Output rules (follow exactly):
- Output ONLY two markdown sections, in this exact order, with no preamble, no closing remarks, and no code fence wrapping the whole output.
- Start with the exact literal header line:

${TITLE_HEADER}
<one concise plain-text line: no markdown, no trailing period>

- Then the exact literal header line:

${DESCRIPTION_HEADER}
<a well-structured markdown ticket description covering what/why, concrete scope, and acceptance notes>

- Never emit the literal text "DISPATCH_STATUS:" anywhere in your output.

What the user wants this ticket to capture:
${direction}`;
}

/** Parse a `generateTicketDraft` stdout into `{ title, description }`. See docs/adr/ticket-drafts.md. */
export function parseTicketDraft(stdout: string): {
  title: string;
  description: string;
} {
  const titleIdx = stdout.indexOf(TITLE_HEADER);
  if (titleIdx === -1) {
    throw new Error("missing ## Title header in generation output");
  }
  const descIdx = stdout.indexOf(
    DESCRIPTION_HEADER,
    titleIdx + TITLE_HEADER.length,
  );
  if (descIdx === -1) {
    throw new Error("missing ## Description header in generation output");
  }

  const title = stdout
    .slice(titleIdx + TITLE_HEADER.length, descIdx)
    .trim()
    .split("\n")[0]
    .trim();
  const description = stdout.slice(descIdx + DESCRIPTION_HEADER.length).trim();

  if (title === "" || description === "") {
    throw new Error("empty title or description in generation output");
  }
  if (hasDispatchMarker(title) || hasDispatchMarker(description)) {
    throw new Error("generated content contains the DISPATCH_STATUS marker");
  }

  return { title, description };
}

export function buildDraftInput(
  prompt: string,
  images: readonly DecodedImage[],
): string {
  const content = [
    { type: "text", text: prompt },
    ...images.map((img) => ({
      type: "image",
      source: {
        type: "base64",
        media_type: `image/${img.ext === "jpg" ? "jpeg" : img.ext}`,
        data: img.bytes.toString("base64"),
      },
    })),
  ];
  return `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
}

/**
 * Extract the assistant's final text from a stream-json stdout, taken from the `result` event.
 *
 * @remarks Throws when no result event is present so the caller's 502 path handles a truncated
 * run.
 */
export function extractResultText(stdout: string): string {
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let event: { type?: unknown; result?: unknown };
    try {
      event = JSON.parse(line) as { type?: unknown; result?: unknown };
    } catch {
      continue;
    }
    if (event.type === "result" && typeof event.result === "string") {
      return event.result;
    }
  }
  throw new Error("missing result event in stream-json output");
}

/** Generate a ticket draft via a headless `claude -p` subprocess. See docs/adr/ticket-drafts.md. */
export async function generateTicketDraft(
  direction: string,
  signal?: AbortSignal,
  images: readonly DecodedImage[] = [],
): Promise<{ title: string; description: string }> {
  const prompt = buildPrompt(direction);
  const claudePath = (await resolveBinaryPath("claude")) ?? "claude";
  const execOpts = {
    cwd: DISPATCH_DIR,
    timeout: 150_000,
    maxBuffer: 10 * 1024 * 1024,
    signal,
    killEscalationMs: 5_000,
    stopAtShutdown: true,
    env: managedClaudeEnv(),
  };
  if (images.length > 0) {
    const { stdout } = await run(
      claudePath,
      [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
      ],
      { ...execOpts, input: buildDraftInput(prompt, images) },
    );
    return parseTicketDraft(extractResultText(stdout));
  }
  const { stdout } = await run(
    claudePath,
    [
      "-p",
      prompt,
      "--output-format",
      "text",
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
    ],
    execOpts,
  );

  return parseTicketDraft(stdout);
}
