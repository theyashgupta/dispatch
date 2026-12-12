import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

interface PrDetailSheetProps {
  id: string;
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function PrDetailSheet({
  id,
  open,
  title,
  onClose,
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
          if (
            event.target instanceof Element &&
            event.target.closest("[data-request-open]") !== null
          ) {
            event.preventDefault();
          }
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
