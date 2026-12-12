import type { ReactNode, Ref } from "react";

export function PrListScroll({
  children,
  ref,
  onScroll,
}: {
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
  onScroll?: () => void;
}) {
  return (
    <div
      ref={ref}
      onScroll={onScroll}
      className="scroll-stable-y min-h-0 flex-1 scroll-pt-10 overflow-y-auto"
    >
      {children}
    </div>
  );
}
