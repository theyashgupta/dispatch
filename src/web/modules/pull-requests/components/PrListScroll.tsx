import type { ReactNode, Ref } from "react";

export function PrListScroll({
  children,
  ref,
}: {
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      className="scroll-stable-y min-h-0 flex-1 scroll-pt-10 overflow-y-auto"
    >
      {children}
    </div>
  );
}
