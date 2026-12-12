import type { ReactNode } from "react";
import { MODAL_SELECTOR } from "@/components/ui/hooks/use-shortcuts";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { passEscapeToDialog } from "@/modules/pull-requests/hooks/use-pr-shortcuts";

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
            passEscapeToDialog(event);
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
