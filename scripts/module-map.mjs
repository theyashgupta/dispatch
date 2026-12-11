#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const TSV = "docs/design/backend-module-map.tsv";

/**
 * Read the file-level import graph from a saved depcruise JSON, or run depcruise.
 *
 * @remarks The JSON is about 3 MB, so maxBuffer must exceed the 1 MB default.
 */
function loadGraph(jsonPath) {
  const raw = jsonPath
    ? readFileSync(jsonPath, "utf8")
    : execFileSync(
        "npx",
        [
          "depcruise",
          "src/server",
          "--output-type",
          "json",
          "--no-config",
          "--ts-pre-compilation-deps",
          "--ts-config",
          "tsconfig.json",
        ],
        { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
      );
  return JSON.parse(raw).modules;
}

const isSource = (p) =>
  p?.startsWith("src/server/") &&
  !p.endsWith(".test.ts") &&
  !p.includes("/test-support/");

const rows = new Map(
  readFileSync(TSV, "utf8")
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .map(([path, module]) => [path, module]),
);

/**
 * The module of a file: its TSV row, else the folder name under src/server/modules.
 *
 * @remarks The fallback keeps the map valid while LOCAL-285 moves files into modules/<name>.
 */
function moduleOf(path) {
  return rows.get(path) ?? path.match(/^src\/server\/modules\/([^/]+)\//)?.[1];
}

const modules = loadGraph(process.argv[2]).filter((m) => isSource(m.source));
const files = new Set(modules.map((m) => m.source));
const unclassified = [...files].filter((f) => !moduleOf(f));
const fileCount = new Map();
for (const f of files) {
  const mod = moduleOf(f) ?? "?";
  fileCount.set(mod, (fileCount.get(mod) ?? 0) + 1);
}

const edges = new Map();
for (const m of modules) {
  const from = moduleOf(m.source);
  for (const d of m.dependencies) {
    const to = moduleOf(d.resolved);
    if (!isSource(d.resolved) || !from || !to || from === to) continue;
    const key = `${from} -> ${to}`;
    if (!edges.has(key)) edges.set(key, new Set());
    edges.get(key).add(`${m.source} -> ${d.resolved}`);
  }
}

/** Tarjan strongly connected components over the module graph. */
function tarjan(nodes, next) {
  let index = 0;
  const idx = new Map(),
    low = new Map(),
    stack = [],
    onStack = new Set(),
    out = [];
  const visit = (v) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of next(v)) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      out.push(scc.sort());
    }
  };
  for (const v of nodes) if (!idx.has(v)) visit(v);
  return out;
}

const succ = new Map();
for (const key of edges.keys()) {
  const [a, b] = key.split(" -> ");
  if (!succ.has(a)) succ.set(a, []);
  succ.get(a).push(b);
}
const sccs = tarjan(
  [...fileCount.keys()].sort(),
  (v) => succ.get(v) ?? [],
).filter((s) => s.length > 1);

/**
 * Print one SCC as its mutual module pairs, with the file imports of the lighter direction.
 *
 * @remarks The lighter direction of a mutual pair is the cheapest set of imports to cut.
 */
function printScc(scc) {
  console.log(`\n## SCC: ${scc.join(", ")}`);
  for (const a of scc)
    for (const b of scc) {
      const ab = edges.get(`${a} -> ${b}`),
        ba = edges.get(`${b} -> ${a}`);
      if (a >= b || !ab || !ba) continue;
      const [lite, liteKey] =
        ab.size <= ba.size ? [ab, `${a} -> ${b}`] : [ba, `${b} -> ${a}`];
      console.log(
        `${a} <-> ${b}: ${ab.size} / ${ba.size}; back edge ${liteKey}:`,
      );
      for (const p of [...lite].sort()) console.log(`  ${p}`);
    }
  for (const v of scc) {
    const mutual = scc.some(
      (w) => edges.has(`${v} -> ${w}`) && edges.has(`${w} -> ${v}`),
    );
    if (mutual) continue;
    const path = shortestCycle(v, scc);
    console.log(`${v} (no mutual pair), shortest cycle: ${path.join(" -> ")}`);
    for (let i = 1; i < path.length; i++) {
      console.log(
        `  ${[...edges.get(`${path[i - 1]} -> ${path[i]}`)].sort().join("\n  ")}`,
      );
    }
  }
}

/** Breadth-first search for the shortest module cycle through `start`, as a module path. */
function shortestCycle(start, scc) {
  const prev = new Map([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const v = queue.shift();
    for (const w of succ.get(v) ?? []) {
      if (!scc.includes(w)) continue;
      if (w === start) {
        const path = [start];
        for (let u = v; u !== start; u = prev.get(u)) path.splice(1, 0, u);
        path.push(start);
        return path;
      }
      if (!prev.has(w)) {
        prev.set(w, v);
        queue.push(w);
      }
    }
  }
}

console.log(`# Files per module (${files.size} files)`);
for (const [mod, n] of [...fileCount].sort((a, b) => b[1] - a[1]))
  console.log(`${mod}\t${n}`);

console.log(`\n# Module edges (${edges.size})`);
for (const [key, pairs] of [...edges].sort())
  console.log(`${key}: ${pairs.size}`);

console.log(`\n# Cycles (SCCs with more than one module): ${sccs.length}`);
sccs.forEach(printScc);

console.log(`\n# Unclassified files: ${unclassified.length}`);
for (const f of unclassified) console.log(`  ${f}`);
const stale = [...rows.keys()].filter((p) => !files.has(p));
if (stale.length)
  console.log(`\n# Info: ${stale.length} TSV rows not in the graph`);
process.exitCode = unclassified.length ? 1 : 0;
