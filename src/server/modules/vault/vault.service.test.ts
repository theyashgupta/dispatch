import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { after, test, type TestContext } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const {
  createKey,
  clearValue,
  importFromEnvVault,
  listKeys,
  readCurrent,
  readPrevious,
  sealVaultModes,
  setValue,
} = await import("./vault.service.js");

const vaultDir = path.join(env.dispatchDir, "vault");
const sealedFiles = [
  "values.env",
  "previous.env",
  "vault.json",
  "schema.keys",
].map((name) => path.join(vaultDir, name));
const modeOf = (file: string) => fs.statSync(file).mode & 0o777;

/** Create a sealed vault with all four files, so each seal test can run alone. */
async function sealedVault(name: string): Promise<void> {
  await createKey({ name, purpose: "p", value: "sealed-value" });
  await setValue(name, "sealed-value-2");
  fs.chmodSync(vaultDir, 0o700);
  for (const file of sealedFiles) fs.chmodSync(file, 0o600);
}

after(() => env.cleanup());

test("clearValue removes the value and keeps the key listed, not filled", async () => {
  await createKey({ name: "GITHUB_TOKEN", purpose: "gh purpose", value: "v1" });
  await createKey({ name: "OTHER", purpose: "other", value: "keep-me" });
  const result = await clearValue("GITHUB_TOKEN");
  assert.equal(result.ok, true);
  const keys = await listKeys();
  const github = keys.find((k) => k.name === "GITHUB_TOKEN");
  assert.equal(github?.filled, false);
  assert.equal(github?.purpose, "gh purpose");
  assert.deepEqual(await readCurrent("GITHUB_TOKEN"), {
    ok: false,
    error: "not-found",
  });
  assert.deepEqual(await readCurrent("OTHER"), { ok: true, value: "keep-me" });
  assert.equal(keys.find((k) => k.name === "OTHER")?.filled, true);
});

test("clearValue leaves a longer sibling name untouched", async () => {
  await createKey({ name: "GITHUB_TOKEN_EXTRA", purpose: "x", value: "sib" });
  await setValue("GITHUB_TOKEN", "v2");
  await clearValue("GITHUB_TOKEN");
  assert.deepEqual(await readCurrent("GITHUB_TOKEN_EXTRA"), {
    ok: true,
    value: "sib",
  });
});

test("clearValue keeps the schema line for the key", () => {
  const schema = fs.readFileSync(
    path.join(env.dispatchDir, "vault", "schema.keys"),
    "utf8",
  );
  assert.match(schema, /^GITHUB_TOKEN=\s+# gh purpose {2}\[empty\]$/m);
});

test("clearValue reports an unknown key", async () => {
  assert.deepEqual(await clearValue("MISSING_KEY"), {
    ok: false,
    error: "not-found",
  });
});

test("clearValue also forgets the replaced value", async () => {
  await createKey({ name: "PREV_TOKEN", purpose: "p", value: "old-value" });
  await setValue("PREV_TOKEN", "new-value");
  assert.deepEqual(await readPrevious("PREV_TOKEN"), {
    ok: true,
    value: "old-value",
  });
  await clearValue("PREV_TOKEN");
  assert.deepEqual(await readPrevious("PREV_TOKEN"), {
    ok: false,
    error: "not-found",
  });
  const key = (await listKeys()).find((k) => k.name === "PREV_TOKEN");
  assert.equal(key?.hasPrevious, false);
});

test("sealVaultModes sets each wider mode back to the sealed mode", async () => {
  await sealedVault("SEAL_WIDE");
  for (const file of sealedFiles) fs.chmodSync(file, 0o666);
  fs.chmodSync(vaultDir, 0o777);
  await sealVaultModes();
  assert.equal(modeOf(vaultDir), 0o700);
  for (const file of sealedFiles) assert.equal(modeOf(file), 0o600, file);
});

test("sealVaultModes leaves a sealed file unchanged", async (t) => {
  await sealedVault("SEAL_KEEP");
  const times = () =>
    sealedFiles.map((file) => {
      const { mtimeMs, ctimeMs } = fs.statSync(file);
      return { mtimeMs, ctimeMs };
    });
  const before = times();
  const chmod = t.mock.method(fsp, "chmod");
  await sealVaultModes();
  assert.equal(chmod.mock.callCount(), 0);
  assert.deepEqual(times(), before);
});

test("sealVaultModes logs one warning and does not throw when chmod fails", async (t) => {
  await sealedVault("SEAL_FAIL");
  const values = path.join(vaultDir, "values.env");
  fs.chmodSync(values, 0o644);
  t.after(() => fs.chmodSync(values, 0o600));
  t.mock.method(fsp, "chmod", () =>
    Promise.reject(Object.assign(new Error("denied"), { code: "EPERM" })),
  );
  const warn = t.mock.method(console, "warn", () => {});
  await sealVaultModes();
  assert.equal(warn.mock.callCount(), 1);
  const message = String(warn.mock.calls[0]?.arguments[0]);
  assert.match(message, /values\.env: EPERM$/);
  assert.doesNotMatch(message, /sealed-value/);
});

test(
  "a write fails and changes no file when values.env cannot be read",
  {
    skip: process.getuid?.() === 0,
  },
  async (t) => {
    await sealedVault("UNREADABLE");
    const values = path.join(vaultDir, "values.env");
    const snapshot = () =>
      sealedFiles.map((file) => ({
        bytes: fs.readFileSync(file, "base64"),
        mtimeMs: fs.statSync(file).mtimeMs,
      }));
    const before = snapshot();
    fs.chmodSync(values, 0o000);
    t.after(() => fs.chmodSync(values, 0o600));
    const warn = t.mock.method(console, "warn", () => {});
    await assert.rejects(setValue("UNREADABLE", "new-value"));
    await assert.rejects(
      createKey({ name: "SECOND", purpose: "p", value: "x" }),
    );
    fs.chmodSync(values, 0o600);
    assert.deepEqual(snapshot(), before);
    const lines = warn.mock.calls.map((c) => String(c.arguments[0]));
    assert.ok(lines.length > 0);
    assert.ok(lines.every((l) => l.includes("values.env") && /EACCES/.test(l)));
    assert.ok(lines.every((l) => !/sealed-value|new-value/.test(l)));
  },
);

test(
  "an import logs one warning and writes nothing when the vault cannot be read",
  { skip: process.getuid?.() === 0 },
  async (t) => {
    await sealedVault("IMPORT_LOCKED");
    const { ENV_VAULT_SCHEMA_PATH } =
      await import("../../shared/config/index.js");
    fs.mkdirSync(path.dirname(ENV_VAULT_SCHEMA_PATH), { recursive: true });
    fs.writeFileSync(ENV_VAULT_SCHEMA_PATH, "NEW_ONE=  # p\n");
    t.after(() => fs.rmSync(ENV_VAULT_SCHEMA_PATH, { force: true }));
    fs.chmodSync(vaultDir, 0o000);
    t.after(() => fs.chmodSync(vaultDir, 0o700));
    const warn = t.mock.method(console, "warn", () => {});
    await assert.rejects(importFromEnvVault());
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /EACCES$/);
  },
);

/** Put a link to a file outside the vault in place of a sealed file, and put the file back after the test. */
function linkOut(
  t: TestContext,
  file: string,
): { target: string; isIntact: () => boolean } {
  const saved = fs.readFileSync(file);
  const target = path.join(env.root, `outside-${path.basename(file)}`);
  fs.writeFileSync(target, "OUTSIDE\n");
  fs.chmodSync(target, 0o644);
  fs.rmSync(file);
  fs.symlinkSync(target, file);
  t.after(() => {
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, saved, { mode: 0o600 });
    fs.rmSync(target, { force: true });
  });
  return {
    target,
    isIntact: () =>
      fs.lstatSync(file).isSymbolicLink() &&
      fs.readFileSync(target, "utf8") === "OUTSIDE\n" &&
      modeOf(target) === 0o644,
  };
}

for (const sealed of sealedFiles) {
  test(`a write refuses ${path.basename(sealed)} as a symbolic link and changes no file`, async (t) => {
    await sealedVault("LINKED");
    const others = sealedFiles.filter((file) => file !== sealed);
    const snapshot = () =>
      others.map((file) => fs.readFileSync(file, "base64"));
    const before = snapshot();
    const link = linkOut(t, sealed);
    const warn = t.mock.method(console, "warn", () => {});
    await assert.rejects(setValue("LINKED", "linked-value"), {
      name: "VaultUnreadableError",
    });
    assert.ok(link.isIntact());
    assert.deepEqual(snapshot(), before);
    assert.equal(warn.mock.callCount(), 1);
    const message = String(warn.mock.calls[0]?.arguments[0]);
    assert.ok(message.includes(sealed));
    assert.doesNotMatch(message, /sealed-value|linked-value|OUTSIDE/);
  });
}

test("a read refuses the values file as a symbolic link", async (t) => {
  await sealedVault("LINK_READ");
  linkOut(t, sealedFiles[0]);
  await assert.rejects(readCurrent("LINK_READ"), {
    name: "VaultUnreadableError",
  });
});

test("sealVaultModes does not change the mode of a symbolic link target", async (t) => {
  await sealedVault("LINK_SEAL");
  const link = linkOut(t, sealedFiles[0]);
  const warn = t.mock.method(console, "warn", () => {});
  await sealVaultModes();
  assert.ok(link.isIntact());
  assert.equal(warn.mock.callCount(), 1);
  assert.ok(String(warn.mock.calls[0]?.arguments[0]).includes(sealedFiles[0]));
});

test("a dangling link in place of the values file stays missing", async (t) => {
  await sealedVault("DANGLING");
  const values = sealedFiles[0];
  const saved = fs.readFileSync(values);
  const target = path.join(env.root, "dangling-target");
  fs.rmSync(values);
  fs.symlinkSync(target, values);
  t.after(() => {
    fs.rmSync(values, { force: true });
    fs.writeFileSync(values, saved, { mode: 0o600 });
  });
  assert.deepEqual(await readCurrent("DANGLING"), {
    ok: false,
    error: "not-found",
  });
  assert.equal((await setValue("DANGLING", "fresh")).ok, true);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.lstatSync(values).isSymbolicLink(), false);
  assert.deepEqual(await readCurrent("DANGLING"), { ok: true, value: "fresh" });
});
