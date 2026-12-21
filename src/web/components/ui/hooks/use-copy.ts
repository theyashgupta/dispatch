import { useEffect, useState } from "react";
import { createCopyFeedback, type CopySource, type CopyStatus } from "./copy";

export function useCopy(source: CopySource) {
  const [status, setStatus] = useState<CopyStatus | null>(null);
  const [feedback] = useState(() => createCopyFeedback(setStatus));
  useEffect(() => feedback.cancel, [feedback]);

  return { status, copy: () => feedback.copy(source, navigator.clipboard) };
}
