/** Keep navigation valid after a streamed answer shrinks.
 * @remarks Adapted from T3 Code stepThreadFindIndex.
 */
export function stepMatch(index: number, total: number, delta: number) {
  if (!total) return 0;
  const current = Math.min(Math.max(0, index), total - 1);
  return (((current + delta) % total) + total) % total;
}

/** Preserve DOM offsets when matching keyboard quotes and mixed case.
 * @remarks Adapted from T3 Code foldThreadSearchCase.
 */
function fold(text: string) {
  return text
    .replaceAll("İ", "i")
    .toLowerCase()
    .replace(/ς/g, "σ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');
}

/** Match literal phrases across displayed whitespace without changing source offsets.
 * @remarks Adapted from T3 Code findThreadSearchOccurrences.
 */
export function occurrences(
  text: string,
  query: string,
  lengths: number[] = [],
) {
  const offsets: number[] = [];
  if (!query.trim()) return offsets;
  const pattern = fold(query.trim())
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  for (const match of fold(text).matchAll(new RegExp(pattern, "gu"))) {
    offsets.push(match.index);
    lengths.push(match[0].length);
  }
  return offsets;
}

/** Group inline text into ranges so markup can split a match without joining unrelated messages.
 * @remarks Adapted from T3 Code collectFindRuns and threadFindHighlights.
 */
export function messageRanges(root: HTMLElement, query: string) {
  const ranges: Range[] = [];
  const nodes: { node: Text; start: number }[] = [];
  let text = "";
  const flush = () => {
    if (!nodes.length) return;
    const lengths: number[] = [];
    let cursor = 0;
    const locate = (offset: number) => {
      while (cursor + 1 < nodes.length && nodes[cursor + 1].start <= offset)
        cursor++;
      return nodes[cursor];
    };
    occurrences(text, query, lengths).forEach((start, i) => {
      const end = start + lengths[i];
      const first = locate(start);
      const last = locate(end - 1);
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      ranges.push(range);
    });
    nodes.length = 0;
    text = "";
  };
  const visit = (node: Node) => {
    if (node instanceof Text) {
      if (node.length) {
        nodes.push({ node, start: text.length });
        text += node.data;
      }
      return;
    }
    if (
      !(node instanceof Element) ||
      node.matches(
        'button,svg,script,style,time,[hidden],[aria-hidden="true"],.sr-only,.hidden',
      )
    )
      return;
    const block = node.matches(
      "div,p,pre,li,blockquote,table,td,th,h1,h2,h3,h4,h5,h6,section,article,br",
    );
    if (block) flush();
    node.childNodes.forEach(visit);
    if (block) flush();
  };
  root.querySelectorAll('[role="log"] [data-event-id]').forEach(visit);
  return ranges;
}

/** Highlight via ranges so streaming React nodes and selections stay intact.
 * @remarks Adapted from T3 Code threadFindHighlights.
 */
export function highlightMatches(
  root: HTMLElement,
  ranges: Range[],
  index: number,
  reveal: boolean,
) {
  const current = ranges[index];
  if (typeof Highlight !== "undefined" && CSS.highlights) {
    const others = new Highlight();
    for (const range of ranges) if (range !== current) others.add(range);
    CSS.highlights.set("chat-matches", others);
    CSS.highlights.set(
      "chat-current",
      new Highlight(...(current ? [current] : [])),
    );
  }
  const log = root.querySelector('[role="log"]');
  if (!reveal || !current || !log) return;
  const rect = current.getBoundingClientRect();
  const view = log.getBoundingClientRect();
  if (rect.top < view.top + 56 || rect.bottom > view.bottom)
    log.scrollTop += rect.top - view.top - view.height / 2;
}

/** Keep the search status silent until there is a phrase to find.
 * @remarks Adapted from T3 Code ThreadFindBar and formatThreadFindCount.
 */
export function findCount(query: string, index: number, total: number) {
  return query.trim()
    ? `${total ? stepMatch(index, total, 0) + 1 : 0} of ${total}`
    : "";
}

/** Keep native find available in the pane beside an embedded conversation. */
export function canFind(wholePage: boolean, body: boolean, inside: boolean) {
  return wholePage || body || inside;
}
