export interface FileMention {
  path: string;
  kind: "file" | "directory";
}
export const FILE_QUERY_MAX = 256;

export type FileSearch = (
  query: string,
  signal: AbortSignal,
) => Promise<FileMention[]>;

interface FileTrigger {
  start: number;
  end: number;
  query: string;
}

/**
 * Keep a parenthesized mention open until its closing parenthesis.
 * @remarks Trigger and menu behavior adapted from T3 Code composerTrigger.ts, ComposerCommandMenu.tsx, useComposerMenuItems.ts and composerCommandKey.ts.
 */
export function fileTrigger(
  text: string,
  caret: number,
  limit?: number,
): FileTrigger | null {
  const before = text.slice(Math.max(0, caret - FILE_QUERY_MAX - 2), caret);
  const match = /(?:^|[\s(])@([^\s"']*)$/u.exec(before);
  if (!match) return null;
  const query = match[1];
  if (query.length > FILE_QUERY_MAX || /[^:]:\d+(?:-\d+)?$/u.test(query))
    return null;
  const start = caret - query.length - 1;
  if (start > 0 && !/[\s(]/u.test(text.charAt(start - 1))) return null;
  const wrapped = text[start - 1] === "(";
  let depth = 0;
  let end = start + 1;
  while (
    end < (limit ?? text.length) &&
    !/[\s,"'!?;:]/u.test(text.charAt(end))
  ) {
    if (text[end] === "(") depth++;
    if (text[end] === ")") {
      if (!depth) break;
      depth--;
    }
    end++;
  }
  if (end < caret) return null;
  while (end > caret && /[.\]}]/u.test(text.charAt(end - 1))) end--;
  if (
    limit === undefined &&
    !wrapped &&
    !/[./\\_-]/u.test(text.slice(start + 1, end))
  )
    end = caret;
  return { start, end, query };
}

export function insertMention(
  text: string,
  trigger: FileTrigger,
  item: FileMention,
) {
  const path = item.path + (item.kind === "directory" ? "/" : "");
  const insert = path.includes(" ") ? `@"${path}" ` : `@${path} `;
  return {
    text: text.slice(0, trigger.start) + insert + text.slice(trigger.end),
    caret: trigger.start + insert.length,
  };
}
