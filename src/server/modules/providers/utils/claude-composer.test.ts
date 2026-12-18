import test from "node:test";
import assert from "node:assert/strict";
import { readComposerText } from "./claude-composer.js";

const RULE = "─".repeat(60);

void test("the box text is read under an open slash command menu, whose pointer row is indented", () => {
  const pane = [
    RULE,
    "❯ /exit",
    RULE,
    "  ❯ /exit                    Exit the CLI",
    "    /context                 Show what fills the context",
  ].join("\n");
  assert.equal(readComposerText(pane), "/exit");
});

void test("an empty box reads empty and a draft reads with the typed text", () => {
  const footer = ["", "  ⏵⏵ auto mode on (shift+tab to cycle)"];
  assert.equal(readComposerText([RULE, "❯ ", RULE, ...footer].join("\n")), "");
  assert.equal(
    readComposerText([RULE, "❯ half typed/exit", RULE, ...footer].join("\n")),
    "half typed/exit",
  );
});

void test("a pane with only an indented dialog pointer has no box", () => {
  assert.equal(
    readComposerText("  ❯ Exit Claude Code\n    Change login"),
    null,
  );
});
