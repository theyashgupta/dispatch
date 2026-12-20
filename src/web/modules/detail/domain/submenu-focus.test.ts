import test from "node:test";
import assert from "node:assert/strict";
import { keepOpenOnParentMenuFocus } from "./submenu-focus.js";

/** Run the handler on a target with the given role and tell if it kept the submenu open. */
function keptOpen(target: unknown): boolean {
  let prevented = false;
  keepOpenOnParentMenuFocus({
    target,
    preventDefault: () => {
      prevented = true;
    },
  });
  return prevented;
}

/** A focus target with a role attribute. */
function withRole(role: string | null): unknown {
  return { getAttribute: (name: string) => (name === "role" ? role : null) };
}

void test("focus on the parent menu keeps the submenu open", () => {
  assert.equal(keptOpen(withRole("menu")), true);
});

void test("focus on a sibling item or on no element closes the submenu", () => {
  assert.equal(keptOpen(withRole("menuitem")), false);
  assert.equal(keptOpen(withRole(null)), false);
  assert.equal(keptOpen(null), false);
  assert.equal(keptOpen({}), false);
});
