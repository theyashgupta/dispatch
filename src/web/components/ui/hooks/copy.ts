import type { Element } from "hast";
import { writeClipboard } from "./clipboard";

export type CopyStatus = "Copied" | "Copy failed";
export type CopySource = Element | { command: string };

function elementText(element: Element): string {
  return element.children
    .map((child) => {
      if (child.type === "text") return child.value;
      return child.type === "element" ? elementText(child) : "";
    })
    .join("");
}

function sourceText(source: string | CopySource): string {
  if (typeof source === "string") return source;
  if ("command" in source) return source.command;
  const code = source.children.find(
    (child) => child.type === "element" && child.tagName === "code",
  );
  if (code?.type !== "element") return "";
  return elementText(code).replace(/\n$/, "");
}

export function createCopyFeedback(
  setStatus: (status: CopyStatus | null) => void,
  write = writeClipboard,
) {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    attempt++;
    clearTimeout(timer);
  }

  async function copy(source: string | CopySource) {
    cancel();
    const current = attempt;
    setStatus(null);
    let result: CopyStatus;
    try {
      await write(sourceText(source));
      result = "Copied";
    } catch {
      result = "Copy failed";
    }
    if (current !== attempt) return;
    setStatus(result);
    timer = setTimeout(() => setStatus(null), 2000);
  }

  return { copy, cancel };
}
