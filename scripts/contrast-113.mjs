import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_TOKENS_PATH = "src/web/styles/tokens.css";
const PREFIX = "-".repeat(2);
const LIGHT_SELECTOR = ':root[data-theme="light"]';
const THEMES = ["dark", "light"];
const LADDER_ORDER = {
  dark: ["--bg", "--surface-column", "--surface-card", "--surface-card-hover"],
  light: ["--bg", "--surface-column", "--surface-card-hover", "--surface-card"],
};
const BACKGROUND_NAMES = [...LADDER_ORDER.dark, "--surface-inset"];

const RESIDUALS = [];
const STATE_INK_NAMES = [
  "col-todo",
  "col-in-progress",
  "col-needs-input",
  "col-agent-done",
  "col-in-review",
  "col-parked",
  "col-done",
  "status-running",
  "status-idle",
  "status-waiting",
  "status-stopped",
  "status-errored",
];
const DATA_INK_SHARE = 0.35;
const SOFT_TINTS = [
  ["accent-soft", "accent", "accent-text"],
  ["ok-soft", "status-ok", "status-ok"],
  ["warn-soft", "status-stale", "status-stale"],
  ["danger-soft", "status-down", "destructive-text"],
];
const SOFT_TINT_TIERS = ["--surface-card", "--surface-column"];
const MARK_NAMES = [
  "src-github",
  "src-linear",
  "src-meeting",
  "src-calendar",
  "src-agent",
];

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lin(c) {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relLum([r, g, b]) {
  const [R, G, B] = [r, g, b].map(lin);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrastRatio(hex1, hex2) {
  const L1 = relLum(hexToRgb(hex1));
  const L2 = relLum(hexToRgb(hex2));
  const [a, b] = L1 > L2 ? [L1, L2] : [L2, L1];
  return (a + 0.05) / (b + 0.05);
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

function readWithoutComments(tokensPath) {
  return fs.readFileSync(tokensPath, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Returns the declarations of the first rule that starts with this selector, or null.
 *
 * @remarks A plain slice to the next closing brace, so the palette must stay the first `:root {` rule of the file and a token block must hold no nested rule.
 */
function declarationsOf(text, selector) {
  const at = text.indexOf(`${selector} {`);
  if (at < 0) return null;
  const declaration = new RegExp(
    PREFIX + "([a-zA-Z0-9-]+)\\s*:\\s*([^;{}]+)(?:;|$)",
    "g",
  );
  const found = new Map();
  const body = text.slice(at, text.indexOf("}", at));
  for (const m of body.matchAll(declaration)) {
    found.set(PREFIX + m[1], m[2].trim());
  }
  return found;
}

function parseBlocks(tokensPath) {
  const text = readWithoutComments(tokensPath);
  return {
    dark: declarationsOf(text, ":root") ?? new Map(),
    light: declarationsOf(text, LIGHT_SELECTOR),
  };
}

function parseMixPart(part, rawTokens, seen) {
  const m =
    /^(#[0-9a-fA-F]{6}|black|white|var\(\s*--[a-zA-Z0-9-]+\s*\))(?:\s+(\d+(?:\.\d+)?)%)?$/.exec(
      part.trim(),
    );
  if (m == null) return null;
  const named = { black: "#000000", white: "#ffffff" };
  const isShade = Object.hasOwn(named, m[1]);
  const hex = isShade ? named[m[1]] : resolveValue(m[1], rawTokens, seen);
  if (hex == null) return null;
  return { hex, isShade, pct: m[2] == null ? null : Number(m[2]) };
}

/**
 * Resolves one raw declaration value to a hex, or null when the form is not supported.
 *
 * @remarks The forms are a hex, a var() of a token, and a mix of one color with `black` or `white`.
 */
function resolveValue(raw, rawTokens, seen = new Set()) {
  const value = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();

  const ref = /^var\(\s*(--[a-zA-Z0-9-]+)\s*\)$/.exec(value);
  if (ref != null) {
    if (seen.has(ref[1]) || !rawTokens.has(ref[1])) return null;
    seen.add(ref[1]);
    return resolveValue(rawTokens.get(ref[1]), rawTokens, seen);
  }

  const mix = /^color-mix\(\s*in srgb\s*,([^,]+),([^,]+)\)$/.exec(value);
  if (mix != null) {
    const a = parseMixPart(mix[1], rawTokens, seen);
    const b = parseMixPart(mix[2], rawTokens, seen);
    if (a == null || b == null || a.isShade === b.isShade) return null;
    let pa = a.pct;
    let pb = b.pct;
    if (pa == null && pb == null) pa = pb = 50;
    else if (pa == null) pa = 100 - pb;
    else if (pb == null) pb = 100 - pa;
    if (pa + pb <= 0) return null;
    return srgbMix(a.hex, b.hex, pa / (pa + pb));
  }
  return null;
}

function isColorRole(name) {
  return (
    BACKGROUND_NAMES.includes(name) || isTextRole(name) || isNontextRole(name)
  );
}

function isTextRole(name) {
  return (
    name.startsWith("--text") ||
    name === "--destructive-text" ||
    name === "--accent-text" ||
    name === "--status-ok" ||
    name === "--status-stale" ||
    name.startsWith("--src-") ||
    name.startsWith("--hl-")
  );
}

function isNontextRole(name) {
  if (isTextRole(name)) return false;
  return (
    name === "--accent" ||
    name === "--destructive" ||
    name.startsWith("--prio-") ||
    name.startsWith("--col-") ||
    name.startsWith("--status-") ||
    name.startsWith("--icon-")
  );
}

/**
 * Builds the resolved token map of one theme.
 *
 * @remarks A missing light block, an unresolved color role and fewer than 20 tokens each push a violation, so an emptied or renamed token file can never read as a vacuous pass.
 */
function loadTokensOrViolate(tokensPath, theme, violations) {
  const blocks = parseBlocks(tokensPath);
  const tokens = new Map();
  if (theme === "light" && blocks.light == null) {
    violations.push(
      `light: no ${LIGHT_SELECTOR} block in ${tokensPath}, the light theme cannot be measured`,
    );
    return tokens;
  }
  const rawTokens = new Map(blocks.dark);
  if (theme === "light") {
    for (const [name, raw] of blocks.light) rawTokens.set(name, raw);
  }
  for (const [name, raw] of rawTokens) {
    const hex = resolveValue(raw, rawTokens);
    if (hex != null) {
      tokens.set(name, hex);
    } else if (isColorRole(name)) {
      violations.push(
        `unresolved (${theme}): ${name} has the value "${raw}", which is not a hex, a color-mix of a hex with black or white, or a var() of a token`,
      );
    }
  }
  if (tokens.size < 20) {
    violations.push(
      `parse (${theme}): only ${tokens.size} token(s) parsed from ${tokensPath}, expected at least 20 (empty or renamed token file?)`,
    );
  }
  return tokens;
}

function findResidual(fg, bg) {
  return RESIDUALS.find((r) => r.fg === fg && r.bg === bg);
}

/**
 * Generates every background x foreground pair of one theme.
 *
 * @remarks The status-ok and status-stale tokens sit in the text set because chips and status badges render them as text.
 */
function buildPairSet(tokens, extraBgs) {
  const backgrounds = new Map();
  for (const name of BACKGROUND_NAMES) {
    if (tokens.has(name)) backgrounds.set(name, tokens.get(name));
  }
  for (const [name, hex] of extraBgs) {
    backgrounds.set(name, hex.toLowerCase());
  }

  const textFg = new Map();
  const nontextFg = new Map();
  for (const [name, hex] of tokens) {
    if (isTextRole(name)) textFg.set(name, hex);
    else if (isNontextRole(name)) nontextFg.set(name, hex);
  }

  const pairs = [];
  for (const [bgName, bgHex] of backgrounds) {
    for (const [fgName, fgHex] of textFg) {
      if (fgName === bgName) continue;
      pairs.push({ fg: fgName, fgHex, bg: bgName, bgHex, role: "text" });
    }
    for (const [fgName, fgHex] of nontextFg) {
      if (fgName === bgName) continue;
      pairs.push({ fg: fgName, fgHex, bg: bgName, bgHex, role: "nontext" });
    }
  }
  return { pairs };
}

/**
 * The exact sRGB mix a browser's `color-mix(in srgb, A p%, B)` computes for two opaque hex colors.
 *
 * @remarks Derived-pair backgrounds re-derive from the live token values rather than pinning a resolved hex that would go stale on a base-token retune.
 */
function srgbMix(hexA, hexB, pctA) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const mixed = a.map((v, i) => Math.round(v * pctA + b[i] * (1 - pctA)));
  return "#" + mixed.map((v) => v.toString(16).padStart(2, "0")).join("");
}

/** Real rendered pairs whose background or foreground is not itself a raw token. See docs/adr/theme-contrast.md. */
function buildDerivedTextPairs(tokens, violations) {
  const pairs = [];
  const need = (name) => {
    const hex = tokens.get(PREFIX + name);
    if (hex == null) {
      violations.push(
        `derived: token ${PREFIX + name} is missing or does not resolve, its derived pair cannot be checked`,
      );
    }
    return hex;
  };
  const label = (labelName, fills) => {
    const labelHex = need(labelName);
    for (const fillName of fills) {
      const fillHex = need(fillName);
      if (labelHex == null || fillHex == null) continue;
      pairs.push({
        fg: PREFIX + labelName,
        fgHex: labelHex,
        bg: PREFIX + fillName,
        bgHex: fillHex,
        role: "text",
      });
    }
  };
  label("on-accent", [
    "accent",
    "hover-button-primary",
    "pressed-button-primary",
  ]);
  label("on-danger", [
    "destructive-button-fill",
    "hover-button-danger",
    "pressed-button-danger",
  ]);
  const accent = need("accent");
  const accentText = need("accent-text");
  if (accent != null && accentText != null) {
    for (const tier of BACKGROUND_NAMES) {
      const tierHex = tokens.get(tier);
      if (tierHex == null) continue;
      pairs.push({
        fg: PREFIX + "accent-text",
        fgHex: accentText,
        bg: `accent-tint-on-${tier.slice(2)}(computed)`,
        bgHex: srgbMix(accent, tierHex, 0.16),
        role: "text",
      });
    }
  }
  const destructive = need("destructive");
  const card = need("surface-card");
  const destructiveText = need("destructive-text");
  if (destructive != null && card != null && destructiveText != null) {
    pairs.push({
      fg: PREFIX + "destructive-text",
      fgHex: destructiveText,
      bg: "lost-chip-tint(computed)",
      bgHex: srgbMix(destructive, card, 0.16),
      role: "text",
    });
  }
  const column = need("surface-column");
  const statusOk = need("status-ok");
  const statusStale = need("status-stale");
  const statusDown = need("status-down");
  if (
    column != null &&
    statusOk != null &&
    statusStale != null &&
    statusDown != null &&
    destructiveText != null
  ) {
    const badge = (name, fgName, fgHex, tintHex) =>
      pairs.push({
        fg: fgName,
        fgHex,
        bg: `${name}-badge-tint(computed)`,
        bgHex: srgbMix(tintHex, column, 0.16),
        role: "text",
      });
    badge("pace-on-track", PREFIX + "status-ok", statusOk, statusOk);
    badge("pace-ahead", PREFIX + "status-stale", statusStale, statusStale);
    badge(
      "pace-will-run-out",
      PREFIX + "destructive-text",
      destructiveText,
      statusDown,
    );
  }
  const text = need("text");
  for (const name of STATE_INK_NAMES) {
    const col = need(name);
    if (col == null || text == null) continue;
    for (const tier of BACKGROUND_NAMES) {
      const tierHex = tokens.get(tier);
      if (tierHex == null) continue;
      pairs.push({
        fg: `${name}-ink(computed)`,
        fgHex: srgbMix(col, text, DATA_INK_SHARE),
        bg: `${name}-tint-on-${tier.slice(2)}(computed)`,
        bgHex: srgbMix(col, tierHex, 0.16),
        role: "text",
      });
    }
  }
  for (const [tint, base, stateText] of SOFT_TINTS) {
    const baseHex = need(base);
    const stateHex = need(stateText);
    if (baseHex == null || stateHex == null) continue;
    for (const tier of SOFT_TINT_TIERS) {
      const tierHex = tokens.get(tier);
      if (tierHex == null) {
        violations.push(
          `derived: token ${tier} is missing or does not resolve, its derived pair cannot be checked`,
        );
        continue;
      }
      for (const [fgName, fgHex] of [
        ["text", text],
        [stateText, stateHex],
      ]) {
        if (fgHex == null) continue;
        pairs.push({
          fg: PREFIX + fgName,
          fgHex,
          bg: `${tint}-on-${tier.slice(2)}(computed)`,
          bgHex: srgbMix(baseHex, tierHex, 0.16),
          role: "text",
        });
      }
    }
  }
  for (const name of MARK_NAMES) {
    const mark = need(name);
    if (mark == null) continue;
    for (const tier of BACKGROUND_NAMES) {
      const tierHex = tokens.get(tier);
      if (tierHex == null) continue;
      pairs.push({
        fg: `${name}-mark(computed)`,
        fgHex: mark,
        bg: `${name}-tint-on-${tier.slice(2)}(computed)`,
        bgHex: srgbMix(mark, tierHex, 0.16),
        role: "nontext",
      });
    }
  }
  return pairs;
}

const VERDICT_RANK = { FAIL: 0, RESIDUAL: 1, PASS: 2 };

function checkPairs(tokensPath, extraBgs, violations, theme = "dark") {
  const tokens = loadTokensOrViolate(tokensPath, theme, violations);
  if (tokens.size < 20) {
    return { rows: [], pairCount: 0, failCount: 0, residualCount: 0 };
  }

  const { pairs } = buildPairSet(tokens, extraBgs);
  pairs.push(...buildDerivedTextPairs(tokens, violations));
  const rows = [];
  let failCount = 0;
  let residualCount = 0;

  for (const p of pairs) {
    const ratio = contrastRatio(p.fgHex, p.bgHex);
    const measured = round2(ratio);
    const floor = p.role === "text" ? 4.5 : 3.0;
    const residual = findResidual(p.fg, p.bg);
    let verdict;

    if (residual) {
      if (measured < residual.recordedRatio) {
        violations.push(
          `residual regression (${theme}): ${p.fg} on ${p.bg} measured ${measured.toFixed(2)}, below its recorded ${residual.recordedRatio.toFixed(2)}`,
        );
        verdict = "FAIL";
        failCount++;
      } else if (measured >= floor) {
        violations.push(
          `stale residual (${theme}): ${p.fg} on ${p.bg} now measures ${measured.toFixed(2)}, meets the ${floor.toFixed(1)} floor; retire this RESIDUALS entry`,
        );
        verdict = "FAIL";
        failCount++;
      } else {
        verdict = "RESIDUAL";
        residualCount++;
      }
    } else if (ratio >= floor) {
      verdict = "PASS";
    } else {
      violations.push(
        `FAIL (${theme}): ${p.fg} on ${p.bg} (${p.role}) measured ${ratio.toFixed(3)}, below the ${floor.toFixed(1)} floor`,
      );
      verdict = "FAIL";
      failCount++;
    }

    rows.push({
      pair: `${p.fg} on ${p.bg}`,
      role: p.role,
      ratio: measured.toFixed(2),
      floor: floor.toFixed(1),
      verdict,
    });
  }

  for (const r of RESIDUALS) {
    const found = pairs.some((p) => p.fg === r.fg && p.bg === r.bg);
    if (!found) {
      violations.push(
        `stale residual: RESIDUALS entry ${r.fg} on ${r.bg} does not name a pair in the generated pair set`,
      );
    }
  }

  rows.sort((a, b) => VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict]);
  return { rows, pairCount: pairs.length, failCount, residualCount };
}

function checkLadder(tokensPath, violations, theme = "dark") {
  const tokens = loadTokensOrViolate(tokensPath, theme, violations);
  if (tokens.size < 20) {
    return { rows: [] };
  }

  const rows = [];
  let prevLum = null;
  let prevName = null;
  for (const name of LADDER_ORDER[theme]) {
    const hex = tokens.get(name);
    if (!hex) {
      violations.push(
        `ladder (${theme}): missing tier ${name} in ${tokensPath}`,
      );
      continue;
    }
    const lum = relLum(hexToRgb(hex));
    rows.push({ tier: name, hex, luminance: lum.toFixed(5) });
    if (prevLum !== null && !(lum > prevLum)) {
      violations.push(
        `ladder (${theme}): ${name} (luminance ${lum.toFixed(5)}) is not strictly greater than ${prevName} (luminance ${prevLum.toFixed(5)})`,
      );
    }
    prevLum = lum;
    prevName = name;
  }
  return { rows };
}

function printPairsTable(rows) {
  const lines = [
    "| Pair | Role | Ratio | Floor | Verdict |",
    "|------|------|-------|-------|---------|",
    ...rows.map(
      (r) =>
        `| ${r.pair} | ${r.role} | ${r.ratio} | ${r.floor} | ${r.verdict} |`,
    ),
  ];
  console.log(lines.join("\n"));
}

function printLadderTable(rows) {
  const lines = [
    "| Tier | Hex | Luminance |",
    "|------|-----|-----------|",
    ...rows.map((r) => `| ${r.tier} | ${r.hex} | ${r.luminance} |`),
  ];
  console.log(lines.join("\n"));
}

/** Writes a copy of the real token file and runs the same pair check function against that copy. See docs/adr/contrast-fixtures.md. */
async function runBreakPairs(realPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "contrast-113-break-"));
  try {
    const original = fs.readFileSync(realPath, "utf8");
    const mutated = original.replace(
      /--text-muted:\s*#[0-9a-fA-F]{6}/,
      "--text-muted: #3a3d42",
    );
    if (mutated === original) {
      throw new Error(
        "break pairs: --text-muted declaration not found to mutate",
      );
    }
    const mutatedPath = path.join(tmpDir, "tokens.css");
    fs.writeFileSync(mutatedPath, mutated);

    const tripViolations = [];
    checkPairs(mutatedPath, [], tripViolations);
    const tripFired = tripViolations.some((v) =>
      v.includes("--text-muted on --surface-card ("),
    );
    console.log(
      `\n--break pairs TRIP leg output:\n${tripViolations.join("\n") || "(no violations)"}`,
    );

    const restoreViolations = runAllThemes(realPath);
    const restoreClean = restoreViolations.length === 0;
    console.log(
      `\n--break pairs RESTORE leg (real, unmodified tokens.css): ${restoreClean ? "PASS" : `FAIL:\n${restoreViolations.join("\n")}`}`,
    );

    return { tripFired, restoreClean };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runBreakLadder(realPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "contrast-113-break-"));
  try {
    const original = fs.readFileSync(realPath, "utf8");
    const mutated = original.replace(
      /--surface-card:\s*#[0-9a-fA-F]{6}/,
      "--surface-card: #0f1013",
    );
    if (mutated === original) {
      throw new Error(
        "break ladder: --surface-card declaration not found to mutate",
      );
    }
    const mutatedPath = path.join(tmpDir, "tokens-ladder.css");
    fs.writeFileSync(mutatedPath, mutated);

    const tripViolations = [];
    checkLadder(mutatedPath, tripViolations);
    const tripFired = tripViolations.some(
      (v) => v.includes("--surface-card (") && v.includes("--surface-column ("),
    );
    console.log(
      `\n--break ladder TRIP leg output:\n${tripViolations.join("\n") || "(no violations)"}`,
    );

    const restoreViolations = runAllThemes(realPath);
    const restoreClean = restoreViolations.length === 0;
    console.log(
      `\n--break ladder RESTORE leg (real, unmodified tokens.css): ${restoreClean ? "PASS" : `FAIL:\n${restoreViolations.join("\n")}`}`,
    );

    return { tripFired, restoreClean };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Rewrites the light block of a copy of the token file.
 *
 * @remarks The light run of the copy must name the pair while its dark run stays clean. The copy is comment-free, so a brace inside a comment cannot move the block boundary.
 */
async function runBreakLight(realPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "contrast-113-break-"));
  try {
    const original = readWithoutComments(realPath);
    const blockAt = original.indexOf(`${LIGHT_SELECTOR} {`);
    if (blockAt < 0) {
      throw new Error(`break light: no ${LIGHT_SELECTOR} block in ${realPath}`);
    }
    const blockEnd = original.indexOf("}", blockAt);
    const block = original.slice(blockAt, blockEnd);
    const mutatedBlock = block.replace(
      /--text-muted:\s*[^;]+;/,
      "--text-muted: #c9ccd1;",
    );
    if (mutatedBlock === block) {
      throw new Error(
        "break light: --text-muted declaration not found in the light block",
      );
    }
    const mutatedPath = path.join(tmpDir, "tokens-light.css");
    fs.writeFileSync(
      mutatedPath,
      original.slice(0, blockAt) + mutatedBlock + original.slice(blockEnd),
    );

    const lightViolations = [];
    checkPairs(mutatedPath, [], lightViolations, "light");
    const darkViolations = [];
    checkPairs(mutatedPath, [], darkViolations, "dark");
    const tripFired =
      lightViolations.some((v) =>
        v.includes("--text-muted on --surface-card ("),
      ) && darkViolations.length === 0;
    console.log(
      `\n--break light TRIP leg output (light):\n${lightViolations.join("\n") || "(no violations)"}\n--break light dark run of the same copy: ${darkViolations.length === 0 ? "PASS" : darkViolations.join("\n")}`,
    );

    const restoreViolations = runAllThemes(realPath);
    const restoreClean = restoreViolations.length === 0;
    console.log(
      `\n--break light RESTORE leg (real, unmodified tokens.css): ${restoreClean ? "PASS" : `FAIL:\n${restoreViolations.join("\n")}`}`,
    );

    return { tripFired, restoreClean };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runBreakAll(realPath) {
  const results = [
    await runBreakPairs(realPath),
    await runBreakLadder(realPath),
    await runBreakLight(realPath),
  ];
  return {
    tripFired: results.every((r) => r.tripFired),
    restoreClean: results.every((r) => r.restoreClean),
  };
}

/**
 * Runs every check on both themes and returns the violations.
 *
 * @remarks A break's restore leg uses it to prove the unmodified file on the terms of a real run.
 */
function runAllThemes(tokensPath) {
  const violations = [];
  for (const theme of THEMES) {
    checkPairs(tokensPath, [], violations, theme);
    checkLadder(tokensPath, violations, theme);
  }
  return [...new Set(violations)];
}

const CHECKS = {
  pairs: (violations, tokensPath, extraBgs, theme) =>
    checkPairs(tokensPath, extraBgs, violations, theme),
  ladder: (violations, tokensPath, extraBgs, theme) =>
    checkLadder(tokensPath, violations, theme),
};

const BREAKS = {
  pairs: runBreakPairs,
  ladder: runBreakLadder,
  light: runBreakLight,
  all: runBreakAll,
};

function readFlag(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx < 0) return null;
  const value = argv[idx + 1];
  if (value == null || value.startsWith("-")) {
    console.error(`${flag} requires a value`);
    process.exit(1);
  }
  return value;
}

function readAllFlags(argv, flag) {
  const values = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag) {
      const value = argv[i + 1];
      if (value == null || value.startsWith("-")) {
        console.error(`${flag} requires a value`);
        process.exit(1);
      }
      values.push(value);
      i++;
    }
  }
  return values;
}

async function main() {
  const argv = process.argv.slice(2);

  const tokensFlagValue = readFlag(argv, "--tokens");
  const tokensPath = tokensFlagValue
    ? path.resolve(process.cwd(), tokensFlagValue)
    : path.resolve(process.cwd(), DEFAULT_TOKENS_PATH);

  const extraBgRaw = readAllFlags(argv, "--extra-bg");
  const extraBgs = extraBgRaw.map((raw) => {
    const eq = raw.indexOf("=");
    if (eq < 0) {
      console.error(`--extra-bg requires name=hex, got "${raw}"`);
      process.exit(1);
    }
    const name = raw.slice(0, eq);
    const hex = raw.slice(eq + 1);
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
      console.error(`--extra-bg hex must be #rrggbb, got "${raw}"`);
      process.exit(1);
    }
    return [name, hex];
  });

  const checkName = readFlag(argv, "--check");
  if (checkName != null && !Object.hasOwn(CHECKS, checkName)) {
    console.error(
      `unknown check "${checkName}", valid: ${Object.keys(CHECKS).join(", ")}`,
    );
    process.exit(1);
  }

  const breakName = readFlag(argv, "--break");
  if (breakName != null && !Object.hasOwn(BREAKS, breakName)) {
    console.error(
      `unknown break "${breakName}", valid: ${Object.keys(BREAKS).join(", ")}`,
    );
    process.exit(1);
  }

  if (Object.keys(CHECKS).length === 0) {
    console.error(
      "contrast-113: refusing to exit 0, CHECKS is empty (would read as a vacuous pass)",
    );
    process.exit(1);
  }

  const themeName = readFlag(argv, "--theme");
  if (themeName != null && !THEMES.includes(themeName)) {
    console.error(`unknown theme "${themeName}", valid: ${THEMES.join(", ")}`);
    process.exit(1);
  }

  if (breakName != null) {
    const result = await BREAKS[breakName](tokensPath);
    console.log(
      `\n--break ${breakName} summary: tripFired=${result.tripFired} restoreClean=${result.restoreClean}`,
    );
    if (!result.tripFired) {
      console.log(
        `FAIL (self-check): the trip leg did NOT report the expected violation for "${breakName}", the check is a dead instrument.`,
      );
      process.exit(1);
    }
    if (!result.restoreClean) {
      console.log(
        `FAIL (self-check): the restore leg for "${breakName}" still reports a violation after re-running against the real tokens.css.`,
      );
      process.exit(1);
    }
    console.log(
      `PASS (--break ${breakName} self-check): trip leg correctly reported the violation, restore leg re-passed clean.`,
    );
    process.exit(0);
  }

  const found = [];
  const legs = checkName != null ? [checkName] : Object.keys(CHECKS);
  const themes = themeName != null ? [themeName] : THEMES;

  for (const theme of themes) {
    for (const leg of legs) {
      const result = CHECKS[leg](found, tokensPath, extraBgs, theme);
      if (leg === "pairs") {
        console.log(`\n## Pair contrast (${theme})`);
        printPairsTable(result.rows);
        console.log(
          `\nSummary (${theme}): ${result.pairCount} pair(s) checked, ${result.failCount} failing, ${result.residualCount} residual.`,
        );
      } else {
        console.log(`\n## Elevation ladder (${theme})`);
        printLadderTable(result.rows);
      }
    }
  }
  const violations = [...new Set(found)];

  if (violations.length > 0) {
    console.log(`\nFAIL: ${violations.length} violation(s)`);
    for (const v of violations) console.log(`  ${v}`);
    process.exit(1);
  }

  console.log("\nPASS");
  process.exit(0);
}

main().catch((err) => {
  console.error(`contrast-113 failed: ${err.stack ?? err.message}`);
  process.exit(1);
});
