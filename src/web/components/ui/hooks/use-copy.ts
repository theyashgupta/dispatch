import { useEffect, useRef, useState } from "react";
import { copySource, type CopySource, type CopyStatus } from "./copy";

export function useCopy(source: CopySource) {
  const [status, setStatus] = useState<CopyStatus | null>(null);
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      attempt.current++;
      clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    const current = ++attempt.current;
    clearTimeout(timer.current);
    setStatus(null);
    const result = await copySource(source, navigator.clipboard);
    if (current !== attempt.current) return;
    setStatus(result);
    timer.current = setTimeout(() => setStatus(null), 2000);
  }

  return { status, copy };
}
