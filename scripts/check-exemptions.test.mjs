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

void test("inline disables reject blanket and guarded rules and ignore reasons", () => {
  const cases = [
    [
      "/* eslint-disable no-console,\n   boundaries/dependencies */\n// oxlint-disable-next-line react/rules-of-hooks",
      ["a.ts:1", "a.ts:3"],
    ],
    [
      "/* eslint-disable no-console,\n   react-hooks/exhaustive-deps */",
      ["a.ts:1"],
    ],
    [
      "/* oxlint-disable no-console */ /* oxlint-disable rules-of-hooks */",
      ["a.ts:1"],
    ],
    [
      "const value = 1;\n// eslint-disable-next-line syntax/restricted-syntax",
      ["a.ts:2"],
    ],
  ];
  for (const linter of ["eslint", "oxlint"]) {
    for (const form of ["disable", "disable-line", "disable-next-line"]) {
      const directive = `${linter}-${form}`;
      for (const [rules, rejected] of [
        ["", true],
        ["-- reason", true],
        ["- reason", true],
        ["-", true],
        ["syntax/restricted-syntax", true],
        ["boundaries/dependencies", true],
        ["no-console, local/rule -- reason", true],
        ["a--b, boundaries/dependencies", true],
        ["react/exhaustive-deps", true],
        ["react-hooks/exhaustive-deps", true],
        ["exhaustive-deps", true],
        ["react/rules-of-hooks", true],
        ["react-hooks/rules-of-hooks", true],
        ["rules-of-hooks", true],
        ["no-console,react/rules-of-hooks -- reason", true],
        ["react/refs, exhaustive-deps, no-console", true],
        ["react-hooks/exhaustive-deps;", true],
        ["react-hooks/exhaustive-deps.", true],
        ["react-hooks/exhaustive-deps:", true],
        ["react-hooks/exhaustive-deps-x", true],
        ["react-hooks/exhaustive-deps/x", true],
        ["react-hooks/exhaustive-deps(reason)", true],
        ["react-hooks/exhaustive-deps-extra", true],
        ["react/rules-of-hooks-extra", true],
        ["@typescript-eslint/no-explicit-any", false],
        ["react/refs -- react/rules-of-hooks is only in the reason", false],
        ["no-console -- syntax/ is named only in the reason", false],
        ["no-console - boundaries/dependencies is only in the reason", true],
        ["no-console - r, boundaries/dependencies", true],
        ["no-console --r, boundaries/dependencies", true],
        ["a--b", false],
      ]) {
        const line =
          form === "disable"
            ? `/* ${directive} ${rules} */`
            : `// ${directive} ${rules}`;
        cases.push([line, rejected ? ["a.ts:1"] : []]);
      }
    }
  }
  for (const [text, expected] of cases) {
    assert.deepEqual(findInlineDisables("a.ts", text), expected, text);
  }
});
