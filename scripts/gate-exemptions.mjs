const legacyContainer =
  "Legacy container that renders a host element with a className. Move the layout into a component in its own change.";

export const GATE_EXEMPTIONS = {
  "web-layout": [
    {
      file: "src/web/modules/board/components/CardView.tsx",
      reason:
        "A component whose name ends in View. A rename touches many importers, so it waits for its own change.",
    },
    {
      file: "src/web/lib/with-timeout.ts",
      reason:
        "A helper in src/web/lib that is not a configured client. It moves when the standard names a place for it.",
    },
    {
      file: "src/web/lib/with-timeout.test.ts",
      reason: "The test of with-timeout.ts. It moves with its subject.",
    },
  ],
  "companion-tests": [
    {
      file: "src/web/modules/board/domain/split-sizes.ts",
      reason:
        "A legacy domain file with no test. The test is added in its own change.",
    },
  ],
  "container-host-class": [
    "src/web/modules/boards/containers/BoardSettingsFormContainer.tsx",
    "src/web/modules/card-actions/containers/ReviewStartContainer.tsx",
    "src/web/modules/detail/containers/DetailPanelContainer.tsx",
    "src/web/modules/pull-requests/containers/PrDetailContainer.tsx",
    "src/web/modules/pull-requests/containers/PrReviewChatContainer.tsx",
    "src/web/modules/pull-requests/containers/PrReviewContainer.tsx",
    "src/web/modules/pull-requests/containers/PullRequestsContainer.tsx",
  ].map((file) => ({ file, reason: legacyContainer })),
  "inline-disable": [
    {
      file: "src/web/routeTree.gen.ts",
      reason:
        "TanStack Router generates this file with a bare disable comment. Lint ignores the file.",
    },
  ],
  "column-writer": [
    {
      file: "src/server/services/orchestration/card-move.ts",
      reason:
        "The move of a card by the user. It moves behind the card status module in its own change.",
    },
    {
      file: "src/server/services/orchestration/start-session.ts",
      reason:
        "The start and the attach of a session write the column with the session fields. They move behind the card status module in their own change.",
    },
    {
      file: "src/server/services/orchestration/reset.ts",
      reason:
        "The reset writes the column when it clears the session. It moves behind the card status module in its own change.",
    },
    {
      file: "src/server/modules/archive/data/archive.repository.ts",
      reason:
        "The unwind and the restore of a group write the column of each member. They move behind the card status module in their own change.",
    },
    {
      file: "src/server/services/orchestration/supervisor-record.ts",
      reason:
        "The permission wait writes the column until it moves under the card status module in its own change.",
    },
  ],
  "error-status": [
    {
      file: "src/server/routes/remote-auth-gate.ts",
      reason:
        "Express middleware that answers before a route runs, so no typed error handler is in place yet.",
    },
    {
      file: "src/server/routes/viewer-page.route.ts",
      reason:
        "The 404 is sent in the sendFile callback after the handler returned, so a thrown typed error does not reach the error handler.",
    },
  ],
};

/**
 * Return the exempt files of one gate.
 *
 * @remarks
 * The script gates and `oxlint.config.ts` read this one list, so `scripts/check-exemptions.mjs` can check every exemption in one place.
 */
export function exemptFiles(gate) {
  return GATE_EXEMPTIONS[gate].map((entry) => entry.file);
}
