import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const manifestSchema = z.strictObject({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  paths: z.array(z.string().min(1)).min(1),
  notes: z.array(
    z.strictObject({ version: z.string(), change: z.string().min(1) }),
  ),
});

export interface GoldenSet<TCase> {
  version: string;
  cases: TCase[];
}

/**
 * Load the manifest and one JSON file for each decision path, and validate each case.
 *
 * @remarks A missing expected field would give a wrong score with no warning, so each case
 * must pass a strict schema. The loader also fails on an unknown path, a missing path file and
 * a duplicate id.
 */
export function loadGoldenSet<TCase extends { id: string; path: string }>(
  dir: string,
  caseSchema: z.ZodType<TCase>,
): GoldenSet<TCase> {
  const manifest = manifestSchema.parse(
    JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")),
  );
  if (!manifest.notes.some((note) => note.version === manifest.version)) {
    throw new Error(`manifest notes have no entry for ${manifest.version}`);
  }
  const files = fs.readdirSync(dir).filter((f) => f !== "manifest.json");
  for (const file of files) {
    if (!manifest.paths.includes(path.basename(file, ".json"))) {
      throw new Error(`golden file ${file} is not a path in the manifest`);
    }
  }
  const cases: TCase[] = [];
  const ids = new Set<string>();
  for (const name of manifest.paths) {
    const file = path.join(dir, `${name}.json`);
    if (!fs.existsSync(file)) throw new Error(`missing golden file ${file}`);
    const parsed = z
      .array(caseSchema)
      .parse(JSON.parse(fs.readFileSync(file, "utf8")));
    for (const item of parsed) {
      if (item.path !== name) {
        throw new Error(`case ${item.id} has path ${item.path} in ${file}`);
      }
      if (ids.has(item.id)) throw new Error(`duplicate case id ${item.id}`);
      ids.add(item.id);
      cases.push(item);
    }
  }
  return { version: manifest.version, cases };
}
