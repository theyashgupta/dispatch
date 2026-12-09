import {
  createFileTreeIconResolver,
  getBuiltInSpriteSheet,
} from "@pierre/trees";

export type IconHue =
  | "blue"
  | "cyan"
  | "gray"
  | "green"
  | "indigo"
  | "mauve"
  | "orange"
  | "pink"
  | "purple"
  | "red"
  | "teal"
  | "vermilion"
  | "yellow";

export interface FileIcon {
  token: string;
  hue: IconHue;
  viewBox: string;
  body: string;
}

export const TOKEN_HUE: Record<string, IconHue> = {
  astro: "purple",
  babel: "yellow",
  bash: "green",
  biome: "blue",
  bootstrap: "indigo",
  browserslist: "yellow",
  bun: "mauve",
  c: "blue",
  claude: "orange",
  cpp: "blue",
  css: "indigo",
  database: "purple",
  docker: "blue",
  eslint: "indigo",
  git: "vermilion",
  go: "cyan",
  graphql: "pink",
  html: "orange",
  image: "pink",
  javascript: "yellow",
  json: "orange",
  markdown: "green",
  mcp: "teal",
  npm: "red",
  oxc: "cyan",
  postcss: "red",
  prettier: "teal",
  python: "blue",
  react: "cyan",
  ruby: "red",
  rust: "orange",
  sass: "pink",
  svelte: "red",
  svg: "orange",
  svgo: "green",
  swift: "orange",
  table: "teal",
  tailwind: "cyan",
  terraform: "indigo",
  typescript: "blue",
  vite: "purple",
  vscode: "blue",
  vue: "green",
  wasm: "indigo",
  webpack: "blue",
  yml: "red",
  zig: "orange",
  zip: "orange",
};

const SYMBOLS = new Map(
  [
    ...getBuiltInSpriteSheet("complete").matchAll(
      /<symbol id="([^"]+)" viewBox="([^"]+)">([\s\S]*?)<\/symbol>/g,
    ),
  ].map((m) => [
    m[1],
    { viewBox: m[2], body: m[3].replace(/>\s+</g, "><").trim() },
  ]),
);

const resolver = createFileTreeIconResolver({ set: "complete" });

const GENERIC = "file-tree-icon-file";

/**
 * Resolves a file path to its colored file type icon from the `@pierre/trees` set.
 *
 * @remarks The hue table copies the package's own per-token colors, so a type the table does not
 * name falls back to gray as it does in the package.
 */
export function fileIcon(path: string): FileIcon {
  const resolved = resolver.resolveIcon(GENERIC, path);
  const token = resolved.token ?? "default";
  const symbol = SYMBOLS.get(resolved.name) ?? SYMBOLS.get(GENERIC);
  if (symbol === undefined) {
    throw new Error(`the @pierre/trees sprite has no ${GENERIC} symbol`);
  }
  return {
    token,
    hue: Object.hasOwn(TOKEN_HUE, token) ? TOKEN_HUE[token] : "gray",
    ...symbol,
  };
}
