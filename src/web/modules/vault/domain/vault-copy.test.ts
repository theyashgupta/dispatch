import { test } from "node:test";
import assert from "node:assert/strict";
import {
  vaultReadErrorCopy,
  vaultAddErrorCopy,
  vaultPurposeErrorCopy,
  vaultValueErrorCopy,
} from "./vault-copy.js";

test("add errors map to their copy and unknown codes to the fallback", () => {
  assert.match(vaultAddErrorCopy("invalid-name"), /uppercase letters/);
  assert.equal(
    vaultAddErrorCopy("name-exists"),
    "A key with this name already exists.",
  );
  assert.equal(
    vaultAddErrorCopy("invalid-purpose"),
    "Enter a one-line purpose.",
  );
  assert.equal(vaultAddErrorCopy("nope"), "Couldn't add key, try again.");
});

test("value errors map to their copy and unknown codes to the fallback", () => {
  assert.equal(vaultValueErrorCopy("missing-value"), "Enter a value.");
  assert.match(vaultValueErrorCopy("invalid-value"), /single line/);
  assert.match(vaultValueErrorCopy("not-found"), /no longer exists/);
  assert.equal(vaultValueErrorCopy("nope"), "Couldn't save value, try again.");
});

test("purpose errors map to their copy and unknown codes to the fallback", () => {
  assert.equal(
    vaultPurposeErrorCopy("invalid-purpose"),
    "Enter a one-line purpose.",
  );
  assert.match(vaultPurposeErrorCopy("not-found"), /no longer exists/);
  assert.equal(
    vaultPurposeErrorCopy("nope"),
    "Couldn't update purpose, try again.",
  );
});

test("an unreadable vault maps to the restart copy in each map", () => {
  for (const copy of [
    vaultAddErrorCopy,
    vaultValueErrorCopy,
    vaultPurposeErrorCopy,
  ]) {
    assert.match(copy("vault-unreadable"), /can't read the vault folder/);
  }
});

test("both forbidden vault reads explain where values can be viewed", () => {
  for (const which of ["current", "previous"] as const) {
    assert.equal(
      vaultReadErrorCopy(which, "forbidden"),
      "You can only view vault values on the Mac running Dispatch.",
    );
    assert.doesNotMatch(vaultReadErrorCopy(which, "generic"), /Mac/);
  }
});
