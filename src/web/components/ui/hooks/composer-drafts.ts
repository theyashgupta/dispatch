const key = "dsp.composer-drafts";
const maxLength = 100000;
const maxDrafts = 50;
const maxTotal = 200000;
const historyLimit = 10;
type ReturnHistory = { marker?: string; previousMarkers?: string[] };
type Draft = ReturnHistory & { text: string; at: number };
type Drafts = Map<string, Draft>;

function validMarker(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function valid(value: unknown): value is Draft {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).every((key) =>
      ["text", "at", "marker", "previousMarkers"].includes(key),
    ) &&
    (!("marker" in value) || validMarker(value.marker)) &&
    (!("previousMarkers" in value) ||
      ("marker" in value &&
        Array.isArray(value.previousMarkers) &&
        value.previousMarkers.length < historyLimit &&
        value.previousMarkers.every(validMarker))) &&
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

export function hasReturn(history: ReturnHistory, id: string) {
  return (
    history.marker === id || history.previousMarkers?.includes(id) === true
  );
}

/** Cache refreshes can deliver an older return after a newer one was edited. */
export function rememberReturn(
  history: ReturnHistory,
  id?: string | null,
): ReturnHistory {
  const { marker, previousMarkers } = history;
  if (!id || hasReturn(history, id)) return { marker, previousMarkers };
  return marker
    ? {
        marker: id,
        previousMarkers: [marker, ...(previousMarkers ?? [])].slice(
          0,
          historyLimit - 1,
        ),
      }
    : { marker: id };
}

export function combineDrafts(returned: string, typed: string) {
  return returned && typed ? returned + "\n\n" + typed : returned || typed;
}

/** Another tab can save a return between this composer's last poll and its delayed write. */
export function writeDraft(
  id: string,
  text: string,
  unsentId?: string | null,
  handled?: ReturnHistory,
): void {
  const drafts = load();
  const saved = drafts.get(id);
  if (handled && saved?.marker && !hasReturn(handled, saved.marker)) {
    text = combineDrafts(saved.text, text);
  }
  const history = rememberReturn(saved ?? {}, unsentId);
  drafts.delete(id);
  if (text || history.marker)
    drafts.set(id, {
      text: text.slice(0, maxLength),
      at: Date.now(),
      ...history,
    });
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
