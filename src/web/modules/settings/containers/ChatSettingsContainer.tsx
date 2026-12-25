import { SendKeySetting } from "@/components/chat/SendKeySetting";
import { useState } from "react";
import {
  CHAT_IDLE_STOP_MINUTES_RANGE,
  CHAT_PROCESS_CAP_RANGE,
  type ChatSettings,
} from "../../../../shared/chats.js";
import { shouldSeedDraft } from "../../../../shared/draft-seed.js";
import { SettingsPanelLayout } from "@/components/SettingsPanelLayout";
import { NumberSettingSection } from "@/components/NumberSettingSection";
import { parseChatSetting } from "@/modules/settings/domain/chat-settings";
import {
  useChatSettingsQuery,
  useSaveChatSettingsMutation,
} from "@/modules/settings/queries/settings-queries";

interface ChatSettingsContainerProps {
  onSaved: () => void;
}

const LOAD_ERROR = "Couldn't load the chat settings. Reopen settings to retry.";
const SAVE_ERROR = "Couldn't save chat settings. Try again.";

export function ChatSettingsContainer({ onSaved }: ChatSettingsContainerProps) {
  const query = useChatSettingsQuery();
  const saveIdle = useSaveChatSettingsMutation();
  const saveCap = useSaveChatSettingsMutation();
  const [idleDraft, setIdleDraft] = useState("");
  const [capDraft, setCapDraft] = useState("");
  const [seeded, setSeeded] = useState<typeof query.data>();
  const [edited, setEdited] = useState(false);
  if (query.data && shouldSeedDraft(query.data, seeded, edited)) {
    setSeeded(query.data);
    setIdleDraft(String(query.data.idleStopMinutes));
    setCapDraft(String(query.data.processCap));
  }
  const idleStopMinutes = parseChatSetting(
    idleDraft,
    CHAT_IDLE_STOP_MINUTES_RANGE,
  );
  const processCap = parseChatSetting(capDraft, CHAT_PROCESS_CAP_RANGE);
  const loadErrorText = query.isError ? LOAD_ERROR : undefined;

  const save = (
    mutation: ReturnType<typeof useSaveChatSettingsMutation>,
    change: Partial<ChatSettings> | null,
  ) => {
    if (mutation.isPending || change === null || query.data === undefined) {
      return;
    }
    mutation.mutate(
      { ...query.data, ...change },
      {
        onSuccess: (result) => {
          if (result.ok) onSaved();
        },
      },
    );
  };
  const saveErrorText = (
    mutation: ReturnType<typeof useSaveChatSettingsMutation>,
  ) => (mutation.isError || mutation.data?.ok === false ? SAVE_ERROR : null);

  return (
    <SettingsPanelLayout gap="wide">
      <SendKeySetting />
      <NumberSettingSection
        id="chat-idle-stop"
        label="Idle stop (minutes)"
        ariaLabel="Idle stop in minutes"
        min={CHAT_IDLE_STOP_MINUTES_RANGE.min}
        max={CHAT_IDLE_STOP_MINUTES_RANGE.max}
        hint="An idle chat process stops after this many minutes. The next message starts it again."
        value={idleDraft}
        invalid={idleStopMinutes === null}
        invalidText={`Enter a whole number between ${CHAT_IDLE_STOP_MINUTES_RANGE.min} and ${CHAT_IDLE_STOP_MINUTES_RANGE.max}.`}
        loadErrorText={loadErrorText}
        saveErrorText={saveErrorText(saveIdle)}
        saveLabel="Save idle stop"
        saving={saveIdle.isPending}
        onChange={(value) => {
          setEdited(true);
          setIdleDraft(value);
        }}
        onSave={() =>
          save(saveIdle, idleStopMinutes === null ? null : { idleStopMinutes })
        }
      />
      <NumberSettingSection
        id="chat-process-cap"
        label="Chat processes"
        ariaLabel="Chat processes that run at one time"
        min={CHAT_PROCESS_CAP_RANGE.min}
        max={CHAT_PROCESS_CAP_RANGE.max}
        hint="At most this many chat processes run at one time. One more start stops the oldest idle chat."
        value={capDraft}
        invalid={processCap === null}
        invalidText={`Enter a whole number between ${CHAT_PROCESS_CAP_RANGE.min} and ${CHAT_PROCESS_CAP_RANGE.max}.`}
        saveErrorText={saveErrorText(saveCap)}
        saveLabel="Save chat processes"
        saving={saveCap.isPending}
        onChange={(value) => {
          setEdited(true);
          setCapDraft(value);
        }}
        onSave={() =>
          save(saveCap, processCap === null ? null : { processCap })
        }
      />
    </SettingsPanelLayout>
  );
}
