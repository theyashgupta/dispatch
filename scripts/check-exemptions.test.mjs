import test from "node:test";
import assert from "node:assert/strict";
import { checkEntries, findInlineDisables } from "./check-exemptions.mjs";
import { GATE_EXEMPTIONS } from "./gate-exemptions.mjs";

void test("a good entry passes", () => {
  const exemptions = { g: [{ file: "a.ts", reason: "legacy" }] };
  assert.deepEqual(
    checkEntries(exemptions, () => true),
    [],
  );
});

void test("a missing file, an empty reason and a duplicate fail", () => {
  const exemptions = {
    g: [
      { file: "gone.ts", reason: "legacy" },
      { file: "a.ts", reason: " " },
      { file: "a.ts", reason: "legacy" },
    ],
  };
  assert.deepEqual(
    checkEntries(exemptions, (file) => file !== "gone.ts"),
    [
      "g: gone.ts does not exist. Remove the entry.",
      "g: a.ts has no reason. Add one.",
      "g: the list has a.ts two times. Remove one entry.",
    ],
  );
});

void test("every entry of the real list has a reason", () => {
  assert.deepEqual(
    checkEntries(GATE_EXEMPTIONS, () => true),
    [],
  );
});

void test("an inline disable of a guarded rule fails", () => {
  const text = [
    "// eslint-disable-next-line syntax/restricted-syntax",
    "/* oxlint-disable boundaries/dependencies */",
    "// eslint-disable-line no-console, local/rule -- reason",
  ].join("\n");
  assert.deepEqual(findInlineDisables("a.ts", text), [
    "a.ts:1",
    "a.ts:2",
    "a.ts:3",
  ]);
});

for (const linter of ["eslint", "oxlint"]) {
  for (const form of ["disable", "disable-line", "disable-next-line"]) {
    const directive = `${linter}-${form}`;
    void test(`${directive} rejects blanket and hook rule disables`, () => {
      for (const rules of [
        "",
        "-- reason",
        "react/exhaustive-deps",
        "react-hooks/exhaustive-deps",
        "exhaustive-deps",
        "react/rules-of-hooks",
        "react-hooks/rules-of-hooks",
        "rules-of-hooks",
        "no-console,react/rules-of-hooks -- reason",
        "react/refs, exhaustive-deps, no-console",
      ]) {
        const line =
          form === "disable"
            ? `/* ${directive} ${rules} */`
            : `// ${directive} ${rules}`;
        assert.deepEqual(findInlineDisables("a.ts", line), ["a.ts:1"], line);
      }
    });
  }
}

void test("a hook rule anywhere in a block disable fails", () => {
  const text = [
    "/* eslint-disable no-console,",
    "   react-hooks/exhaustive-deps */",
    "/* oxlint-disable no-console */ /* oxlint-disable rules-of-hooks */",
  ].join("\n");
  assert.deepEqual(findInlineDisables("a.ts", text), ["a.ts:1", "a.ts:3"]);
});

void test("a disable of another rule passes", () => {
  const text = [
    "// eslint-disable-next-line @typescript-eslint/no-explicit-any",
    "// oxlint-disable-next-line react/refs -- react/rules-of-hooks is only in the reason",
    "/* eslint-disable react-hooks/exhaustive-deps-extra */",
    "// oxlint-disable-next-line no-console -- syntax/ is named only in the reason",
  ].join("\n");
  assert.deepEqual(findInlineDisables("a.ts", text), []);
});
