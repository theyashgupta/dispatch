import type { Element } from "hast";

type CopyClipboard = Pick<Clipboard, "writeText"> | undefined;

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

function sourceText(source: CopySource): string {
  if ("command" in source) return source.command;
  const code = source.children.find(
    (child) => child.type === "element" && child.tagName === "code",
  );
  if (code?.type !== "element") return "";
  return elementText(code).replace(/\n$/, "");
}

export async function copySource(
  source: CopySource,
  clipboard: CopyClipboard,
): Promise<CopyStatus> {
  if (!clipboard) return "Copy failed";
  try {
    await clipboard.writeText(sourceText(source));
    return "Copied";
  } catch {
    return "Copy failed";
  }
}

export function createCopyFeedback(
  setStatus: (status: CopyStatus | null) => void,
) {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    attempt++;
    clearTimeout(timer);
  }

  async function copy(source: CopySource, clipboard: CopyClipboard) {
    cancel();
    const current = attempt;
    setStatus(null);
    const result = await copySource(source, clipboard);
    if (current !== attempt) return;
    setStatus(result);
    timer = setTimeout(() => setStatus(null), 2000);
  }

  return { copy, cancel };
}
