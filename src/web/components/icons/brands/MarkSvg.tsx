import type { ReactNode } from "react";

export interface MarkProps {
  size?: number;
}

interface MarkSvgProps {
  size: number;
  viewBox?: string;
  children: ReactNode;
}

export function MarkSvg({
  size,
  viewBox = "0 0 24 24",
  children,
}: MarkSvgProps) {
  return (
    <svg
      viewBox={viewBox}
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}
