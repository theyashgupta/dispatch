import assert from "node:assert/strict";
import type { Sandbox } from "./sandbox.js";

/**
 * Create one To Do card per member title, then start them as one user group.
 *
 * @remarks A user group is the loop card that a user can start (`source === "group"`). Pause,
 * memory pause and session release act only on loop cards, so a scenario for these needs a group.
 * @returns The group card id, read from the 202 body, and the member ids in title order.
 */
export async function startUserGroup(
  sb: Sandbox,
  board: string,
  opts: {
    title: string;
    members: readonly string[];
    repo: string;
    playbook?: string;
  },
): Promise<{ groupId: string; memberIds: string[] }> {
  const memberIds: string[] = [];
  for (const title of opts.members) {
    const made = await sb.api<{ id: string }>(
      "POST",
      `/api/cards?board=${board}`,
      { title, description: `Member of the group "${opts.title}".` },
    );
    assert.equal(made.status, 201);
    memberIds.push(made.body.id);
  }
  const started = await sb.api<{ card: { id: string } }>(
    "POST",
    `/api/cards/group?board=${board}`,
    {
      title: opts.title,
      memberIds,
      folder: sb.workspaces,
      repos: [{ path: opts.repo, base: "main" }],
      ...(opts.playbook === undefined ? {} : { playbook: opts.playbook }),
    },
  );
  assert.equal(started.status, 202, JSON.stringify(started.body));
  return { groupId: started.body.card.id, memberIds };
}
