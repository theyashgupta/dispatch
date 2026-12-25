import {
  ChevronDown,
  Lock,
  PenLine,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import {
  CHAT_PERMISSION_BUSY,
  CHAT_PERMISSION_WAIT,
  CHAT_PERMISSION_MODEL,
  CHAT_PERMISSION_BACKGROUND,
  chatPermissionMode,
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

const options = {
  ask: { icon: Lock, description: "Ask before commands and file changes." },
  acceptEdits: {
    icon: PenLine,
    description: "Auto-approve edits, ask before other actions.",
  },
  auto: {
    icon: ShieldCheck,
    description:
      "Supported providers approve routine actions. Others still ask.",
  },
  skip: {
    icon: ShieldOff,
    description: "Allow commands and edits without prompts.",
  },
};

interface ChatPermissionControlProps {
  mode: ChatPermissionMode;
  askOnly?: boolean;
  reason?: string;
  saving?: boolean;
  failed?: boolean;
  errorCode?: string | null;
  onOpen?: () => void;
  onChange: (mode: ChatPermissionMode) => void;
}

function failureText(code?: string | null) {
  switch (code) {
    case "background-work":
      return CHAT_PERMISSION_BACKGROUND;
    case "turn-running":
      return CHAT_PERMISSION_BUSY;
    case "messages-waiting":
      return CHAT_PERMISSION_WAIT;
    case "model-pending":
      return CHAT_PERMISSION_MODEL;
    default:
      return "Could not save permissions. Try again.";
  }
}

export function ChatPermissionControl({
  mode,
  askOnly,
  onChange,
  saving,
  failed,
  errorCode,
  onOpen,
  reason,
}: ChatPermissionControlProps) {
  const current = askOnly ? "ask" : chatPermissionMode(mode);
  const Icon = options[current].icon;
  const disabled = askOnly || saving || !!reason;
  const message = saving
    ? "Saving permissions…"
    : (reason ?? (failed ? failureText(errorCode) : null));
  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) onOpen?.();
        }}
      >
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            className="max-w-48 min-w-0 gap-1.5 text-xs data-[state=open]:bg-accent"
            aria-label={`Permissions: ${PERMISSION_LABELS[current]}`}
          >
            <Icon aria-hidden="true" />
            <span className="min-w-0 truncate text-foreground">
              {PERMISSION_LABELS[current]}
            </span>
            {!askOnly && <ChevronDown aria-hidden="true" />}
          </Button>
        </DropdownMenuTrigger>
        {!disabled && (
          <DropdownMenuContent
            side="top"
            align="start"
            className="w-72 max-w-(--radix-dropdown-menu-content-available-width)"
          >
            <DropdownMenuRadioGroup
              value={current}
              onValueChange={(value) => {
                const next = CHAT_PERMISSION_MODES.find((m) => m === value);
                if (next !== undefined && next !== current) onChange(next);
              }}
            >
              {CHAT_PERMISSION_MODES.map((m) => {
                const { icon: ItemIcon, description } = options[m];
                return (
                  <DropdownMenuRadioItem key={m} value={m}>
                    <ItemIcon aria-hidden="true" />
                    <span className="flex min-w-0 flex-col whitespace-normal">
                      <span>{PERMISSION_LABELS[m]}</span>
                      <span className="text-xs text-muted-foreground">
                        {description}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        )}
      </DropdownMenu>
      {message && (
        <span
          role={failed ? "alert" : "status"}
          className={
            failed
              ? "basis-full text-xs text-destructive-text"
              : "basis-full text-xs text-muted-foreground"
          }
        >
          {message}
        </span>
      )}
    </>
  );
}
