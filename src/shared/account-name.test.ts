import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accountDisplayNames,
  cleanAccountLabel,
  maskEmail,
  maskStoredEmails,
} from "./account-name.js";

test("maskEmail keeps two characters of a long local part and the domain", () => {
  assert.equal(maskEmail("abigail@example.com"), "ab***@example.com");
});

test("maskEmail never prints the whole local part of a short email", () => {
  assert.equal(maskEmail("ab@example.com"), "a***@example.com");
  assert.equal(maskEmail("a@example.com"), "***@example.com");
});

test("maskEmail hides a string that is not an email", () => {
  assert.equal(maskEmail("Not signed in"), "***");
});

test("cleanAccountLabel trims, joins spaces and removes control characters", () => {
  assert.equal(cleanAccountLabel("  Work\n\tlaptop \u0007 "), "Work laptop");
  assert.equal(cleanAccountLabel(" \n "), undefined);
  assert.equal(cleanAccountLabel("Work‮pot​"), "Work pot");
});

test("a stored text names each known email and masks an unknown one", () => {
  const names = new Map([
    ["work@example.com", "Work"],
    ["a@example.com", 'Team "A"'],
  ]);
  assert.equal(
    maskStoredEmails(
      "work@example.com to gone@example.com, session action",
      names,
    ),
    "Work to go***@example.com, session action",
  );
  assert.equal(
    maskStoredEmails("ba@example.com and a@example.com.", names),
    'b***@example.com and Team "A".',
  );
  const json = maskStoredEmails(
    '{"trigger":"surface","from":"Default","to":"a@example.com","sessions":2}',
    names,
  );
  assert.deepEqual(JSON.parse(json), {
    trigger: "surface",
    from: "Default",
    to: 'Team "A"',
    sessions: 2,
  });
  const clean = "Default to wo***@example.com, session action";
  assert.equal(maskStoredEmails(clean, names), clean);
});

test("a label wins over the masked email and Default", () => {
  const names = accountDisplayNames([
    { id: "a1a1a1a1-1", email: "alpha@example.com", label: "Work" },
    { id: "b2b2b2b2-2", email: "bravo@example.com" },
    { id: "default", email: "home@example.com", isDefault: true },
  ]);
  assert.equal(names.get("a1a1a1a1-1"), "Work");
  assert.equal(names.get("b2b2b2b2-2"), "br***@example.com");
  assert.equal(names.get("default"), "Default");
});

test("two accounts with the same masked email get a stable id suffix", () => {
  const accounts = [
    { id: "a1a1a1a1-1", email: "abcd@example.com" },
    { id: "b2b2b2b2-2", email: "abxy@example.com" },
    { id: "c3c3c3c3-3", email: "carol@example.com" },
  ];
  const names = accountDisplayNames(accounts);
  assert.equal(names.get("a1a1a1a1-1"), "ab***@example.com (a1a1)");
  assert.equal(names.get("b2b2b2b2-2"), "ab***@example.com (b2b2)");
  assert.equal(names.get("c3c3c3c3-3"), "ca***@example.com");
  assert.deepEqual(accountDisplayNames([...accounts].reverse()), names);
});

test("ids with the same first four characters get a longer suffix", () => {
  const accounts = [
    { id: "abcd1111-1", email: "alice@example.com" },
    { id: "abcd2222-2", email: "alfred@example.com" },
    { id: "abcd2299-3", email: "albert@example.com" },
  ];
  const names = accountDisplayNames(accounts);
  assert.equal(names.get("abcd1111-1"), "al***@example.com (abcd111)");
  assert.equal(names.get("abcd2222-2"), "al***@example.com (abcd222)");
  assert.equal(names.get("abcd2299-3"), "al***@example.com (abcd229)");
  assert.deepEqual(accountDisplayNames([...accounts].reverse()), names);
});

test("two accounts with the same label get a stable id suffix", () => {
  const names = accountDisplayNames([
    { id: "a1a1a1a1-1", email: "alpha@example.com", label: "Team" },
    { id: "b2b2b2b2-2", email: "bravo@example.com", label: "Team" },
  ]);
  assert.equal(names.get("a1a1a1a1-1"), "Team (a1a1)");
  assert.equal(names.get("b2b2b2b2-2"), "Team (b2b2)");
});
