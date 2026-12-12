import type { ReactNode } from "react";
import { MODAL_SELECTOR } from "@/components/ui/hooks/use-shortcuts";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

interface PrDetailSheetProps {
  id: string;
  open: boolean;
  title: string;
  onClose: () => void;
  onClosed: () => void;
  children: ReactNode;
}

const KEEPS_ESCAPE =
  'input, textarea, select, [contenteditable="true"], [role="combobox"], [data-request-open], aside[data-side-panel]';

const PASS_FRAMES = 10;
const passesLeft = new WeakMap<Event, number>();

function passToDialog(event: KeyboardEvent): void {
  const left = passesLeft.get(event) ?? PASS_FRAMES;
  const target = event.target;
  if (left === 0 || !(target instanceof EventTarget)) return;
  requestAnimationFrame(() => {
    if (document.querySelector(MODAL_SELECTOR) === null) return;
    const again = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    passesLeft.set(again, left - 1);
    target.dispatchEvent(again);
  });
}

export function PrDetailSheet({
  id,
  open,
  title,
  onClose,
  onClosed,
  children,
}: PrDetailSheetProps) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          if (document.querySelector(MODAL_SELECTOR) !== null) {
            event.preventDefault();
            passToDialog(event);
          } else if (
            event.target instanceof Element &&
            event.target.closest(KEEPS_ESCAPE) !== null
          ) {
            event.preventDefault();
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        className="w-full max-w-none gap-0 p-0 outline-none sm:max-w-none"
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <div id={id} className="flex min-h-0 flex-1 flex-col">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
