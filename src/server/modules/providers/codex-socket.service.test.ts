import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeCodex } from "../../test-support/fake-codex-app-server.js";
import { connectSocket } from "./codex-socket.service.js";

test(
  "a masked pong echoes the ping and a local close is quiet",
  { timeout: 5000 },
  async (t) => {
    const fake = await fakeCodex();
    t.after(() => fake.close());
    const socket = await connectSocket(
      fake.path,
      () => assert.fail(),
      () => assert.fail(),
    );
    await fake.ping();
    socket.close();
    await fake.disconnected();
  },
);
