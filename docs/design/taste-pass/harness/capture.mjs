/**
 * Taste pass capture (LOCAL-243): screenshots every route and every ticket panel state of a
 * running sandbox at 1440 and 390 px in the dark and light themes.
 *
 * Usage: node docs/design/taste-pass/harness/capture.mjs <port> <out-dir> [filter]
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const [port, out, filter] = [process.argv[2], process.argv[3], process.argv[4]];
const base = `http://127.0.0.1:${port}`;
mkdirSync(out, { recursive: true });

const PAGES = [
  "today",
  "inbox",
  "ask",
  "board",
  "dashboard",
  "tickets",
  "pull-requests",
  "errors",
  "meetings",
  "calendar",
  "slack",
  "accounts",
  "playbooks",
  "vault",
  "archive",
  "workspaces",
  "flow",
  "settings",
  "orchestrator",
];
const shots = [
  ...PAGES.map((p) => ({ name: `route-${p}`, hash: `/${p}` })),
  { name: "route-settings-accounts", hash: "/settings/accounts" },
  { name: "route-boards", hash: "/boards" },
  { name: "route-board-local", hash: "/boards/LOCAL" },
  { name: "route-board-local-inbox", hash: "/boards/LOCAL/inbox" },
  { name: "route-board-local-dashboard", hash: "/boards/LOCAL/dashboard" },
  { name: "route-board-local-settings", hash: "/boards/LOCAL/settings" },
  { name: "route-board-orc", hash: "/boards/ORC" },
  { name: "route-board-orc-dashboard", hash: "/boards/ORC/dashboard" },
  { name: "route-board-orc-orchestrator", hash: "/boards/ORC/orchestrator" },
  { name: "state-card-hover", hash: "/boards/LOCAL", hover: "APP-131" },
  ...[
    ["APP-118", "live session, two sessions, draft PR"],
    ["APP-119", "live session, needs input"],
    ["APP-115", "lost session, PR open, checks pass"],
    ["APP-116", "lost session, no PR"],
    ["APP-110", "in review, PR checks failing"],
    ["REVIEW-77", "review card"],
    ["APP-131", "todo, Linear comments"],
    ["APP-132", "todo, blocked by"],
    ["APP-133", "todo, start error"],
    ["GROUP-1", "group card"],
    ["APP-121", "group member"],
    ["APP-140", "inbox, Linear"],
    ["LOCAL-7", "inbox, local ticket"],
    ["APP-104", "done, awaiting cleanup"],
    ["APP-099", "done"],
  ].map(([id]) => ({ name: `panel-${id}`, hash: "/boards/LOCAL", card: id })),
  {
    name: "panel-APP-118-details",
    hash: "/boards/LOCAL",
    card: "APP-118",
    click: "Details",
  },
  { name: "panel-GROUP-21-orc", hash: "/boards/ORC", card: "GROUP-21" },
  { name: "panel-GROUP-22-orc", hash: "/boards/ORC", card: "GROUP-22" },
].filter((s) => !filter || s.name.includes(filter));

const browser = await chromium.launch();
for (const theme of ["dark", "light"]) {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      colorScheme: theme,
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
      timezoneId: "UTC",
      locale: "en-US",
    });
    await context.addInitScript(
      (value) => localStorage.setItem("dsp.theme", value),
      theme,
    );
    const page = await context.newPage();
    for (const s of shots) {
      const query = s.card ? `?card=${s.card}` : "";
      try {
        await page.goto(`${base}/${query}#${s.hash}`, {
          waitUntil: "domcontentloaded",
        });
        await page.waitForTimeout(1800);
        if (s.hover)
          await page.getByText(s.hover, { exact: true }).first().hover();
        if (s.click)
          await page
            .getByRole("button", { name: s.click, exact: true })
            .last()
            .click({ force: true });
        if (s.hover || s.click) await page.waitForTimeout(600);
        await page.screenshot({
          path: join(out, `${s.name}.${theme}-${width}.png`),
        });
      } catch (err) {
        console.error(
          `FAIL ${s.name} ${theme} ${width}: ${err.message.split("\n")[0]}`,
        );
      }
    }
    await context.close();
    console.log(`done ${theme} ${width}`);
  }
}
await browser.close();
