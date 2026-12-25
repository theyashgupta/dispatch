import {
  BOARD_SHORTCUTS,
  GLOBAL_SHORTCUTS,
  INBOX_SHORTCUTS,
  type ShortcutEntry,
} from "../../../../shared/shortcuts.js";
import {
  modifier as MOD_KEY,
  useSendKey,
} from "@/components/chat/composer-keys";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { useReturnFocus } from "@/modules/shell/hooks/use-return-focus";

export function CheatSheet({ onClose }: { onClose: () => void }) {
  const returnFocus = useReturnFocus();
  const mode = useSendKey();
  const chat: ShortcutEntry[] = [
    { key: "f", meta: true, label: "Find in chat" },
    { key: "s", meta: true, label: "Stash draft" },
  ];
  if (mode === "mod-enter-multiline") {
    chat.push(
      { key: "Enter", label: "Send one line" },
      { key: "Enter", meta: true, label: "Send multiple lines" },
    );
  } else {
    chat.push({
      key: "Enter",
      meta: mode === "mod-enter",
      label: "Send message",
    });
  }
  const groups = [
    { title: "Global", rows: GLOBAL_SHORTCUTS },
    { title: "Chat", rows: chat },
    { title: "Board", rows: BOARD_SHORTCUTS },
    { title: "Inbox", rows: INBOX_SHORTCUTS },
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="sm:max-w-[760px]"
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <div className="grid max-h-[70vh] grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-6 overflow-y-auto">
          {groups.map((group) => (
            <section key={group.title}>
              <h3 className="mb-2 text-sm font-semibold text-muted-foreground">
                {group.title}
              </h3>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {group.rows.map((row) => (
                  <li
                    key={row.label}
                    className="flex min-h-6 items-center justify-between gap-2 text-base text-foreground"
                  >
                    <span>{row.label}</span>
                    <span className="inline-flex gap-0.5">
                      {row.meta === true && <Kbd>{MOD_KEY}</Kbd>}
                      {row.shift && <Kbd>Shift</Kbd>}
                      <Kbd>
                        {row.meta && row.key.length === 1
                          ? row.key.toUpperCase()
                          : row.key}
                      </Kbd>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
