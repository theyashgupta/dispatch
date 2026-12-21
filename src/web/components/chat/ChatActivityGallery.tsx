import { useEffect, useState } from "react";
import type { ActivityItem } from "../../../shared/session-activity.js";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { Button } from "@/components/ui/button";
import { SessionChat } from "./SessionChat";

const events: ChatEvent[] = [
  { id: "send", seq: 1, type: "user", text: "Check the file name." },
  {
    id: "tool",
    seq: 2,
    type: "tool",
    name: "Read",
    summary: "index.md",
    detail: { kind: "read", path: "index.md" },
  },
  {
    id: "reply",
    seq: 3,
    type: "assistant",
    text: "The file name is index.md.",
  },
];

const frames: ActivityItem[][] = [
  [],
  [{ kind: "status", label: "Pondering", thinking: true }],
  [{ kind: "tool", label: "Read", detail: "index.md" }],
  [],
];

export function ChatActivityGallery() {
  const [step, setStep] = useState(-1);
  const items = frames[step];
  useEffect(() => {
    if (!items) return;
    const timer = setTimeout(() => setStep(step + 1), 1500);
    return () => clearTimeout(timer);
  }, [step, items]);
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <Button
        className="self-center"
        disabled={!!items}
        onClick={() => setStep(0)}
      >
        Play
      </Button>
      <SessionChat
        live
        working={!!items}
        activity={
          items?.length ? { items, at: new Date().toISOString() } : null
        }
        events={events.slice(0, step < 0 ? 0 : Math.max(1, step))}
        load="success"
        found={step >= 0}
        hasOlder={false}
        loadingOlder={false}
        formatNote={null}
        status={null}
        composer={{ enabled: true }}
        sendPending={false}
        sendFeedback={null}
        onLoadOlder={() => {}}
        onRetry={() => {}}
        onSend={() => Promise.resolve(false)}
      />
    </main>
  );
}
