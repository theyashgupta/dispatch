import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  decideScan,
  paneNeedsSize,
  type Decision,
  type ScanInput,
  type SessionState,
} from "../src/server/adapters/markers/scan-decision.js";
import { isRecapOverlay } from "../src/server/modules/providers/index.js";

const FIXTURE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "replay-fixtures",
);

interface Tick {
  pane: string[];
  width?: number | null;
  height?: number | null;
  column: string;
  lastMarker?: string;
}

interface Fixture {
  class: string;
  session?: string;
  covers?: string[];
  ticks: Tick[];
}

interface TickRecord {
  decision: Decision;
  next: SessionState;
}

/**
 * Null / missing geometry -> NaN.
 *
 * @remarks The sentinel the shell passes when it never fetched geometry, or when its paneSize probe threw because the session vanished between capture and size.
 */
function geometry(value: number | null | undefined): number {
  return value == null ? Number.NaN : value;
}

/** Replay one fixture's tick sequence. See docs/adr/watcher-replay.md. */
function replay(fixture: Fixture): TickRecord[] {
  let prev: SessionState = { markerFreeStreak: 0 };
  const records: TickRecord[] = [];
  for (const tick of fixture.ticks) {
    const pane = tick.pane.join("\n");
    let record: TickRecord;
    if (tick.column === "todo" || isRecapOverlay(pane)) {
      record = { decision: { kind: "nothing" }, next: prev };
    } else {
      const probe: ScanInput = {
        pane,
        width: Number.NaN,
        height: Number.NaN,
        column: tick.column,
        lastMarker: tick.lastMarker,
      };
      const useGeometry = paneNeedsSize(probe);
      const input: ScanInput = {
        ...probe,
        width: useGeometry ? geometry(tick.width) : Number.NaN,
        height: useGeometry ? geometry(tick.height) : Number.NaN,
      };
      record = decideScan(input, prev);
    }
    records.push(record);
    prev = record.next;
  }
  return records;
}

/**
 * Deterministic JSON with recursively sorted object keys.
 *
 * @remarks A diff is order-independent.
 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(
          Object.entries(val as globalThis.Record<string, unknown>).sort(
            ([a], [b]) => (a < b ? -1 : 1),
          ),
        )
      : val,
  );
}

/**
 * List of the top-level `next` field NAMES whose subtree differs.
 *
 * @remarks A mismatch report prints ONLY the class name, the tick index, the decision KINDS and the NAMES of the differing `next` fields, never any fixture pane text, marker reason, or baseline value.
 */
function changedNextFields(
  golden: SessionState,
  actual: SessionState,
): string[] {
  const fields = ["flip", "agentView", "markerFreeStreak"] as const;
  return fields.filter(
    (field) => canonical(golden[field]) !== canonical(actual[field]),
  );
}

function fixtureFiles(): string[] {
  return readdirSync(FIXTURE_DIR)
    .filter((name) => name.endsWith(".json") && !name.endsWith(".golden.json"))
    .sort();
}

function readFixture(file: string): Fixture {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")) as Fixture;
}

function goldenPath(file: string): string {
  return join(FIXTURE_DIR, file.replace(/\.json$/, ".golden.json"));
}

function record(): void {
  for (const file of fixtureFiles()) {
    const fixture = readFixture(file);
    const records = replay(fixture);
    writeFileSync(goldenPath(file), JSON.stringify(records, null, 2) + "\n");
    console.log(`recorded ${fixture.class} (${records.length} ticks)`);
  }
}

function check(): void {
  const files = fixtureFiles();
  let failures = 0;
  for (const file of files) {
    const fixture = readFixture(file);
    let golden: TickRecord[];
    try {
      golden = JSON.parse(
        readFileSync(goldenPath(file), "utf8"),
      ) as TickRecord[];
    } catch {
      console.error(`MISSING GOLDEN ${fixture.class} — run --record`);
      failures++;
      continue;
    }
    const actual = replay(fixture);
    if (actual.length !== golden.length) {
      console.error(
        `LENGTH ${fixture.class}: golden ${golden.length} ticks, replay produced ${actual.length}`,
      );
      failures++;
      continue;
    }
    for (let i = 0; i < actual.length; i++) {
      if (canonical(actual[i]) === canonical(golden[i])) continue;
      const fields = changedNextFields(golden[i].next, actual[i].next);
      console.error(
        `MISMATCH ${fixture.class} tick ${i}: decision golden.kind=${golden[i].decision.kind} ` +
          `actual.kind=${actual[i].decision.kind}; next-fields-changed=[${fields.join(",")}]`,
      );
      failures++;
    }
  }
  if (failures === 0) {
    console.log(
      `PASS: replay decisions match the golden over ${files.length} fixtures`,
    );
    process.exit(0);
  }
  console.error(
    `FAIL: ${failures} decision divergence(s) from the recorded golden`,
  );
  process.exit(1);
}

if (process.argv.includes("--help")) {
  console.log(
    "usage: tsx scripts/replay-watcher.ts [--record | --check]\n" +
      "  --record  replay the fixture corpus and (re)write each <class>.golden.json\n" +
      "  --check   replay the corpus and diff decisions against the committed golden (exit 1 on any diff)",
  );
  process.exit(0);
} else if (process.argv.includes("--record")) {
  record();
} else if (process.argv.includes("--check")) {
  check();
} else {
  console.error("usage: tsx scripts/replay-watcher.ts [--record | --check]");
  process.exit(2);
}
