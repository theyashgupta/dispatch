import { ErrorAlert } from "@/components/ErrorAlert";
import { LoadingButton } from "@/components/LoadingButton";
import { NumberSettingSection } from "@/components/NumberSettingSection";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CLAUDE_ACCOUNTS_BOUNDS } from "../../../../shared/types.js";

const TERMS_TEXT =
  "Anthropic's terms do not address automatic moves between your own accounts. Automatic moves are off by default.";

export interface ChainNumberControl {
  draft: string;
  invalid: boolean;
  saveErrorText: string | null;
  savedText?: string;
  onChange: (value: string) => void;
}

export interface ChainSwitchNowControl {
  pending: boolean;
  note: { tone: "error" | "info"; text: string } | null;
  onSwitchNow: () => void;
}

interface ChainSettingsProps {
  autoMove: boolean;
  autoMovePending: boolean;
  autoMoveErrorText: string | null;
  threshold: ChainNumberControl;
  hysteresis: ChainNumberControl;
  switchNow: ChainSwitchNowControl;
  saving: boolean;
  onSave: () => void;
  onAutoMoveChange: (value: boolean) => void;
}

export function ChainSettings({
  autoMove,
  autoMovePending,
  autoMoveErrorText,
  threshold,
  hysteresis,
  switchNow,
  saving,
  onSave,
  onAutoMoveChange,
}: ChainSettingsProps) {
  return (
    <div className="flex flex-col gap-4" data-testid="chain-settings">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Switch
            id="chain-auto-move"
            checked={autoMove}
            disabled={autoMovePending}
            onCheckedChange={onAutoMoveChange}
            data-testid="chain-auto-move"
          />
          <Label htmlFor="chain-auto-move" className="text-sm font-semibold">
            Automatic moves
          </Label>
        </div>
        <p
          className="m-0 text-xs text-muted-foreground"
          data-testid="chain-terms"
        >
          {TERMS_TEXT}
        </p>
        {autoMoveErrorText && <ErrorAlert>{autoMoveErrorText}</ErrorAlert>}
      </div>

      <NumberSettingSection
        id="chain-threshold"
        label="Move threshold (percent)"
        ariaLabel="Automatic move threshold in percent"
        max={CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent.max}
        hint={`An account counts as limited once any usage window reaches this percent. ${CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent.min} to ${CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent.max}.`}
        value={threshold.draft}
        invalid={threshold.invalid}
        invalidText={`Enter a whole number from ${CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent.min} to ${CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent.max}, above the hysteresis.`}
        saveErrorText={threshold.saveErrorText}
        savedText={threshold.savedText}
        onChange={threshold.onChange}
      />

      <NumberSettingSection
        id="chain-hysteresis"
        label="Hysteresis (points)"
        ariaLabel="Hysteresis in percentage points"
        max={CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent.max}
        hint={`A usage move and a return pick only an account this many points below the threshold. ${CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent.min} to ${CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent.max}.`}
        value={hysteresis.draft}
        invalid={hysteresis.invalid}
        invalidText={`Enter a whole number from ${CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent.min} to ${CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent.max}, below the threshold.`}
        saveErrorText={hysteresis.saveErrorText}
        savedText={hysteresis.savedText}
        onChange={hysteresis.onChange}
      />

      <div className="flex flex-wrap items-center gap-2">
        <LoadingButton
          variant="secondary"
          disabled={threshold.invalid || hysteresis.invalid}
          loading={saving}
          onClick={onSave}
          data-testid="chain-save"
        >
          Save
        </LoadingButton>
        <LoadingButton
          variant="secondary"
          loading={switchNow.pending}
          onClick={switchNow.onSwitchNow}
          data-testid="chain-switch-now"
        >
          Switch now
        </LoadingButton>
        {switchNow.note && (
          <span
            role={switchNow.note.tone === "error" ? "alert" : "status"}
            className={
              switchNow.note.tone === "error"
                ? "min-w-0 text-xs text-destructive-text"
                : "min-w-0 text-xs text-muted-foreground"
            }
            data-testid="chain-switch-now-note"
          >
            {switchNow.note.text}
          </span>
        )}
      </div>
    </div>
  );
}
