import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const ID_RE =
  /\b(?:PANEL|WR|MARK|TERM|RESIL|REVIEW|ATTN|BUG|IN|ORCH|SYNC|LIFE|MODAL|BOARD|SEC|T)-\d+[a-z]?(?:-\d+[a-z]?)?|\bNEW-\d+|\bRATIFIED\b/g;

const FROZEN_COUNT = 142;

const SRC_DIR = "src";
const SKIP_DIR = join("src", "web", "dist");
const DOCS_PATH = join("docs", "ARCHITECTURE.md");
const BASELINE_PATH = join("scripts", "invariant-baseline.txt");
const TOKENS_PATH = join("src", "web", "styles", "tokens.css");
const WEB_DIR = join("src", "web");
const COLUMN_META_PATH = join("src", "shared", "column-accent.ts");
const PRIORITY_DOT_PATH = join(
  "src",
  "web",
  "components",
  "badges",
  "priority-dot.ts",
);
const SOURCE_ACCENT_PATH = join(
  "src",
  "web",
  "components",
  "badges",
  "source-accent.ts",
);
const TERMINAL_CLIENT_PATHS = [
  join("src", "web", "terminal-main.ts"),
  join("src", "web", "terminal.html"),
];
const BOARD_STORE_PATH = join("src", "server", "store", "board.store.ts");
const CARD_ATTENTION_PATH = join("src", "shared", "card-attention.ts");

const ATTENTION_FIELDS = ["startError", "sessionLost", "cleanupBlocked"];

const ATTENTION_EXPORTS = ["needsAttention"];

const STATUS_COLOR_PALETTE_TOKENS = [
  "--prio-urgent",
  "--prio-high",
  "--prio-medium",
  "--prio-low",
  "--col-todo",
  "--col-in-progress",
  "--col-needs-input",
  "--col-agent-done",
  "--col-in-review",
  "--col-done",
  "--status-ok",
  "--status-stale",
  "--status-down",
  "--status-running",
  "--status-idle",
  "--status-waiting",
  "--status-stopped",
  "--status-errored",
  "--src-github",
  "--src-linear",
  "--src-meeting",
  "--src-calendar",
  "--src-agent",
];
const STEPS_PATH = join(
  "src",
  "server",
  "services",
  "orchestration",
  "steps.ts",
);
const CHAT_STREAM_PATH = join(
  "src",
  "server",
  "modules",
  "chats",
  "chat-stream.service.ts",
);

const PROJECTION_FIELDS = [
  "tmuxSession",
  "ttydPort",
  "hookToken",
  "claudeSessionId",
  "workspacePath",
  "workspace",
];

const ENTITY_FIELDS = ["sessions", "activeSessionId"];

const SESSION_FIELDS = [...PROJECTION_FIELDS, ...ENTITY_FIELDS];

const SANCTIONED_WRITERS = [
  { name: "setActiveSession", fields: SESSION_FIELDS },
  { name: "migrateCardsToSessionEntity", fields: ENTITY_FIELDS },
  { name: "removeSessionRecord", fields: ENTITY_FIELDS },
];

const CLEANUP_MIRROR_FIELDS = [
  "cleanupDueAt",
  "cleanupWarning",
  "cleanupBlocked",
];

const CLEANUP_SANCTIONED_WRITERS = [
  { name: "moveCardManual", fields: ["cleanupDueAt"] },
  { name: "recordCleanupWarning", fields: ["cleanupWarning", "cleanupDueAt"] },
  {
    name: "finishCleanup",
    fields: ["cleanupWarning", "cleanupBlocked", "cleanupDueAt"],
  },
  { name: "recordCleanupBlocked", fields: ["cleanupBlocked"] },
  { name: "clearCleanupBlocked", fields: ["cleanupBlocked"] },
  { name: "clearCleanupDue", fields: ["cleanupDueAt"] },
  { name: "restoreCleanupDue", fields: ["cleanupDueAt"] },
  { name: "noteCleanupWarning", fields: ["cleanupWarning"] },
  {
    name: "pruneStaleWarnedSessions",
    fields: ["cleanupWarning", "cleanupBlocked", "cleanupDueAt"],
  },
  {
    name: "resetCard",
    fields: ["cleanupWarning", "cleanupBlocked", "cleanupDueAt"],
  },
];

function walkSrc(dir, extRe = /\.(ts|tsx)$/) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (full === SKIP_DIR) continue;
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkSrc(full, extRe));
    else if (extRe.test(full)) out.push(full);
  }
  return out;
}

/**
 * File-scoped embedded-terminal-client fence (`NEW-20`). The fenced subject is exactly
 * `TERMINAL_CLIENT_PATHS` — there is no terminal-client directory on disk, so this names paths
 * rather than a glob. `TerminalRegion.tsx` (the panel container that renders the terminal
 * `<iframe>`) is a different file and is NOT fenced.
 * @remarks This leg detects the fence's SUBJECT SET silently changing — a rename, a deletion, or
 * a new sibling terminal-client file appearing beside the fenced two. It does NOT and CANNOT
 * detect an edit to the CONTENTS of a fenced file: `check-invariants.mjs`'s entire mechanism is
 * point-in-time pattern matching against the current tree, with zero `git diff`/`execSync` calls
 * anywhere in this file. Proving the fenced files' CONTENTS are unchanged since a given commit is
 * a separate, on-demand `git diff <base-sha>..HEAD -- src/web/terminal-main.ts
 * src/web/terminal.html` run — see docs/ARCHITECTURE.md#design-system-invariants for the split.
 * @see docs/ARCHITECTURE.md#design-system-invariants
 * @returns Violation report lines: a missing/renamed fenced path (SUBJECT PRESENT), or a new
 * `terminal*` sibling file outside the fence (SUBJECT COMPLETE).
 */
function checkTerminalFence() {
  const violations = [];
  for (const path of TERMINAL_CLIENT_PATHS) {
    if (!existsSync(path)) {
      violations.push(
        `${path}: file not found — NEW-20's fenced terminal-client subject is missing or renamed`,
      );
    }
  }
  if (existsSync(WEB_DIR)) {
    for (const entry of readdirSync(WEB_DIR)) {
      if (!entry.startsWith("terminal")) continue;
      const full = join(WEB_DIR, entry);
      if (!TERMINAL_CLIENT_PATHS.includes(full)) {
        violations.push(
          `${full}: retired pattern NEW-20 — a new embedded-terminal-client file appeared outside the fenced set`,
        );
      }
    }
  }
  return violations;
}

const PANEL_DIR = join("src", "web", "modules", "detail");
const PANEL_CONTRACT = [
  [
    join(PANEL_DIR, "components", "TerminalRegion.tsx"),
    'sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"',
  ],
  [
    join(PANEL_DIR, "components", "TerminalRegion.tsx"),
    "src={`/sessions/${c.activeSessionId}/terminal/`}",
  ],
  [
    join(PANEL_DIR, "containers", "DetailPanelContainer.tsx"),
    'title="Ticket detail"',
  ],
  [
    join("src", "web", "components", "ui", "side-panel.tsx"),
    'data-docked={docked ? "true" : undefined}',
  ],
  [
    join("src", "web", "components", "ui", "side-panel.tsx"),
    "inert={!docked && !open}",
  ],
  [
    join(PANEL_DIR, "components", "PanelHeader.tsx"),
    'expandLabel="Enter fullscreen"',
  ],
  [
    join(PANEL_DIR, "components", "PanelHeader.tsx"),
    'collapseLabel="Exit fullscreen"',
  ],
  [
    join(PANEL_DIR, "components", "PanelHeader.tsx"),
    '"Back to board" : "Close panel"',
  ],
  [
    join(PANEL_DIR, "containers", "DetailPanelContainer.tsx"),
    'handleLabel="Resize panel"',
  ],
  [
    join(PANEL_DIR, "components", "SessionSwitcher.tsx"),
    'aria-label="Sessions"',
  ],
  [
    join(PANEL_DIR, "containers", "DetailPanelContainer.tsx"),
    "setTimeout(() => setShown(null), 200)",
  ],
  [
    join(PANEL_DIR, "containers", "DetailPanelContainer.tsx"),
    "useFocusReturn(open)",
  ],
  [
    join(PANEL_DIR, "containers", "DetailPanelContainer.tsx"),
    'storageKey="dsp.panel.width"',
  ],
  [
    join(PANEL_DIR, "queries", "detail-queries.ts"),
    "previousQuery?.queryKey[2] === id ? previous : []",
  ],
  [
    join("src", "web", "components", "ui", "hooks", "use-shortcuts.ts"),
    '[role="checkbox"]',
  ],
  [
    join("src", "web", "components", "ui", "dialog.tsx"),
    'data-slot="dialog-content"',
  ],
  [
    join("src", "web", "components", "ui", "alert-dialog.tsx"),
    'data-slot="alert-dialog-content"',
  ],
];

/**
 * Report every detail panel and shortcut contract literal that is missing from its file.
 *
 * @remarks The iframe sandbox and src, the selectors that `scripts/panel-mount-92.mjs` reads, the
 * shortcut gates and the 200 ms clear have no other committed guard. Whitespace is collapsed
 * before the match, so a prettier reflow never trips it.
 */
function checkPanelContract() {
  const squash = (text) => text.replace(/\s+/g, " ");
  const violations = [];
  for (const [path, literal] of PANEL_CONTRACT) {
    if (!existsSync(path)) {
      violations.push(
        `${path}: file not found, PANEL-03 contract subject is missing or renamed`,
      );
      continue;
    }
    if (!squash(readFileSync(path, "utf8")).includes(squash(literal))) {
      violations.push(`${path}: PANEL-03 contract literal missing: ${literal}`);
    }
  }
  return violations;
}

/** Every OR-expression that combines two or more distinct {@link ATTENTION_FIELDS}. See docs/adr/attention-checks.md. */
function attentionClaims(sourceFile) {
  const claims = [];
  const isDisjunction = (node) =>
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken);

  const fieldsWithin = (node) => {
    const found = new Set();
    const walk = (n) => {
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.name)) {
        if (ATTENTION_FIELDS.includes(n.name.text)) found.add(n.name.text);
      } else if (
        ts.isElementAccessExpression(n) &&
        n.argumentExpression &&
        ts.isStringLiteralLike(n.argumentExpression) &&
        ATTENTION_FIELDS.includes(n.argumentExpression.text)
      ) {
        found.add(n.argumentExpression.text);
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return found;
  };

  const visit = (node) => {
    if (isDisjunction(node) && !isDisjunction(node.parent)) {
      const fields = fieldsWithin(node);
      if (fields.size >= 2) {
        claims.push({
          lineNumber:
            sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
              .line + 1,
          fields: [...fields].sort(),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
  return claims;
}

/**
 * Attention single-source fence (`NEW-22`). Two halves, because the property has two halves:
 * the shared predicate has exactly one DEFINITION, and no other `src/web` file computes the
 * PREDICATE independently.
 * @remarks (`WR-02`) The predecessor censused files whose text merely CONTAINED the identifiers
 * `needsAttention`/`attentionTitle` against a closed expected list, which got the subject exactly
 * backwards on both sides. An independent computation is by definition one that does NOT reference
 * the shared helper, so it was invisible; meanwhile a new surface that correctly IMPORTED the
 * single source turned the build red until someone widened the list — a check that fires on the
 * good event and stays silent on the bad one. Real sites it could not see were already present
 * (`card-badges.ts`, `DetailPanel.tsx`, and `App.tsx`, now `lib/app-store.ts`). This is the same shape as Phase 90's `NEW-21`,
 * which shipped fenced against the wrong subject and reported PASS.
 * @remarks Consumers are deliberately UNRESTRICTED now. Importing the single source is the
 * behaviour this invariant wants, so it must never be what fails the build; the closed consumer
 * census is gone rather than merely widened.
 * @remarks The carve-out is the DEFINITION file only, and it is a carve-out rather than a blind
 * spot because {@link ATTENTION_EXPORTS}' own missing-subject sentinel makes a rename or deletion
 * FAIL instead of silently exempting nothing. Conjunctions are NOT claims: `card.sessionLost !==
 * true && isUnseen(…)` (`card-badges.ts`, deriving an activity dot), `c.tmuxSession &&
 * !c.sessionLost` (`DetailPanel.tsx`, deriving liveness), and `card.column !== "todo" &&
 * card.sessionLost !== true` (`lib/app-store.ts` `requestStart`, gating start-eligibility) each narrow ONE attention field
 * with unrelated state to make a different claim — a dot is not an attention ring — so fencing
 * them would be the cry-wolf failure in a new costume.
 * @remarks The definition half fences EXPORTED declarations only. `CardView.tsx` binds the shared
 * result to a local `const needsAttention` (the import is aliased `getNeedsAttention`), which is a
 * consumer, not a rival — flagging it would fire on the single source's own correct use. A
 * file-local rival that is never exported is left to the claim half below, which is what has the
 * teeth: if it does not OR two attention fields it is not this predicate, and if it does, it is
 * caught regardless of what it is named or whether it is exported.
 * @remarks Known residue, recorded rather than left implied: a duplication written as a ternary
 * chain or an `ATTENTION_FIELDS.some(…)` table is not a disjunction and is not detected. Closing
 * that needs type information this parse-only pass does not have.
 * @see docs/ARCHITECTURE.md#design-system-invariants
 * @returns Violation report lines: the missing-subject sentinel(s) if the definitions are gone or
 * renamed, one per rival definition, and one per independently-computed attention claim.
 */
function checkAttentionSingleSource() {
  const violations = [];
  if (!existsSync(CARD_ATTENTION_PATH)) {
    violations.push(
      `${CARD_ATTENTION_PATH}: file not found — NEW-22's attention-predicate subject is missing or renamed`,
    );
  } else {
    const content = readFileSync(CARD_ATTENTION_PATH, "utf8");
    for (const name of ATTENTION_EXPORTS) {
      if (!content.includes(`export function ${name}`)) {
        violations.push(
          `${CARD_ATTENTION_PATH}: export function ${name} not found — NEW-22's attention-predicate subject is missing or renamed`,
        );
      }
    }
  }

  for (const file of [...walkSrc(WEB_DIR), ...walkSrc(join("src", "shared"))]) {
    if (file === CARD_ATTENTION_PATH) continue;
    const content = readFileSync(file, "utf8");

    for (const name of ATTENTION_EXPORTS) {
      if (
        new RegExp(`export\\s+(?:function|const|let|var)\\s+${name}\\b`).test(
          content,
        )
      ) {
        violations.push(
          `${file}: retired pattern NEW-22 — exports a rival ${name}; the attention predicate has exactly one definition, in ${CARD_ATTENTION_PATH}`,
        );
      }
    }

    for (const claim of attentionClaims(parseSource(file, content))) {
      violations.push(
        `${file}:${claim.lineNumber}: retired pattern NEW-22 — computes an attention claim independently (ORs ${claim.fields.join(" + ")}); import needsAttention from ${CARD_ATTENTION_PATH} instead`,
      );
    }
  }
  return violations;
}

/**
 * Parse one `src/` file with the TypeScript compiler's own parser.
 *
 * @remarks The chokepoint leg parses rather than pattern-matches.
 * A mutation has too many surface forms for a line scan to enumerate.
 * `Object.assign` is the very idiom `setActiveSession` uses internally.
 */
function parseSource(file, content) {
  return ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx")
      ? ts.ScriptKind.TSX
      : file.endsWith(".mjs")
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS,
  );
}

/**
 * Map every named function and method declaration in a parsed file to its full character span.
 *
 * @remarks An unbalanced `{` inside a string literal or comment in a sanctioned writer's body
 * would have extended the exempt span past its real closing brace, silently exempting every
 * method after it. A parser cannot be confused by a brace in a string.
 */
function declarationSpans(sourceFile) {
  const spans = new Map();
  const visit = (node) => {
    if (
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      spans.set(node.name.text, [node.getStart(sourceFile), node.getEnd()]);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
  return spans;
}

/**
 * Is this operator token any form of assignment?
 *
 * @remarks The `FirstAssignment`/`LastAssignment` range is a contiguous block in `ts.SyntaxKind` that includes the logical-assignment operators and excludes `==`/`===`/`=>`.
 */
function isAssignmentToken(kind) {
  return (
    kind >= ts.SyntaxKind.FirstAssignment &&
    kind <= ts.SyntaxKind.LastAssignment
  );
}

/** Find every write to a fenced session field in a parsed file. See docs/adr/session-write-checks.md. */
function scanSessionFieldAssignments(sourceFile, fields) {
  const results = [];
  const record = (node, field, receiver) => {
    const pos = node.getStart(sourceFile);
    results.push({
      lineNumber: sourceFile.getLineAndCharacterOfPosition(pos).line + 1,
      charOffset: pos,
      receiver,
      field,
    });
  };

  const recordTarget = (node) => {
    if (ts.isParenthesizedExpression(node)) {
      recordTarget(node.expression);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      recordTarget(node.left);
    } else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.name) &&
      fields.includes(node.name.text)
    ) {
      record(node, node.name.text, node.expression.getText(sourceFile));
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      fields.includes(node.argumentExpression.text)
    ) {
      record(
        node,
        node.argumentExpression.text,
        node.expression.getText(sourceFile),
      );
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isPropertyAssignment(prop)) recordTarget(prop.initializer);
      }
    } else if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) recordTarget(element);
    }
  };

  const visit = (node) => {
    if (
      ts.isBinaryExpression(node) &&
      isAssignmentToken(node.operatorToken.kind)
    ) {
      recordTarget(node.left);
    } else if (
      (ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      recordTarget(node.operand);
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Object" &&
      node.expression.name.text === "assign" &&
      node.arguments.length > 0
    ) {
      const receiver = node.arguments[0].getText(sourceFile);
      for (const arg of node.arguments.slice(1)) {
        if (!ts.isObjectLiteralExpression(arg)) continue;
        for (const prop of arg.properties) {
          if (
            !ts.isPropertyAssignment(prop) &&
            !ts.isShorthandPropertyAssignment(prop)
          ) {
            continue;
          }
          const name =
            ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
              ? prop.name.text
              : null;
          if (name && fields.includes(name)) {
            record(prop, name, receiver);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  ts.forEachChild(sourceFile, visit);
  return results;
}

/**
 * Session-projection chokepoint gate (`NEW-21`). The fenced set is EIGHT fields, in two groups
 * that fail differently: the six {@link PROJECTION_FIELDS} (a derived mirror of the card's active
 * session) and the two {@link ENTITY_FIELDS} `sessions`/`activeSessionId`, whose PAIRING is the
 * invariant itself. Fencing only the projection would leave any future writer free to set
 * `sessions` with no pointer, or to repoint `activeSessionId` at a session that is not in the
 * array, and still pass green.
 * @remarks This is a TWO-TIER check because every legitimate write site lives in one file: Tier 1
 * is a repo-wide fence (any match outside `src/server/store/board.store.ts` is a violation by
 * construction — that file is never even inspected for scope, it is simply not the owner), and
 * Tier 2 is an in-file slice (inside `board.store.ts`, a match is exempt only when it falls within
 * a {@link SANCTIONED_WRITERS} body, located by {@link declarationSpans}, AND the field it writes
 * is in that writer's own allowed subset — "the write lives in the owner file" is not by itself
 * sufficient to pass, and neither is "the write lives in a sanctioned writer").
 * @remarks Four deliberate scope exclusions, each because firing on it would be a permanent
 * false positive that trains the gate to be ignored: (1) `ctx.workspacePath` in
 * `src/server/services/orchestration/steps.ts` is `SagaContext`'s own plain string field on an
 * orchestration-local object, not `card.workspacePath`. That exclusion is FILE-SCOPED to
 * `steps.ts`: as a bare repo-wide identifier exemption it would have let any file in `src/` name a
 * `Card`-holding variable `ctx` — one of the commonest identifiers in an Express/saga codebase —
 * and write every fenced field on it with zero resistance. (2) `hookRoutedAt` and `branch` are
 * Card-only fields this phase deliberately left outside the chokepoint's scope; a parsed property
 * name matches whole, so neither can collide with a fenced name. (3) Object-literal properties
 * (`tmuxSession: value` inside a plain `{ … }`) are not writes to a card and never match — only a
 * destructuring TARGET or an `Object.assign` source object is treated as one. (4) `c.claudeSessionId` in
 * `src/server/modules/chats/chat-stream.service.ts` is the resume id of a stored chat row, not a
 * card field. It is scoped to that file, the receiver `c` and that one field, like (1).
 * @remarks See {@link scanSessionFieldAssignments} for the four mutation forms this covers and the
 * two it deliberately does not.
 * @remarks If a sanctioned writer's declaration cannot be found (renamed, deleted), this
 * emits a missing-subject sentinel rather than silently reporting zero violations — the exact
 * dead-instrument failure mode v2.9's audit found nine of, three of them in this milestone's own
 * prior plans. A rule whose subject vanished must FAIL, never pass vacuously. Each sanctioned
 * writer carries its OWN sentinel, so widening the carve-out by deleting one of them fails loudly.
 * @see docs/ARCHITECTURE.md#session-projection-chokepoint
 * @returns Violation report lines, one per illegal assignment, plus one missing-subject sentinel
 * per sanctioned writer that cannot be located.
 */
function checkSessionProjectionChokepoint() {
  const violations = [];
  const boardStoreContent = existsSync(BOARD_STORE_PATH)
    ? readFileSync(BOARD_STORE_PATH, "utf8")
    : null;

  const boardStoreSpans =
    boardStoreContent !== null
      ? declarationSpans(parseSource(BOARD_STORE_PATH, boardStoreContent))
      : new Map();

  const writers = [];
  for (const writer of SANCTIONED_WRITERS) {
    const slice = boardStoreSpans.get(writer.name);
    if (slice === undefined) {
      violations.push(
        `${BOARD_STORE_PATH}: ${writer.name} not found — NEW-21's projection-chokepoint subject is missing or renamed`,
      );
      continue;
    }
    writers.push({ ...writer, slice });
  }

  for (const file of walkSrc(SRC_DIR)) {
    const content =
      file === BOARD_STORE_PATH
        ? boardStoreContent
        : readFileSync(file, "utf8");
    if (content === null) continue;
    for (const match of scanSessionFieldAssignments(
      parseSource(file, content),
      SESSION_FIELDS,
    )) {
      if (file === STEPS_PATH && match.receiver === "ctx") continue;
      if (
        file === CHAT_STREAM_PATH &&
        match.receiver === "c" &&
        match.field === "claudeSessionId"
      ) {
        continue;
      }
      if (file === BOARD_STORE_PATH) {
        const owner = writers.find(
          (w) =>
            match.charOffset >= w.slice[0] &&
            match.charOffset <= w.slice[1] &&
            w.fields.includes(match.field),
        );
        if (owner) continue;
        violations.push(
          `${file}:${match.lineNumber}: retired pattern NEW-21 — \`${match.field}\` assigned outside the sanctioned writers (${SANCTIONED_WRITERS.map((w) => w.name).join(", ")})`,
        );
      } else {
        violations.push(
          `${file}:${match.lineNumber}: retired pattern NEW-21 — \`${match.field}\` assigned outside the projection chokepoint (${BOARD_STORE_PATH}#setActiveSession)`,
        );
      }
    }
  }
  return violations;
}

/**
 * Cleanup-mirror chokepoint gate (`NEW-23`). The fenced set is the three
 * {@link CLEANUP_MIRROR_FIELDS} the cleanup lifecycle mirrors onto `Card`: `cleanupDueAt`,
 * `cleanupWarning`, `cleanupBlocked`. Unlike `NEW-21`'s single-chokepoint fields, these do not
 * funnel through one function, so the sanctioned set is {@link CLEANUP_SANCTIONED_WRITERS}, nine
 * functions each granted only the subset it actually writes.
 * @remarks Structurally identical two-tier check to {@link checkSessionProjectionChokepoint}:
 * Tier 1 is a repo-wide fence (any match outside `src/server/store/board.store.ts` is a violation
 * by construction), and Tier 2 is an in-file slice (inside `board.store.ts`, a match is exempt
 * only when it falls within a sanctioned writer's own declaration span AND the field it writes is
 * in that writer's own allowed subset).
 * @remarks Carries the same missing-subject sentinel discipline as `NEW-21`: if a sanctioned
 * writer's declaration cannot be found (renamed, deleted), this emits a violation naming the
 * missing subject rather than silently reporting zero violations, so widening the carve-out by
 * deleting a writer fails loudly instead of passing vacuously.
 * @see docs/ARCHITECTURE.md#cleanup-mirror-chokepoint
 * @returns Violation report lines, one per illegal assignment, plus one missing-subject sentinel
 * per sanctioned writer that cannot be located.
 */
function checkCleanupMirrorChokepoint() {
  const violations = [];
  const boardStoreContent = existsSync(BOARD_STORE_PATH)
    ? readFileSync(BOARD_STORE_PATH, "utf8")
    : null;

  const boardStoreSpans =
    boardStoreContent !== null
      ? declarationSpans(parseSource(BOARD_STORE_PATH, boardStoreContent))
      : new Map();

  const writers = [];
  for (const writer of CLEANUP_SANCTIONED_WRITERS) {
    const slice = boardStoreSpans.get(writer.name);
    if (slice === undefined) {
      violations.push(
        `${BOARD_STORE_PATH}: ${writer.name} not found, NEW-23's cleanup-mirror-chokepoint subject is missing or renamed`,
      );
      continue;
    }
    writers.push({ ...writer, slice });
  }

  for (const file of walkSrc(SRC_DIR)) {
    const content =
      file === BOARD_STORE_PATH
        ? boardStoreContent
        : readFileSync(file, "utf8");
    if (content === null) continue;
    for (const match of scanSessionFieldAssignments(
      parseSource(file, content),
      CLEANUP_MIRROR_FIELDS,
    )) {
      if (file === BOARD_STORE_PATH) {
        const owner = writers.find(
          (w) =>
            match.charOffset >= w.slice[0] &&
            match.charOffset <= w.slice[1] &&
            w.fields.includes(match.field),
        );
        if (owner) continue;
        violations.push(
          `${file}:${match.lineNumber}: retired pattern NEW-23, \`${match.field}\` assigned outside the sanctioned writers (${CLEANUP_SANCTIONED_WRITERS.map((w) => w.name).join(", ")})`,
        );
      } else {
        violations.push(
          `${file}:${match.lineNumber}: retired pattern NEW-23, \`${match.field}\` assigned outside the cleanup-mirror chokepoint (${BOARD_STORE_PATH})`,
        );
      }
    }
  }
  return violations;
}

function readStatusColorPalette() {
  const tokens = readFileSync(TOKENS_PATH, "utf8");
  const declRe =
    /(-{2}(?:prio|col|status|src)-[a-z-]+):\s*(#[0-9a-fA-F]{3,8})\b/g;
  const found = new Map();
  let match;
  while ((match = declRe.exec(tokens)) !== null) {
    found.set(match[1], match[2].toLowerCase());
  }
  return found;
}

function checkStatusColorMechanism() {
  const violations = [];

  if (!existsSync(COLUMN_META_PATH)) {
    violations.push(
      `${COLUMN_META_PATH}: file not found, NEW-24's COLUMN_ACCENT subject is missing or renamed`,
    );
  } else {
    const content = readFileSync(COLUMN_META_PATH, "utf8");
    const columnAccentMatch = /export const COLUMN_ACCENT\b/.exec(content);
    if (!columnAccentMatch) {
      violations.push(
        `${COLUMN_META_PATH}: export const COLUMN_ACCENT not found, NEW-24's single-source mechanism is missing or renamed`,
      );
    } else {
      const tail = content.slice(columnAccentMatch.index);
      const body = tail.slice(0, tail.indexOf("};") + 2);
      const values = [...body.matchAll(/:\s*"([^"]*)"/g)].map((m) => m[1]);
      if (values.length === 0) {
        violations.push(
          `${COLUMN_META_PATH}: COLUMN_ACCENT holds no string values, NEW-24's single-source mechanism is malformed`,
        );
      }
      for (const value of values) {
        if (
          !/^var\(-{2}col-[a-z-]+\)$/.test(value) &&
          value !== "var(--accent)"
        ) {
          violations.push(
            `${COLUMN_META_PATH}: COLUMN_ACCENT value "${value}" is not a var(--col-*) or var(--accent) reference, NEW-24's single-source mechanism is broken`,
          );
        }
      }
    }
  }

  if (!existsSync(PRIORITY_DOT_PATH)) {
    violations.push(
      `${PRIORITY_DOT_PATH}: file not found, NEW-24's PRIORITY_DOT subject is missing or renamed`,
    );
  } else {
    const content = readFileSync(PRIORITY_DOT_PATH, "utf8");
    const priorityDotMatch = /export const PRIORITY_DOT\b/.exec(content);
    if (!priorityDotMatch) {
      violations.push(
        `${PRIORITY_DOT_PATH}: export const PRIORITY_DOT not found, NEW-24's single-source mechanism is missing or renamed`,
      );
    } else {
      const tail = content.slice(priorityDotMatch.index);
      const body = tail.slice(0, tail.indexOf("};") + 2);
      const values = [...body.matchAll(/color:\s*"([^"]*)"/g)].map((m) => m[1]);
      if (values.length === 0) {
        violations.push(
          `${PRIORITY_DOT_PATH}: PRIORITY_DOT holds no color values, NEW-24's single-source mechanism is malformed`,
        );
      }
      for (const value of values) {
        if (!/^var\(-{2}prio-[a-z-]+\)$/.test(value)) {
          violations.push(
            `${PRIORITY_DOT_PATH}: PRIORITY_DOT color "${value}" is not a var(--prio-*) reference, NEW-24's single-source mechanism is broken`,
          );
        }
      }
    }
  }

  return violations;
}

function checkSourceAccentMechanism() {
  const violations = [];
  if (!existsSync(SOURCE_ACCENT_PATH)) {
    return [
      `${SOURCE_ACCENT_PATH}: file not found, NEW-24's SOURCE_ACCENT subject is missing or renamed`,
    ];
  }
  const content = readFileSync(SOURCE_ACCENT_PATH, "utf8");
  const match = /export const SOURCE_ACCENT\b/.exec(content);
  if (!match) {
    return [
      `${SOURCE_ACCENT_PATH}: export const SOURCE_ACCENT not found, NEW-24's single-source mechanism is missing or renamed`,
    ];
  }
  const tail = content.slice(match.index);
  const body = tail.slice(0, tail.indexOf("};") + 2);
  const values = [...body.matchAll(/:\s*"([^"]*)"/g)].map((m) => m[1]);
  if (values.length === 0) {
    violations.push(
      `${SOURCE_ACCENT_PATH}: SOURCE_ACCENT holds no string values, NEW-24's single-source mechanism is malformed`,
    );
  }
  for (const value of values) {
    const src = /^var\((-{2}src-[a-z]+)\)$/.exec(value);
    const known = src !== null && STATUS_COLOR_PALETTE_TOKENS.includes(src[1]);
    if (!known && value !== "var(--text-muted)") {
      violations.push(
        `${SOURCE_ACCENT_PATH}: SOURCE_ACCENT value "${value}" is not var(--text-muted) or a var(--src-*) reference to a declared token, NEW-24's single-source mechanism is broken`,
      );
    }
  }
  for (const file of walkSrc(WEB_DIR, /\.(ts|tsx|css|html)$/)) {
    if (file === TOKENS_PATH || file === SOURCE_ACCENT_PATH) continue;
    if (/\.test\.ts$/.test(file)) continue;
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (line.includes("--src-")) {
          violations.push(
            `${file}:${i + 1}: retired pattern NEW-24, a --src-* token may only be referenced through SOURCE_ACCENT in ${SOURCE_ACCENT_PATH}`,
          );
        }
      });
  }
  return violations;
}

/** Status-colour single-source fence. See docs/adr/theme-contrast.md. */
function checkStatusColorSingleSource() {
  const violations = [];

  if (!existsSync(TOKENS_PATH)) {
    return [`${TOKENS_PATH}: file not found, NEW-24 cannot verify the palette`];
  }

  const palette = readStatusColorPalette();
  const missingTokens = STATUS_COLOR_PALETTE_TOKENS.filter(
    (name) => !palette.has(name),
  );
  if (missingTokens.length) {
    for (const name of missingTokens) {
      violations.push(
        `${TOKENS_PATH}: ${name} not found, NEW-24 cannot verify the palette`,
      );
    }
    return violations;
  }

  const namesByValue = new Map();
  for (const name of STATUS_COLOR_PALETTE_TOKENS) {
    const value = palette.get(name);
    if (!namesByValue.has(value)) namesByValue.set(value, []);
    namesByValue.get(value).push(name);
  }

  for (const file of walkSrc(WEB_DIR, /\.(ts|tsx|css|html)$/)) {
    if (file === TOKENS_PATH) continue;
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      const lower = line.toLowerCase();
      for (const [value, names] of namesByValue) {
        if (lower.includes(value)) {
          violations.push(
            `${file}:${i + 1}: retired pattern NEW-24, a status-meaning colour literal (${value}, the value of ${names.join(", ")}) must read var(${names[0]}) instead`,
          );
        }
      }
    });
  }

  violations.push(...checkStatusColorMechanism());
  violations.push(...checkSourceAccentMechanism());
  return violations;
}

/**
 * Collect invariant IDs that appear inside JSDoc blocks only.
 *
 * @remarks Body/line `//` comments are never scanned, so an undeleted original body comment is not a false home.
 */
function idsInJsDoc(src) {
  const found = new Set();
  let inDoc = false;
  for (const line of src.split("\n")) {
    if (line.includes("/**")) inDoc = true;
    if (inDoc) for (const m of line.match(ID_RE) ?? []) found.add(m);
    if (line.includes("*/")) inDoc = false;
  }
  return found;
}

function allIds(text) {
  return new Set(text.match(ID_RE) ?? []);
}

/** Read the frozen baseline. See docs/adr/invariant-baseline.md. */
function readBaseline() {
  if (!existsSync(BASELINE_PATH)) {
    throw new Error(`Missing baseline: ${BASELINE_PATH}`);
  }
  const set = new Set();
  for (const raw of readFileSync(BASELINE_PATH, "utf8").split("\n")) {
    const line = raw.trim();
    if (line && !line.startsWith("#")) set.add(line);
  }
  if (set.size !== FROZEN_COUNT) {
    throw new Error(
      `Baseline has ${set.size} IDs, expected the frozen ${FROZEN_COUNT} (${BASELINE_PATH}). ` +
        `The baseline is corrupted or was regenerated without ratification — restore it from git, ` +
        `or, for a deliberate re-freeze, update FROZEN_COUNT in this script in the same commit.`,
    );
  }
  return set;
}

function diffSorted(a, b) {
  return [...a].filter((x) => !b.has(x)).sort();
}

function report(label, ids) {
  console.log(`\n${label} (${ids.length}):`);
  if (ids.length) console.log("  " + ids.join("\n  "));
}

/**
 * Extract the union of labeled IDs present anywhere in src OR in docs/ARCHITECTURE.md.
 *
 * @remarks Some ratified IDs live only in docs. A src-only scan would silently drop them from any
 * regenerated baseline and remove them from all future audits.
 */
function generateBaseline() {
  const present = new Set();
  for (const file of walkSrc(SRC_DIR)) {
    for (const id of allIds(readFileSync(file, "utf8"))) present.add(id);
  }
  if (existsSync(DOCS_PATH)) {
    for (const id of allIds(readFileSync(DOCS_PATH, "utf8"))) present.add(id);
  }
  return [...present].sort();
}

function run() {
  const home = new Set();
  const present = new Set();
  for (const file of walkSrc(SRC_DIR)) {
    const src = readFileSync(file, "utf8");
    for (const id of idsInJsDoc(src)) home.add(id);
    for (const id of allIds(src)) present.add(id);
  }
  if (existsSync(DOCS_PATH)) {
    for (const id of allIds(readFileSync(DOCS_PATH, "utf8"))) home.add(id);
  }

  const baseline = readBaseline();
  const missing = diffSorted(baseline, home);
  const orphan = diffSorted(present, baseline);
  const extra = diffSorted(home, baseline);
  const terminalFence = checkTerminalFence();
  const panelContract = checkPanelContract();
  const sessionChokepoint = checkSessionProjectionChokepoint();
  const cleanupMirrorChokepoint = checkCleanupMirrorChokepoint();
  const attentionSingleSource = checkAttentionSingleSource();
  const statusColorSingleSource = checkStatusColorSingleSource();

  report("MISSING (baseline - home)", missing);
  report("ORPHAN  (present - baseline)", orphan);
  report("EXTRA   (home - baseline)", extra);
  report("TERMINAL FENCE (NEW-20)", terminalFence);
  report("PANEL CONTRACT (PANEL-03)", panelContract);
  report("SESSION PROJECTION CHOKEPOINT (NEW-21)", sessionChokepoint);
  report("CLEANUP MIRROR CHOKEPOINT (NEW-23)", cleanupMirrorChokepoint);
  report("ATTENTION SINGLE SOURCE (NEW-22)", attentionSingleSource);
  report("STATUS COLOR SINGLE SOURCE (NEW-24)", statusColorSingleSource);

  const defects =
    missing.length +
    orphan.length +
    extra.length +
    terminalFence.length +
    panelContract.length +
    sessionChokepoint.length +
    cleanupMirrorChokepoint.length +
    attentionSingleSource.length +
    statusColorSingleSource.length;
  console.log(
    `\n${defects === 0 ? "PASS" : "FAIL"}: ${baseline.size - missing.length}/${baseline.size} invariants homed` +
      (missing.length ? ` (${missing.length} missing a home)` : "") +
      (orphan.length || extra.length
        ? ` (${orphan.length} orphan, ${extra.length} extra — unbaselined IDs)`
        : "") +
      (terminalFence.length
        ? ` (${terminalFence.length} terminal-fence regression(s))`
        : "") +
      (panelContract.length
        ? ` (${panelContract.length} panel-contract regression(s))`
        : "") +
      (sessionChokepoint.length
        ? ` (${sessionChokepoint.length} session-projection-chokepoint violation(s))`
        : "") +
      (cleanupMirrorChokepoint.length
        ? ` (${cleanupMirrorChokepoint.length} cleanup-mirror-chokepoint violation(s))`
        : "") +
      (attentionSingleSource.length
        ? ` (${attentionSingleSource.length} attention-single-source violation(s))`
        : "") +
      (statusColorSingleSource.length
        ? ` (${statusColorSingleSource.length} status-color-single-source violation(s))`
        : ""),
  );
  process.exit(defects === 0 ? 0 : 1);
}

if (process.argv.includes("--generate-baseline")) {
  console.error(
    "WARNING: --generate-baseline REPLACES the frozen invariant set. Regeneration requires\n" +
      "explicit human intent: ratify the new set, update FROZEN_COUNT in this script in the\n" +
      "same commit, and record the reason in the commit message. (Warning printed to stderr\n" +
      "so redirected stdout stays a clean baseline.)",
  );
  console.log(generateBaseline().join("\n"));
} else {
  run();
}
