import { useState, type ReactNode } from "react";
import type { Element } from "hast";
import { WrapText } from "lucide-react";
import { CopyButton } from "@/components/CopyButton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface CodeBlockProps {
  node?: Element;
  children?: ReactNode;
}

export function CodeBlock({ node, children }: CodeBlockProps) {
  const [wrapped, setWrapped] = useState(false);
  const code = node?.children[0];
  const classes =
    code?.type === "element" ? code.properties.className : undefined;
  const language = Array.isArray(classes)
    ? classes
        .find(
          (name): name is string =>
            typeof name === "string" && name.startsWith("language-"),
        )
        ?.slice("language-".length)
    : undefined;
  return (
    <div className="m-0 mb-2 min-w-0 rounded-md border border-border bg-card">
      <div className="flex items-center justify-end gap-1 border-b border-border py-1 pr-1 pl-3 text-xs text-muted-foreground">
        {language && (
          <span className="mr-auto min-w-0 truncate font-mono">{language}</span>
        )}
        <Button
          type="button"
          variant={wrapped ? "secondary" : "ghost"}
          size="icon-sm"
          aria-pressed={wrapped}
          aria-label={wrapped ? "Disable line wrap" : "Wrap lines"}
          onClick={() => setWrapped((value) => !value)}
        >
          <WrapText aria-hidden="true" />
        </Button>
        {node && <CopyButton source={node} />}
      </div>
      <pre
        className={cn(
          "m-0 overflow-x-auto px-3 py-2 font-mono",
          wrapped ? "wrap-anywhere whitespace-pre-wrap" : "whitespace-pre",
        )}
      >
        {children}
      </pre>
    </div>
  );
}
