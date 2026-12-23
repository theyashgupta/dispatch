const key = "dsp.composer-drafts";
const maxLength = 20000;
const maxDrafts = 50;
const maxTotal = 200000;
type Draft = { text: string; at: number };
type Drafts = Map<string, Draft>;

function valid(value: unknown): value is Draft {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).every((key) => key === "text" || key === "at") &&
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

export function readDraft(id: string): string {
  return load().get(id)?.text ?? "";
}

export function writeDraft(id: string, text: string): void {
  const drafts = load();
  drafts.delete(id);
  if (text) drafts.set(id, { text: text.slice(0, maxLength), at: Date.now() });
  persist(limited(drafts));
}

function persist(drafts: Drafts) {
  try {
    if (!drafts.size) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(Object.fromEntries(drafts)));
  } catch {}
}

/** An accepted send may settle after the user has saved a different draft. */
export function removeDraft(id: string, expected?: string): void {
  const drafts = load();
  if (expected !== undefined && drafts.get(id)?.text !== expected) return;
  if (drafts.delete(id)) persist(drafts);
}
