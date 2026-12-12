import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Move TypeScript files with `git mv` and rewrite every import that names them.
 *
 * @remarks
 * Usage: `node scripts/move-files.mjs <from> <to> [<from> <to> ...]`, paths relative to the
 * repository root. The import rewrite is the TypeScript language service rename (the same edit an
 * editor makes), so a move changes import paths only and no other text.
 */
function main(args) {
  if (args.length === 0 || args.length % 2 !== 0) {
    console.error(
      "usage: node scripts/move-files.mjs <from> <to> [<from> <to> ...]",
    );
    return 1;
  }
  const root = process.cwd();
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(root, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  const texts = new Map(config.fileNames.map((f) => [f, ts.sys.readFile(f)]));
  const versions = new Map();
  const moved = new Set();
  /**
   * Folders that only the in-memory moves create.
   *
   * @remarks
   * `git mv` runs after all edits, so a new folder is not on disk yet. Without this set an import
   * of a file that already moved into a new folder does not resolve, and the rename of its
   * importer keeps the path from the old folder.
   */
  const newDirs = new Set();
  const host = {
    getCompilationSettings: () => config.options,
    getScriptFileNames: () => [...texts.keys()],
    getScriptVersion: (f) => String(versions.get(f) ?? 0),
    getScriptSnapshot: (f) => {
      const text = texts.get(f) ?? ts.sys.readFile(f);
      return text === undefined
        ? undefined
        : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => root,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    fileExists: (f) => texts.has(f) || (!moved.has(f) && ts.sys.fileExists(f)),
    readFile: (f) => texts.get(f) ?? ts.sys.readFile(f),
    readDirectory: ts.sys.readDirectory,
    directoryExists: (d) => newDirs.has(d) || ts.sys.directoryExists(d),
    getDirectories: ts.sys.getDirectories,
  };
  const service = ts.createLanguageService(host);
  const changed = new Set();
  const pairs = [];
  for (let i = 0; i < args.length; i += 2) {
    const from = path.resolve(root, args[i]);
    const to = path.resolve(root, args[i + 1]);
    if (!texts.has(from)) throw new Error(`not in tsconfig.json: ${args[i]}`);
    if (fs.existsSync(to)) throw new Error(`target exists: ${args[i + 1]}`);
    pairs.push([from, to]);
  }

  for (const [from, to] of pairs) {
    const edits = service.getEditsForFileRename(from, to, {}, {});
    for (const { fileName, textChanges } of edits) {
      const sorted = [...textChanges].sort(
        (a, b) => b.span.start - a.span.start,
      );
      let text = texts.get(fileName) ?? ts.sys.readFile(fileName);
      for (const { span, newText } of sorted) {
        text =
          text.slice(0, span.start) +
          newText +
          text.slice(span.start + span.length);
      }
      texts.set(fileName, text);
      versions.set(fileName, (versions.get(fileName) ?? 0) + 1);
      changed.add(fileName);
    }
    texts.set(to, texts.get(from));
    texts.delete(from);
    for (
      let d = path.dirname(to);
      !newDirs.has(d) && !ts.sys.directoryExists(d);
      d = path.dirname(d)
    ) {
      newDirs.add(d);
    }
    moved.add(from);
    versions.set(to, (versions.get(from) ?? 0) + 1);
    if (changed.delete(from)) changed.add(to);
  }

  for (const [from, to] of pairs) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    execFileSync("git", ["mv", from, to]);
  }
  for (const file of changed) fs.writeFileSync(file, texts.get(file));
  console.log(
    `moved ${pairs.length} file(s), rewrote imports in ${changed.size} file(s)`,
  );

  for (const [from] of pairs) {
    const stem = path
      .relative(root, from)
      .replace(/^src\//, "")
      .replace(/\.ts$/, "");
    const hits = spawnSync("git", ["grep", "-n", "-F", stem], {
      encoding: "utf8",
    }).stdout;
    if (hits) console.log(`text that still names ${stem}:\n${hits}`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
