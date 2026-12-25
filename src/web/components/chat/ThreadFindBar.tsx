import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  canFind,
  findCount,
  highlightMatches,
  messageRanges,
  stepMatch,
} from "./thread-find";

interface ThreadFindBarProps {
  wholePage?: boolean;
  root: RefObject<HTMLDivElement | null>;
}

export function ThreadFindBar({ root, wholePage = false }: ThreadFindBarProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState({ index: 0, total: 0 });
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const active = useRef(0);
  const matches = useRef<Range[]>([]);
  const close = () => {
    setOpen(false);
    if (opener.current?.isConnected)
      opener.current.focus({ preventScroll: true });
  };
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const chat = root.current;
      if (
        !chat ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      if (
        event.key !== "Escape" &&
        (!(event.ctrlKey || event.metaKey) ||
          event.shiftKey ||
          event.altKey ||
          event.key.toLowerCase() !== "f")
      )
        return;
      const focus = document.activeElement;
      if (
        event.key !== "Escape" &&
        !canFind(wholePage, focus === document.body, chat.contains(focus))
      )
        return;
      if (
        !chat.getClientRects().length ||
        chat.closest('[inert],[aria-hidden="true"]')
      )
        return;
      const layer = document.querySelector(
        'dialog[open],[role="alertdialog"],[role="menu"],[role="dialog"]:not([data-slot="sheet-content"])',
      );
      if (layer && !layer.contains(chat)) return;
      const sheet = document.querySelector(
        '[data-slot="sheet-content"][data-state="open"]',
      );
      if (sheet && !sheet.contains(chat)) return;
      const overlay = document.querySelector(
        'aside[data-side-panel="overlay"]:not([inert])',
      );
      if (overlay && !overlay.contains(chat)) return;
      if (event.key === "Escape" && document.querySelector('[role="listbox"]'))
        return;
      if (
        event.target instanceof Element &&
        event.target.closest(".xterm,[data-terminal]")
      )
        return;
      if (event.key === "Escape") {
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!open)
        opener.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
      setOpen(true);
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [root, open, wholePage]);
  useLayoutEffect(() => {
    if (open) {
      input.current?.focus();
      input.current?.select();
    }
  }, [open]);
  useLayoutEffect(() => {
    const chat = root.current;
    if (!open || !chat || !query.trim()) return;
    const refresh = (reveal: boolean) => {
      const ranges = messageRanges(chat, query);
      matches.current = ranges;
      const total = ranges.length;
      const index = stepMatch(active.current, total, 0);
      active.current = index;
      highlightMatches(chat, ranges, index, reveal);
      setPosition((previous) =>
        previous.index === index && previous.total === total
          ? previous
          : { index, total },
      );
    };
    refresh(true);
    const observer = new MutationObserver((records) => {
      if (
        records.some(
          (record) =>
            record.target === chat ||
            record.target.parentElement?.closest('[role="log"]') ||
            record.target === chat.querySelector('[role="log"]'),
        )
      )
        refresh(false);
    });
    observer.observe(chat, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
      matches.current = [];
      globalThis.CSS?.highlights?.delete("chat-matches");
      globalThis.CSS?.highlights?.delete("chat-current");
    };
  }, [open, query, root]);
  if (!open) return null;
  const { index, total } = position;
  const step = (delta: number) => {
    const next = stepMatch(index, total, delta);
    active.current = next;
    setPosition({ index: next, total });
    if (root.current)
      highlightMatches(root.current, matches.current, next, true);
  };
  return (
    <div
      data-chat-find=""
      className="absolute inset-x-2 top-2 z-10 ml-auto flex max-w-md items-center gap-1 rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-(--shadow-float)"
    >
      <Input
        ref={input}
        aria-label="Find in chat"
        placeholder="Find in chat"
        value={query}
        onChange={(event) => {
          active.current = 0;
          setQuery(event.target.value);
          setPosition({ index: 0, total: 0 });
        }}
        onKeyDown={(event) => {
          if (
            event.key !== "Enter" ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          step(event.shiftKey ? -1 : 1);
        }}
      />
      <span
        role="status"
        className="shrink-0 px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
      >
        {findCount(query, index, total)}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={!total}
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        onClick={() => step(-1)}
      >
        <ChevronUp aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={!total}
        aria-label="Next match"
        title="Next match (Enter)"
        onClick={() => step(1)}
      >
        <ChevronDown aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close find"
        onClick={close}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}
