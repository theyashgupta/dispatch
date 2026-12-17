import type { Card } from "./types.js";

export const PARK_REFUSALS = {
  "turn-running": "Wait for the current turn to finish.",
  "tool-running": "Wait for the running tool to finish.",
  "background-task": "Wait for background work to finish.",
  "question-open": "Answer the open question before parking.",
  "permission-open": "Respond to the permission request before parking.",
  draft: "Send or clear the draft before parking.",
  "not-terminal": "Only terminal sessions can be parked.",
  legacy: "This terminal has no shell to keep open after exit.",
  "no-live-session": "This card has no live session to park.",
  "no-conversation": "There is no saved conversation to return to.",
  paused: "Unpause the card before parking.",
  starting: "Wait for the session to finish starting.",
  "already-parked": "This session is already parked.",
  busy: "The session is busy. Try again when it is idle.",
  "exit-failed":
    "Could not confirm that the session and its processes exited. Check the terminal.",
} as const;

export type ParkRefusal = keyof typeof PARK_REFUSALS;

/** A parked session keeps its column and can lose its terminal at boot. */
export function isParked(card: Pick<Card, "state">): boolean {
  return card.state === "released";
}
