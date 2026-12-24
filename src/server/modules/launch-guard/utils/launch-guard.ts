import { basename } from "node:path";

const reasons = ["agent-present", "launch-pending", "program-running"] as const;
export type LaunchRefusal = (typeof reasons)[number];

export function isRefusal(value: string): value is LaunchRefusal {
  return reasons.some((reason) => reason === value);
}

export function agentPresent(commands: string[] | null) {
  return (commands ?? []).some((command) => {
    const [first, second = ""] = command.trim().split(/\s+/, 2);
    const name = basename(first);
    if (name === "node")
      return ["codex", "codex.js"].includes(basename(second));
    return name === "claude" || name === "codex";
  });
}

export function launchDecision(
  pending: boolean,
  commands: string[] | null,
  prompt: boolean,
): LaunchRefusal | null {
  if (pending) return "launch-pending";
  if (agentPresent(commands)) return "agent-present";
  return prompt ? null : "program-running";
}

export function launchRefusalText(
  reason: LaunchRefusal | "busy",
  agentLabel?: string,
  paused = false,
) {
  const label = agentLabel?.trim() || "Claude";
  switch (reason) {
    case "agent-present":
      return `${label} is still in this terminal. Continue there, or exit it and press Run ${label} again. If it is suspended at a shell prompt, type fg.`;
    case "launch-pending":
      return `${label} is still starting in this terminal. Wait, then look at the terminal.`;
    case "program-running":
      return `A program runs in this terminal. Exit it, then press Run ${label}.`;
    case "busy":
      return paused
        ? `This card is paused. Press Resume loop, then press Run ${label}.`
        : "Dispatch cannot start it now. Wait, then try again.";
  }
}
