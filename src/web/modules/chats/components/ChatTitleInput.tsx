import { useId, useRef, useState } from "react";
import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  RENAME_ERROR_COPY,
  renameError,
  type RenameError,
} from "@/modules/chats/domain/chat-history";

interface ChatTitleInputProps {
  title: string;
  className?: string;
  onSave: (title: string, keyboard: boolean) => void;
  onCancel: (keyboard: boolean) => void;
}

export function ChatTitleInput({
  title,
  className,
  onSave,
  onCancel,
}: ChatTitleInputProps) {
  const [value, setValue] = useState(title);
  const [error, setError] = useState<RenameError | null>(null);
  const done = useRef(false);
  const errorId = useId();

  function save(keyboard: boolean) {
    const next = value.trim();
    const problem = renameError(next);
    if (problem !== null) {
      setError(problem);
      return;
    }
    done.current = true;
    if (next === title) onCancel(keyboard);
    else onSave(next, keyboard);
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <Input
        autoFocus
        aria-label="Chat title"
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        maxLength={CHAT_TITLE_MAX}
        value={value}
        className="h-7 px-2 text-sm"
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            save(true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            done.current = true;
            onCancel(true);
          }
        }}
        onBlur={() => {
          if (done.current) return;
          if (renameError(value) === null) save(false);
          else {
            done.current = true;
            onCancel(false);
          }
        }}
      />
      {error === null ? null : (
        <p id={errorId} className="m-0 text-xs text-destructive-text">
          {RENAME_ERROR_COPY[error]}
        </p>
      )}
    </div>
  );
}
