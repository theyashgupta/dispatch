import { useState } from "react";
import { Field, FieldDescription, FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { modifier, notifyChatStorage, useSendKey } from "./composer-keys";

export function SendKeySetting() {
  const mode = useSendKey();
  const [failed, setFailed] = useState(false);
  return (
    <Field className="gap-2">
      <Label htmlFor="chat-send-key">Send key</Label>
      <Select
        value={mode}
        onValueChange={(value) => {
          try {
            window.localStorage.setItem("dsp.sendKey", value);
            notifyChatStorage();
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      >
        <SelectTrigger
          id="chat-send-key"
          aria-label="Send key"
          className="w-full max-w-80"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="enter">Enter</SelectItem>
          <SelectItem value="mod-enter-multiline">
            {modifier}+Enter for multiple lines
          </SelectItem>
          <SelectItem value="mod-enter">Always {modifier}+Enter</SelectItem>
        </SelectContent>
      </Select>
      <FieldDescription>
        {mode === "mod-enter"
          ? "Enter adds a new line."
          : mode === "mod-enter-multiline"
            ? "Enter sends a single line. Shift+Enter starts another line."
            : "Shift+Enter adds a new line."}
      </FieldDescription>
      {failed && (
        <FieldError>
          Couldn’t save the send key. Allow browser storage or free up space and
          try again.
        </FieldError>
      )}
    </Field>
  );
}
