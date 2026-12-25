import { markdownSources } from "../../../shared/markdown-stream-blocks.js";
import {
  createContext,
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { CodeBlock } from "./CodeBlock";
import { Checkbox } from "@/components/ui/checkbox";
import { ImageWithFallback } from "@/components/icons/ImageWithFallback";
import { cn } from "@/lib/utils";
import { isAppHref, isHttpSrc } from "@/components/markdown/web-src";
import { markdownImageSource } from "../../../shared/markdown-image-source.js";
import { isWebUrl } from "../../../shared/web-url.js";

interface MarkdownProps {
  source: string;
  streaming?: boolean;
  attachmentBase?: string;
}

const BLOCK = "m-0 mb-2";
const HEADING = "m-0 mt-4 mb-2 font-semibold leading-tight";
const ANCHOR =
  "text-(--accent-text) underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const CELL = "border border-border px-2 py-1 text-sm";

const ALIGN: Record<string, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function cellAlign(style: { textAlign?: string } | undefined): string {
  return (style?.textAlign && ALIGN[style.textAlign]) || "text-left";
}

function renderImage(src: unknown, alt: string | undefined, base?: string) {
  if (typeof src !== "string" || src === "") return <>{alt}</>;
  const label = alt != null && alt !== "" ? alt : undefined;
  const imageSrc = markdownImageSource(src, base);
  if (imageSrc !== null) {
    return <ImageWithFallback key={src} src={imageSrc} alt={label} />;
  }
  if (!isWebUrl(src)) return <span>{label ?? src}</span>;
  return (
    <a href={src} target="_blank" rel="noopener noreferrer" className={ANCHOR}>
      {label ?? src}
    </a>
  );
}

const remarkPlugins = [remarkGfm];
const highlight = rehypeHighlight();
const rehypePlugins = [() => highlight];

const components: Components = {
  h1: ({ children }) => (
    <h1 className={cn(HEADING, "text-(length:--font-md-h1) text-foreground")}>
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className={cn(HEADING, "text-(length:--font-md-h2) text-foreground")}>
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3
      className={cn(
        HEADING,
        "text-(length:--font-md-h3) text-muted-foreground",
      )}
    >
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className={cn(HEADING, "text-sm text-muted-foreground")}>{children}</h4>
  ),
  h5: ({ children }) => (
    <h5 className={cn(HEADING, "text-sm text-muted-foreground")}>{children}</h5>
  ),
  h6: ({ children }) => (
    <h6 className={cn(HEADING, "text-sm text-muted-foreground")}>{children}</h6>
  ),
  p: ({ children }) => (
    <p
      className={cn(
        BLOCK,
        "text-base break-words wrap-anywhere text-foreground",
      )}
    >
      {children}
    </p>
  ),
  ul: ({ children, className }) => (
    <ul
      className={cn(
        BLOCK,
        className?.includes("contains-task-list")
          ? "list-none pl-1"
          : "list-disc pl-5",
      )}
    >
      {children}
    </ul>
  ),
  ol: ({ children, start }) => (
    <ol start={start} className={cn(BLOCK, "list-decimal pl-5")}>
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="mb-1 text-base text-foreground">{children}</li>
  ),
  a: ({ href, children }) =>
    href != null && (/^mailto:/i.test(href) || isAppHref(href)) ? (
      <a href={href} className={ANCHOR}>
        {children}
      </a>
    ) : href != null && isHttpSrc(href) ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={ANCHOR}
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ src, alt }) => renderImage(src, alt),
  input: ({ checked }) => (
    <Checkbox
      checked={checked === true}
      disabled
      className="mr-1.5 align-middle"
    />
  ),
  pre: CodeBlock,
  code: ({ children, className }) => (
    <code
      className={
        className || (typeof children === "string" && children.includes("\n"))
          ? "border-0 bg-transparent p-0 font-mono text-(length:--font-code)"
          : "rounded-sm border border-border bg-card px-1 py-0.5 font-mono text-(length:--font-code) text-foreground"
      }
    >
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className={cn(BLOCK, "overflow-x-auto")}>
      <table className="m-0 w-max min-w-full border-collapse">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th className={cn(CELL, "bg-card font-semibold", cellAlign(style))}>
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td className={cn(CELL, cellAlign(style))}>{children}</td>
  ),
  blockquote: ({ children }) => (
    <blockquote
      className={cn(
        BLOCK,
        "border-l-2 border-border pl-3 text-muted-foreground",
      )}
    >
      {children}
    </blockquote>
  ),
  hr: () => <hr className="mx-0 my-4 h-0 border-0 border-t border-border" />,
};

function attachmentAware(base: string): Components {
  return { ...components, img: ({ src, alt }) => renderImage(src, alt, base) };
}

const MarkdownBlock = memo(function MarkdownBlock({
  text,
  resolved,
  separator,
}: {
  text: string;
  resolved: Components;
  separator: boolean;
}) {
  return (
    <>
      {separator ? "\n" : null}
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        skipHtml
        components={resolved}
      >
        {text}
      </ReactMarkdown>
    </>
  );
});

export const MarkdownArrival = createContext<"new" | "update" | "history">(
  "history",
);

/**
 * Track the high water mark because reparsing a streaming block can replace its element.
 *
 * @remarks Adapted from T3 Code apps/web/src/index.css (MIT).
 */
export function Markdown({
  source,
  attachmentBase,
  streaming = false,
}: MarkdownProps) {
  const resolved = useMemo(
    () =>
      attachmentBase === undefined
        ? components
        : attachmentAware(attachmentBase),
    [attachmentBase],
  );
  const arrival = useContext(MarkdownArrival);
  const body = useRef<HTMLDivElement>(null);
  const seen = useRef<number | null>(null);
  useLayoutEffect(() => {
    const children = body.current?.children;
    if (!children) return;
    const start = seen.current ?? (arrival === "new" ? 0 : children.length);
    seen.current = Math.max(start, children.length);
    if (
      arrival === "history" ||
      start >= children.length ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    for (let i = start; i < children.length; i++)
      children[i].animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 600,
        easing: "ease-out",
      });
  }, [source, arrival]);
  const blocks = markdownSources(source, streaming);
  return (
    <div
      ref={body}
      className="md-body"
      data-arriving={arrival === "new" || undefined}
    >
      {blocks.map(({ text, offset }) => (
        <MarkdownBlock
          key={offset}
          text={text}
          resolved={resolved}
          separator={offset > 0}
        />
      ))}
    </div>
  );
}
