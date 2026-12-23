const key = "dsp.composer-drafts";
const maxLength = 100000;
const maxDrafts = 50;
const maxTotal = 200000;
type Draft = { text: string; at: number; marker?: string };
type Drafts = Map<string, Draft>;

function valid(value: unknown): value is Draft {
  return (
    typeof value === "object" &&
    value !== null &&
    ("marker" in value
      ? Object.keys(value).length === 3 &&
        typeof value.marker === "string" &&
        value.marker.length > 0 &&
        value.marker.length <= 128
      : Object.keys(value).length === 2) &&
    "text" in value &&
    typeof value.text === "string" &&
    "at" in value &&
    typeof value.at === "number" &&
    Number.isFinite(value.at) &&
    value.at >= 0
  );
}

function load(): Drafts {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      let repair = false;
      const drafts: Drafts = new Map();
      for (const [id, value] of Object.entries(parsed)) {
        if (!id || !valid(value) || value.text.length > maxLength) {
          repair = true;
          continue;
        }
        drafts.set(id, value);
      }
      const bounded = limited(drafts);
      if (repair || bounded.size !== drafts.size) persist(bounded);
      return bounded;
    }
  } catch {}
  try {
    localStorage.removeItem(key);
  } catch {}
  return new Map();
}

function limited(drafts: Drafts) {
  const ordered = [...drafts].sort((a, b) => a[1].at - b[1].at);
  let total = ordered.reduce((sum, [, draft]) => sum + draft.text.length, 0);
  while (ordered.length > maxDrafts || total > maxTotal) {
    total -= ordered.shift()![1].text.length;
  }
  return new Map(ordered);
}

export function readDraftEntry(id: string) {
  return load().get(id);
}

export function readDraft(id: string): string {
  return readDraftEntry(id)?.text ?? "";
}

/** A stale poll in another tab must not erase the last merged return id. */
export function writeDraft(
  id: string,
  text: string,
  unsentId?: string | null,
): void {
  const drafts = load();
  const marker = unsentId ?? drafts.get(id)?.marker;
  drafts.delete(id);
  if (text || marker)
    drafts.set(id, { text: text.slice(0, maxLength), at: Date.now(), marker });
  persist(limited(drafts));
}

function persist(drafts: Drafts) {
  try {
    if (!drafts.size) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(Object.fromEntries(drafts)));
  } catch {}
}

export function removeDraft(id: string): void {
  const drafts = load();
  if (drafts.delete(id)) persist(drafts);
}
