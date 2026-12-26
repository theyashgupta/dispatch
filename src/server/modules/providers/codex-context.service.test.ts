import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { cardContext } from "./codex-context.service.js";

test("card guidance lists local skills only and splits long UTF-8 text into numbered application entries", async (t) => {
  const cwd = mkdtempSync(".context-");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const skills = join(cwd, "project", ".claude", "skills");
  for (const name of ["read-code", "review"]) {
    mkdirSync(join(skills, name), { recursive: true });
    writeFileSync(join(skills, name, "SKILL.md"), "private body");
  }
  const outside = join(cwd, ".claude", "skills", "private-skill");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "SKILL.md"), "");
  mkdirSync(join(cwd, "linked"));
  symlinkSync(
    join(process.cwd(), cwd, ".claude"),
    join(cwd, "linked", ".claude"),
  );
  const entries = await cardContext(cwd, [
    "project",
    "linked",
    ...Array.from({ length: 40 }, (_, i) => "文".repeat(30) + i),
  ]);
  assert.ok(Object.keys(entries).length > 1);
  const text = Object.entries(entries)
    .map(([key, item], i) => {
      assert.equal(key, "dispatch-" + String(i + 1).padStart(2, "0"));
      assert.equal(item.kind, "application");
      assert.ok(Buffer.byteLength(item.value) <= 4000);
      return item.value;
    })
    .join("");
  for (const value of [
    "project/CLAUDE.md",
    "project/.claude/rules/*.md",
    "project/.claude/skills/<name>/SKILL.md",
    "read-code",
    "review",
    "cannot commit or push",
    "文".repeat(30) + "39",
  ])
    assert.ok(text.includes(value), value);
  assert.ok(
    !text.includes(cwd) &&
      !text.includes("private-skill") &&
      !text.includes("private body") &&
      !text.includes("�"),
  );
});
