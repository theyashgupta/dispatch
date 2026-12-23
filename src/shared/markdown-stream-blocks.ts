const DOCUMENT_WIDE_SYNTAX = /\[\^|^ {0,3}<[A-Za-z!?/]/;
const REFERENCE_DEFINITION =
  /^[ \t]*(?:(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t]))[ \t]*)*\[(?:\\.|[^[\]\\])+\]:/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const FENCE = /^ {0,3}(`{3,}(?![^`\n]*`)|~{3,})/;

/**
 * Keep the active tail intact when a blank line belongs to a fence or list.
 *
 * @remarks Adapted from T3 Code packages/shared/src/markdownStreamBlocks.ts (MIT).
 */
export function splitMarkdownStreamBlocks(text: string): string[] {
  if (/\r|\ufeff/.test(text)) return [text];
  const blocks: string[] = [];
  let start = 0;
  let offset = 0;
  let fence: string | undefined;
  let blank = false;
  let content = false;
  for (const line of text.split("\n")) {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker)
        fence = undefined;
    } else if (/^[ \t]*$/.test(line)) {
      blank = true;
    } else {
      if (
        !marker &&
        (DOCUMENT_WIDE_SYNTAX.test(line) || REFERENCE_DEFINITION.test(line))
      )
        return [text];
      if (blank && content && !/^[ \t]/.test(line) && !LIST_ITEM.test(line)) {
        blocks.push(text.slice(start, offset));
        start = offset;
      }
      if (
        !marker &&
        /^(?:[ \t]+|[-*+]\s+|\d+[.)]\s+).*(?:`{3,}|~{3,})/.test(line)
      )
        break;
      blank = false;
      content = true;
      fence = marker;
    }
    offset += line.length + 1;
  }
  blocks.push(text.slice(start));
  return blocks;
}

/**
 * The offset stays stable as the final block grows, so React can reuse each memoized block.
 *
 * @remarks Adapted from T3 Code apps/web/src/components/ChatMarkdown.tsx (MIT).
 */
export function markdownSources(text: string, streaming: boolean) {
  const blocks = streaming ? splitMarkdownStreamBlocks(text) : [text];
  let offset = 0;
  return blocks.map((source) => {
    const block = { text: source, offset };
    offset += source.length;
    return block;
  });
}
