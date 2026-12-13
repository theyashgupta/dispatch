import { AccountPicker } from "@/components/AccountPicker";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { DefaultAccountView } from "@/modules/boards/domain/default-account";
import type { SelectOption } from "@/modules/boards/domain/loop-models";
import {
  crossSessionInboundFromSelect,
  crossSessionInboundOptions,
  crossSessionInboundSelectValue,
  groupPlaybookFromSelect,
  groupPlaybookSelectValue,
  SESSION_RUNTIME_OPTIONS,
  USAGE_LIMIT_OPTIONS,
  type PolicyFormErrors,
  type PolicyFormValues,
} from "@/modules/boards/domain/policy-form";
import { BoardSettingsSection } from "./BoardSettingsSection";
import { SelectField } from "./SelectField";
import { TextField } from "./TextField";

interface PolicyFormProps {
  values: PolicyFormValues;
  errors: PolicyFormErrors;
  loopOptions: readonly SelectOption[];
  playbookOptions: readonly SelectOption[];
  account: DefaultAccountView | null;
  dirty: boolean;
  pending: boolean;
  readOnly: boolean;
  onChange: (patch: Partial<PolicyFormValues>) => void;
  onAccountPick: (id: string) => void;
  onSubmit: () => void;
}

export function PolicyForm({
  values,
  errors,
  loopOptions,
  playbookOptions,
  account,
  dirty,
  pending,
  readOnly,
  onChange,
  onAccountPick,
  onSubmit,
}: PolicyFormProps) {
  return (
    <BoardSettingsSection
      id="board-settings-policy"
      title="Loop policy"
      description="How the loops of this board run. Only you can change it."
    >
      <form
        noValidate
        aria-label="Loop policy"
        className="flex flex-col gap-(--space-md)"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <TextField
          id="policy-concurrency-cap"
          label="Loops at once"
          value={values.concurrencyCap}
          error={errors.concurrencyCap}
          onChange={(concurrencyCap) => onChange({ concurrencyCap })}
        />
        <TextField
          id="policy-memory-floor"
          label="Free memory floor (MB)"
          value={values.memoryFloorMb}
          description="0 turns the floor off"
          error={errors.memoryFloorMb}
          onChange={(memoryFloorMb) => onChange({ memoryFloorMb })}
        />
        <TextField
          id="policy-swap-ceiling"
          label="Swap ceiling (MB)"
          value={values.swapCeilingMb}
          error={errors.swapCeilingMb}
          onChange={(swapCeilingMb) => onChange({ swapCeilingMb })}
        />
        <SelectField
          id="policy-loop-model"
          label="Loop model"
          value={values.loopModel}
          options={loopOptions}
          onChange={(loopModel) => onChange({ loopModel })}
        />
        {account !== null && (
          <Field>
            <Label htmlFor="policy-default-account">Default account</Label>
            <AccountPicker
              id="policy-default-account"
              label="Default account"
              options={account.options}
              selectedId={account.selectedId}
              name={account.name}
              sourceText={null}
              hintId={
                account.hint === null ? null : "policy-default-account-hint"
              }
              onPick={onAccountPick}
            />
            {account.hint !== null && (
              <FieldDescription id="policy-default-account-hint">
                {account.hint}
              </FieldDescription>
            )}
          </Field>
        )}
        <SelectField
          id="policy-group-playbook"
          label="Group playbook"
          value={groupPlaybookSelectValue(values.groupPlaybook)}
          options={playbookOptions}
          description="The playbook of a blocked card that starts on its own without one."
          onChange={(value) =>
            onChange({ groupPlaybook: groupPlaybookFromSelect(value) })
          }
        />
        <SelectField
          id="policy-cross-session-inbound"
          label="Messages from other sessions"
          value={crossSessionInboundSelectValue(values.crossSessionInbound)}
          options={crossSessionInboundOptions}
          onChange={(value) =>
            onChange({
              crossSessionInbound: crossSessionInboundFromSelect(value),
            })
          }
        />
        <TextField
          id="policy-handoff-percent"
          label="Handoff at context percent"
          value={values.handoffPercent}
          error={errors.handoffPercent}
          onChange={(handoffPercent) => onChange({ handoffPercent })}
        />
        <TextField
          id="policy-handoff-hard-percent"
          label="Hard handoff at context percent"
          value={values.handoffHardPercent}
          error={errors.handoffHardPercent}
          onChange={(handoffHardPercent) => onChange({ handoffHardPercent })}
        />
        <Field>
          <Label id="policy-usage-limit-label">At a usage limit</Label>
          <ToggleGroup
            type="single"
            variant="segmented"
            aria-labelledby="policy-usage-limit-label"
            value={values.usageLimit}
            onValueChange={(value) => {
              if (value !== "") {
                onChange({
                  usageLimit: value as PolicyFormValues["usageLimit"],
                });
              }
            }}
          >
            {USAGE_LIMIT_OPTIONS.map((option) => (
              <ToggleGroupItem key={option.value} value={option.value}>
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>
        <TextField
          id="policy-budget"
          label="Budget per group (USD)"
          value={values.budgetPerGroup}
          placeholder="No limit"
          error={errors.budgetPerGroup}
          onChange={(budgetPerGroup) => onChange({ budgetPerGroup })}
        />
        <TextField
          id="policy-budget-warn-percent"
          label="Budget warning (%)"
          value={values.budgetWarnPercent}
          description="Warn when a group reaches this percent of its budget."
          error={errors.budgetWarnPercent}
          onChange={(budgetWarnPercent) => onChange({ budgetWarnPercent })}
        />
        <Field>
          <Label htmlFor="policy-supervisor">Supervisor</Label>
          <div className="flex items-center gap-(--space-sm)">
            <Switch
              id="policy-supervisor"
              checked={values.supervisor === "on"}
              onCheckedChange={(checked) =>
                onChange({ supervisor: checked ? "on" : "off" })
              }
            />
            <span className="text-sm text-foreground">
              {values.supervisor === "on" ? "On" : "Off"}
            </span>
          </div>
          <FieldDescription>
            The supervisor watches the loops of this board.
          </FieldDescription>
        </Field>
        <Field>
          <Label id="policy-session-runtime-label">Sessions run in</Label>
          <ToggleGroup
            type="single"
            variant="segmented"
            aria-labelledby="policy-session-runtime-label"
            value={values.sessionRuntime}
            onValueChange={(value) => {
              if (value !== "") {
                onChange({
                  sessionRuntime: value as PolicyFormValues["sessionRuntime"],
                });
              }
            }}
          >
            {SESSION_RUNTIME_OPTIONS.map((option) => (
              <ToggleGroupItem key={option.value} value={option.value}>
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <FieldDescription>
            New sessions start this way. The default stays Terminal while chat
            is a preview. Chat sessions use the Claude arguments from Settings,
            so approval cards appear only when those arguments do not skip
            permissions.
          </FieldDescription>
        </Field>
        {readOnly ? null : (
          <div>
            <Button
              variant="primary"
              type="submit"
              size="md"
              disabled={!dirty || pending}
            >
              Save policy
            </Button>
          </div>
        )}
      </form>
    </BoardSettingsSection>
  );
}
