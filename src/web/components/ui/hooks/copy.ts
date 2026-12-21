import type { Element } from "hast";

export type CopyStatus = "Copied" | "Copy failed";
export type CopySource = Element | { command: string };

function sourceText(source: CopySource): string {
  if ("command" in source) return source.command;
  const code = source.children.find(
    (child) => child.type === "element" && child.tagName === "code",
  );
  if (code?.type !== "element") return "";
  return code.children
    .map((child) => (child.type === "text" ? child.value : ""))
    .join("");
}

export async function copySource(
  source: CopySource,
  clipboard: Pick<Clipboard, "writeText"> | undefined,
): Promise<CopyStatus> {
  if (!clipboard) return "Copy failed";
  try {
    await clipboard.writeText(sourceText(source));
    return "Copied";
  } catch {
    return "Copy failed";
  }
}
