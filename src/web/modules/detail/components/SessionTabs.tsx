import type { ReactNode } from "react";
import { MessageSquare, SquareTerminal } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type SessionTab = "chat" | "terminal";

const PANEL =
  "col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col data-[state=inactive]:pointer-events-none data-[state=inactive]:invisible";

interface SessionTabsProps {
  value: SessionTab;
  onValueChange: (tab: SessionTab) => void;
  terminalDisabledReason: string | null;
  chat: ReactNode;
  terminal: ReactNode;
  toolbar?: ReactNode;
}

export function SessionTabs({
  value,
  onValueChange,
  terminalDisabledReason,
  chat,
  terminal,
  toolbar = null,
}: SessionTabsProps) {
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        if (next === "chat" || next === "terminal") onValueChange(next);
      }}
      className="flex min-h-0 flex-auto flex-col gap-0"
    >
      <div className="flex min-w-0 items-center gap-x-(--space-sm) border-b border-border px-(--space-lg)">
        <TabsList variant="line" aria-label="Session view" className="shrink-0">
          <TabsTrigger value="chat">
            <MessageSquare aria-hidden="true" />
            Chat
          </TabsTrigger>
          <span title={terminalDisabledReason ?? undefined} className="flex">
            <TabsTrigger
              value="terminal"
              disabled={terminalDisabledReason !== null}
              aria-description={terminalDisabledReason ?? undefined}
            >
              <SquareTerminal aria-hidden="true" />
              Terminal
            </TabsTrigger>
          </span>
        </TabsList>
        {toolbar !== null && (
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-(--space-sm) py-(--space-xs)">
            {toolbar}
          </div>
        )}
      </div>
      <div className="grid min-h-60 flex-auto grid-cols-1 grid-rows-1">
        <TabsContent value="chat" forceMount className={PANEL}>
          {chat}
        </TabsContent>
        <TabsContent value="terminal" forceMount className={PANEL}>
          {terminal}
        </TabsContent>
      </div>
    </Tabs>
  );
}
