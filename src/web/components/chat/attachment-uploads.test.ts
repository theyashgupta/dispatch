import assert from "node:assert/strict";
import test from "node:test";
import { uploadQueue } from "./attachment-uploads.js";

const file = new File(["hello"], "hello.txt");
const ready = {
  name: file.name,
  size: file.size,
  kind: "text" as const,
  mime: "text/plain",
  uploadId: "new",
};

for (const error of ["network", "413", "500"]) {
  test(
    error + " blocks sending until one retry of the original file succeeds",
    async () => {
      let calls = 0;
      const states: string[] = [];
      const queue = uploadQueue((value) => {
        assert.equal(value, file);
        if (++calls === 1) return Promise.reject(new Error(error));
        return Promise.resolve(ready);
      });
      queue.listen((_, state) => states.push(state.status));
      const item = { id: "item", file };
      await queue.start(item);
      assert.equal(states.at(-1), "failed");
      const retry = queue.start(item);
      await queue.start(item);
      await retry;
      assert.equal(calls, 2);
      assert.equal(states.at(-1), "ready");
    },
  );
}

test("three jobs run at once and removal and unmount ignore late replies", async () => {
  const signals: AbortSignal[] = [];
  let resolve!: (value: typeof ready) => void;
  const reply = new Promise<typeof ready>((done) => {
    resolve = done;
  });
  let updates = 0;
  const queue = uploadQueue((_, signal) => {
    signals.push(signal);
    return reply;
  });
  queue.listen(() => updates++);
  const jobs = ["a", "b", "c", "d"].map((id) => queue.start({ id, file }));
  assert.equal(signals.length, 3);
  queue.remove("a");
  assert.ok(signals[0].aborted);
  queue.clear();
  const before = updates;
  resolve(ready);
  await Promise.all(jobs);
  assert.equal(updates, before);
  assert.equal(updates, 4);
  assert.ok(signals.every((signal) => signal.aborted));
});

test("F10 a queue can bind its listener after initialization and detach on cleanup", async () => {
  const queue = uploadQueue(() => Promise.resolve(ready));
  const states: string[] = [];
  queue.listen((_, state) => states.push(state.status));
  await queue.start({ id: "one", file });
  queue.clear();
  await queue.start({ id: "two", file });
  assert.deepEqual(states, ["uploading", "ready"]);
});
