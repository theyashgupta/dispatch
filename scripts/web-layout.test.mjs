import test from "node:test";
import assert from "node:assert/strict";
import { findLayoutBreaks, isWebLayoutPath } from "./web-layout.mjs";

const placed = [
  "src/web/main.tsx",
  "src/web/routes/today.{-$id}.lazy.tsx",
  "src/web/modules/today/index.ts",
  "src/web/modules/today/views/TodayView.tsx",
  "src/web/modules/today/containers/TodayContainer.tsx",
  "src/web/modules/today/containers/use-today-actions.ts",
  "src/web/modules/board/components/dnd/DragLayer.tsx",
  "src/web/modules/board/components/card-flip.test.ts",
  "src/web/modules/today/hooks/use-focus.ts",
  "src/web/modules/today/hooks/scroll-into-view.ts",
  "src/web/modules/today/domain/today-view.ts",
  "src/web/modules/today/domain/today-view.test.ts",
  "src/web/modules/today/queries/today-queries.ts",
  "src/web/components/ui/button.tsx",
  "src/web/components/ui/hooks/use-media-query.ts",
  "src/web/components/chat/ChatRow.tsx",
  "src/web/queries/board-api.ts",
  "src/web/lib/http.ts",
  "src/web/lib/app-store-board.test.ts",
  "src/web/styles/tokens.css",
  "src/web/viewer/heading-ids.ts",
];

const misplaced = [
  "src/web/modules/today/utils/sort.ts",
  "src/web/modules/today/helpers.ts",
  "src/web/modules/today/views/TodayPage.tsx",
  "src/web/modules/today/containers/TodayList.tsx",
  "src/web/modules/today/components/TodayView.tsx",
  "src/web/modules/today/components/TodayContainer.tsx",
  "src/web/modules/today/domain/TodayRule.tsx",
  "src/web/modules/today/domain/sortRule.ts",
  "src/web/modules/Today/index.ts",
  "src/web/components/SharedView.tsx",
  "src/web/lib/with-timeout.ts",
  "src/web/helpers.ts",
];

for (const rel of placed) {
  void test(`${rel} has a place`, () => {
    assert.equal(isWebLayoutPath(rel), true);
  });
}

for (const rel of misplaced) {
  void test(`${rel} has no place`, () => {
    assert.equal(isWebLayoutPath(rel), false);
  });
}

void test("an exempt break passes and a new break fails", () => {
  const { breaks, stale } = findLayoutBreaks(
    ["src/web/lib/with-timeout.ts", "src/web/helpers.ts", "src/web/main.tsx"],
    ["src/web/lib/with-timeout.ts"],
  );
  assert.deepEqual(breaks, ["src/web/helpers.ts"]);
  assert.deepEqual(stale, []);
});

void test("an exemption that matches no break is stale", () => {
  const { breaks, stale } = findLayoutBreaks(
    ["src/web/main.tsx"],
    ["src/web/lib/with-timeout.ts"],
  );
  assert.deepEqual(breaks, []);
  assert.deepEqual(stale, ["src/web/lib/with-timeout.ts"]);
});

void test("paths outside src/web are not judged", () => {
  const { breaks } = findLayoutBreaks(["src/server/x.ts", "README.md"], []);
  assert.deepEqual(breaks, []);
});
