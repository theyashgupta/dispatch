/**
 * Build docs/design/taste-pass/pages/index.html: every captured shot as a real before and after pair (LOCAL-243).
 *
 * Usage: node docs/design/taste-pass/harness/build-pages.mjs
 */
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const after = new Set(readdirSync(join(root, "pages", "after")));
const shots = [
  ...new Set(
    readdirSync(join(root, "captures", "before"))
      .filter((f) => f.endsWith(".png"))
      .map((f) => f.replace(/\.(dark|light)-(1440|390)\.png$/, "")),
  ),
].sort((a, b) => a.localeCompare(b));

const pair = (shot) => {
  const has = ["dark", "light"].every((t) =>
    ["1440", "390"].every((w) => after.has(`${shot}.${t}-${w}.png`)),
  );
  return `<section id="${shot}">
  <div class="pair-head"><h2>${shot}</h2>${has ? "" : '<p class="note">After capture missing for at least one theme or width.</p>'}</div>
  <div class="pair">
    <div class="side"><span class="side-label"><b>Before</b>, origin/main</span><img class="shot" loading="lazy" data-shot="${shot}" data-dir="../captures/before" alt=""></div>
    <div class="side"><span class="side-label"><b>After</b>, this branch</span><img class="shot" loading="lazy" data-shot="${shot}" data-dir="after" alt=""></div>
  </div>
</section>`;
};

const html = `<!doctype html>
<html lang="en" data-theme="dark" data-w="1440">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Before and after, every route and panel state, LOCAL-243</title>
<link rel="stylesheet" href="../../../../src/web/styles/tokens.css">
<link rel="stylesheet" href="../mockups/shared.css">
<script src="pages.js"></script>
</head>
<body>
<header class="review-bar">
  <a class="home" href="../index.html">Taste pass</a>
  <h1>Before and after, ${shots.length} shots</h1>
  <span class="spacer"></span>
  <div class="switch" role="group" aria-label="Theme"><button data-set="theme=dark">Dark</button><button data-set="theme=light">Light</button></div>
  <div class="switch" role="group" aria-label="Width"><button data-set="w=1440">1440</button><button data-set="w=390">390</button></div>
</header>
<main class="page">
<p class="note">Both sides are real screenshots of the same seeded sandbox: before from origin/main, after from this branch. The after sandbox ran a day later (2 December against 1 December), so ages read hours older and the Today window, which starts at local midnight, leaves out the To Do card APP-133; needs input and agent done cards ignore that window. ${shots.map((s) => `<a href="#${s}">${s}</a>`).join(" · ")}</p>
${shots.map(pair).join("\n")}
</main>
</body>
</html>
`;
writeFileSync(join(root, "pages", "index.html"), html);
console.log(
  `pages/index.html: ${shots.length} shots, ${after.size} after files`,
);
