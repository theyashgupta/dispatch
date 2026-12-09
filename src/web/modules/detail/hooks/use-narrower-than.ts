import { useLayoutEffect, useRef, useState } from "react";

/**
 * Track whether the referenced element is narrower than `px`.
 *
 * @remarks The element must have no padding: the first measure reads the border box and the observer reports the content box.
 */
export function useNarrowerThan<T extends HTMLElement>(px: number) {
  const ref = useRef<T>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el == null) return;
    setNarrow(el.getBoundingClientRect().width < px);
    const observer = new ResizeObserver(([entry]) =>
      setNarrow(entry.contentRect.width < px),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [px]);
  return [ref, narrow] as const;
}
