import type { MouseEvent } from "react";

export function withoutBubbling(run: () => void) {
  return (event: MouseEvent) => {
    event.stopPropagation();
    run();
  };
}
