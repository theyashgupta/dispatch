import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FINDING_SEVERITIES, type FindingSeverity } from "./pr-review.js";

const root = new URL("../../", import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, root), "utf8");

const FILE_KEYS = ["findings", "headSha", "status", "summary", "version"];
const FINDING_KEYS = [
  "comment",
  "file",
  "id",
  "line",
  "reason",
  "severity",
  "state",
];

for (const name of ["params-over-three", "two-step-candidates"]) {
  test(`sample playbook ${name} is a review playbook with {extra}`, () => {
    const raw = read(`tests/fixtures/review-playbooks/${name}.md`);
    const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
    assert.ok(match, "front matter fences");
    const fm = Object.fromEntries(
      match[1].split("\n").map((line) => {
        const i = line.indexOf(":");
        return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
      }),
    );
    assert.ok(fm.name);
    assert.equal(fm.review, "both");
    assert.ok(match[2].includes("{extra}"));
  });
}

test("guide findings example has exactly the FindingsFile and ReviewFinding keys", () => {
  const guide = read("docs/review-playbook-guide.md");
  const block = /```json\n([\s\S]*?)\n```/.exec(guide);
  assert.ok(block, "json block in guide");
  const file = JSON.parse(block[1]) as {
    version: number;
    findings: { severity: FindingSeverity }[];
  };
  assert.deepEqual(Object.keys(file).sort(), FILE_KEYS);
  assert.equal(file.version, 1);
  for (const finding of file.findings) {
    assert.deepEqual(Object.keys(finding).sort(), FINDING_KEYS);
    assert.ok(FINDING_SEVERITIES.includes(finding.severity));
  }

  const severityLine = guide
    .split("\n")
    .find((l) => l.startsWith("- `severity`:"));
  assert.ok(severityLine, "severity line in guide");
  const listed = [...severityLine.matchAll(/`([^`]+)`/g)]
    .map((m) => m[1])
    .slice(1);
  assert.deepEqual(listed, [...FINDING_SEVERITIES]);
});
