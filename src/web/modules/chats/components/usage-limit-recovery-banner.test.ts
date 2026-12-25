import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UsageLimitRecoveryBanner } from "./UsageLimitRecoveryBanner.js";

test("only limited chats have a neutral reset action and the composer remains available", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10000 });
  const render = (
    limited: boolean,
    reset?: number,
    autoResume = false,
    saving = false,
  ) =>
    renderToStaticMarkup(
      createElement(UsageLimitRecoveryBanner, {
        limited,
        recovery:
          reset === undefined
            ? undefined
            : { resetAt: new Date(reset).toISOString(), autoResume },
        saving,
        onChange: () => {},
      }),
    );
  assert.equal(render(false, 12000), "");
  assert.match(
    render(true),
    /Reset time unavailable; send a message to try again/,
  );
  assert.doesNotMatch(render(true), /button|Claude/);
  assert.match(render(true, 12000), /Resets .*Resume at reset/);
  assert.match(render(true, 12000, true), /Resumes .*Cancel auto-resume/);
  assert.match(render(true, 9000), /Reset .*Resume now/);
  assert.match(render(true, 12000, false, true), /disabled.*Saving\.\.\./);
});
