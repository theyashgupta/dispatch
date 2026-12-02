/**
 * Build docs/design/taste-pass/index.html from proposals.md and direction.md (LOCAL-243).
 *
 * Usage: node docs/design/taste-pass/harness/build-index.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const proposals = readFileSync(join(root, "proposals.md"), "utf8");
const direction = readFileSync(join(root, "direction.md"), "utf8");

const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Turn the inline markdown of one line into HTML: code, bold, links. */
const inline = (s) =>
  esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');

const lines = direction
  .split("\n")
  .filter((l) =>
    /^- \*\*(Product|Character|World|Moments|Signature)\.\*\*/.test(l),
  );
const directionHtml = lines
  .map((l) => `<li>${inline(l.slice(2))}</li>`)
  .join("\n");

const sections = [];
let current = null;
for (const line of proposals.split("\n")) {
  const head = line.match(/^## (.+)$/);
  if (head) {
    const pages = [...head[1].matchAll(/`mockups\/([a-z-]+)\.html`/g)].map(
      (m) => m[1],
    );
    current = {
      title: head[1].replace(/\s*\(mockups?:.*\)$/, ""),
      pages,
      items: [],
    };
    sections.push(current);
    continue;
  }
  const item = line.match(/^- \*\*(P-\d+) ([^*]+)\*\*\s?(.*)$/);
  if (item && current) {
    current.items.push({
      id: item[1],
      title: item[2].replace(/\.$/, ""),
      text: item[3],
      options: [],
    });
    continue;
  }
  const opt = line.match(/^ {2}- ([A-C]): (.*)$/);
  if (opt && current?.items.length)
    current.items.at(-1).options.push({ key: opt[1], text: opt[2] });
}

const pageNames = {
  panel: "Ticket panel",
  card: "Board card and member row",
  board: "Board",
  sidebar: "Sidebar and shell",
  inbox: "Inbox",
  today: "Today",
  tickets: "Tickets",
  accounts: "Accounts and usage",
  settings: "Settings and board settings",
  "command-centre": "Orchestrator command centre",
  dashboard: "Dashboard",
  buttons: "Every button, before and after",
  small: "Slack, empty sources, workspaces",
};
const existing = new Set(
  readdirSync(join(root, "mockups"))
    .filter((f) => f.endsWith(".html"))
    .map((f) => f.slice(0, -5)),
);
const order = [
  "panel",
  "card",
  "board",
  "buttons",
  "sidebar",
  "inbox",
  "today",
  "tickets",
  "accounts",
  "settings",
  "command-centre",
  "dashboard",
  "small",
];
const mockupList = order
  .filter((p) => existing.has(p))
  .map((p) => `<li><a href="mockups/${p}.html">${pageNames[p]}</a></li>`)
  .join("\n");

const count = sections.reduce((n, s) => n + s.items.length, 0);
const sectionHtml = sections
  .filter((s) => s.items.length)
  .map((s) => {
    const links = s.pages
      .filter((p) => existing.has(p))
      .map((p) => `<a href="mockups/${p}.html">${pageNames[p]}</a>`)
      .join(", ");
    const items = s.items
      .map((it) => {
        const opts = it.options.length
          ? `<ul class="opts">${it.options.map((o) => `<li><b>${it.id} ${o.key}</b> ${inline(o.text)}</li>`).join("")}</ul>`
          : "";
        return `<li id="${it.id}"><span class="pid">${it.id}</span><div><b>${esc(it.title)}.</b> ${inline(it.text)}${opts}</div></li>`;
      })
      .join("\n");
    return `<section><h2>${esc(s.title)}</h2>${links ? `<p class="note">Mockups: ${links}</p>` : ""}<ol class="plist">\n${items}\n</ol></section>`;
  })
  .join("\n");

const html = `<!doctype html>
<html lang="en" data-theme="dark" data-w="1440">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dispatch taste pass, LOCAL-243</title>
<link rel="stylesheet" href="../../../src/web/styles/tokens.css">
<link rel="stylesheet" href="mockups/shared.css">
<link rel="stylesheet" href="index.css">
<script src="mockups/shared.js"></script>
</head>
<body>
<header class="review-bar">
  <h1>Dispatch taste pass</h1>
  <span class="note">LOCAL-243, phase 2 review</span>
  <span class="spacer"></span>
  <div class="switch" role="group" aria-label="Theme"><button data-set="theme=dark">Dark</button><button data-set="theme=light">Light</button></div>
</header>
<main class="index">
<section class="lead">
  <p>Every "before" is a real capture of this branch in a seeded sandbox. Every "after" is static HTML on the real tokens. Each mockup page has a Dark and Light switch and a 1440 and 390 switch. Answer by id: accept, reject, or change, and name the option where there is one (option A is the recommended one). No app code changes before your answer.</p>
  <p><a href="audit.md">Audit</a> (verdicts for 56 surfaces, signs with locations, button census) · <a href="direction.md">Direction</a> · <a href="proposals.md">Proposals as text</a> (${count} ids)</p>
  <p><b>Built:</b> <a href="pages/index.html">Before and after, every route and panel state</a> (real captures, both themes, both widths) · <a href="audit-2.md">Second audit</a> (no surface too dense) · <a href="baselines.md">Changed visual baselines</a></p>
</section>
<section>
  <h2>Direction</h2>
  <ul class="direction">
${directionHtml}
  </ul>
</section>
<section>
  <h2>Mockups</h2>
  <ul class="mockups">
${mockupList}
  </ul>
</section>
${sectionHtml}
<p class="note">Method: unslop by Damir Sokolovsky (<a href="https://x.com/heydamir">@heydamir</a>), CC BY 4.0, with the LOCAL-243 density rules on top.</p>
</main>
</body>
</html>
`;
writeFileSync(join(root, "index.html"), html);
console.log(`index.html: ${count} ids, ${existing.size} mockup pages`);
