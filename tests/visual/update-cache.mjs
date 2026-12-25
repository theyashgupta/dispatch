import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Write a fresh update-check cache that names this version as the latest.
 *
 * @remarks `GET /api/update` reads the npm registry unless the cache is fresh for this version, and a newer release would then put the update notice into the screenshots.
 */
export function seedUpdateCache(dir) {
  const { version } = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../package.json"), "utf8"),
  );
  writeFileSync(
    join(dir, "update-check.json"),
    JSON.stringify({
      checkedFrom: version,
      lastCheckedAt: new Date().toISOString(),
      latestSeen: version,
    }),
  );
}
