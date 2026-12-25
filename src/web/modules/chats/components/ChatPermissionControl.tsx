import { ChevronDown, ShieldCheck, ShieldOff } from "lucide-react";
import {
  CHAT_PERMISSION_MODES,
  type ChatPermissionMode,
} from "../../../../shared/chats.js";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PERMISSION_LABELS } from "@/modules/chats/domain/chat-home";

interface ChatPermissionControlProps {
  mode: ChatPermissionMode;
  askOnly?: boolean;
  onChange: (mode: ChatPermissionMode) => void;
}

export function ChatPermissionControl({
  mode,
  askOnly,
  onChange,
}: ChatPermissionControlProps) {
  const Icon = mode === "ask" ? ShieldCheck : ShieldOff;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="max-w-48 min-w-0 gap-1.5 text-xs data-[state=open]:bg-accent"
          aria-label={`Permissions: ${PERMISSION_LABELS[mode]}`}
        >
          <Icon aria-hidden="true" />
          <span className="min-w-0 truncate text-foreground">
            {PERMISSION_LABELS[mode]}
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(value) => {
            const next = CHAT_PERMISSION_MODES.find((m) => m === value);
            if (next !== undefined) onChange(next);
          }}
        >
          {CHAT_PERMISSION_MODES.map((m) => (
            <DropdownMenuRadioItem
              key={m}
              value={m}
              disabled={askOnly && m !== "ask"}
            >
              {PERMISSION_LABELS[m]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
