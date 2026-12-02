import { useState } from "react";

interface ChainNumberSettingOptions {
  saved: number;
  parse: (draft: string) => number | null;
}

/**
 * Hold the draft and error state of one numeric chain setting for a shared save.
 *
 * @remarks The caller owns the mutation and sends both numbers in one patch, so the hook imports no
 * query code. The draft clears after an accepted save, so the field shows the stored value again.
 */
export function useChainNumberSetting({
  saved,
  parse,
}: ChainNumberSettingOptions) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const text = draft ?? String(saved);
  const value = parse(text);

  return {
    draft: text,
    value,
    invalid: value === null,
    saveErrorText: error,
    savedText: justSaved ? "Saved" : undefined,
    onChange: (next: string) => {
      setDraft(next);
      setJustSaved(false);
    },
    onSaveStart: () => setJustSaved(false),
    onSaveResult: (
      result: { ok: true } | { ok: false; error: string } | null,
    ) => {
      setError(
        result === null
          ? "Couldn't save the setting."
          : result.ok
            ? null
            : result.error,
      );
      if (result?.ok) {
        setDraft(null);
        setJustSaved(true);
      }
    },
  };
}
