import assert from "node:assert/strict";
import test from "node:test";
import {
  isInterruptMarker,
  transcriptTurnEnded,
} from "../services/domain/transcript-turn.js";
import { TOOL_INTERRUPT, TOOL_MARKER } from "./claude-transcripts.js";

void test("a tool rejection needs the final user marker to end the turn", () => {
  assert.equal(isInterruptMarker(TOOL_MARKER), true);
  assert.match(
    TOOL_INTERRUPT[2],
    /The user doesn't want to proceed with this tool use/,
  );
  assert.equal(transcriptTurnEnded(TOOL_INTERRUPT.slice(0, 3)), false);
  assert.equal(transcriptTurnEnded(TOOL_INTERRUPT), true);
});
