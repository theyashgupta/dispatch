import { useState } from "react";
import { toast } from "sonner";
import type { Board } from "../../../../shared/types.js";
import { PolicyForm } from "@/modules/boards/components/PolicyForm";
import { loopModelOptions } from "@/modules/boards/domain/loop-models";
import {
  groupPlaybookOptions,
  isPolicyDirty,
  listedModels,
  policyFormValues,
  policyPayload,
  policySaveFailedText,
  serverFieldErrors,
  validatePolicyForm,
  type PolicyFormErrors,
  type PolicyFormValues,
} from "@/modules/boards/domain/policy-form";
import { useSavePolicyMutation } from "@/modules/boards/queries/boards-queries";
import { usePlaybookPickerQuery } from "@/queries/playbook-picker-queries";

export function PolicyContainer({ board }: { board: Board }) {
  const save = useSavePolicyMutation(board.key);
  const playbookNames = usePlaybookPickerQuery().data?.valid.map((p) => p.name);
  const [edited, setEdited] = useState<PolicyFormValues | null>(null);
  const [serverErrors, setServerErrors] = useState<PolicyFormErrors>({});

  const saved = policyFormValues(board.policy);
  const values = listedModels(edited ?? saved);
  const errors = validatePolicyForm(values);

  async function submit(): Promise<void> {
    if (Object.keys(errors).length > 0) return;
    const result = await save.mutateAsync(policyPayload(values));
    if (result.ok) {
      setEdited(null);
      setServerErrors({});
      toast.success("Policy saved.");
      return;
    }
    const fieldErrors = serverFieldErrors(result.code);
    if (Object.keys(fieldErrors).length > 0) {
      setServerErrors(fieldErrors);
    } else {
      toast.error(policySaveFailedText(result.reason), {
        action: { label: "Retry", onClick: () => void submit() },
      });
    }
  }

  return (
    <PolicyForm
      values={values}
      errors={{ ...serverErrors, ...errors }}
      loopOptions={loopModelOptions()}
      playbookOptions={groupPlaybookOptions(
        playbookNames,
        values.groupPlaybook,
      )}
      dirty={isPolicyDirty(values, saved)}
      pending={save.isPending}
      readOnly={board.archived}
      onChange={(patch) => {
        setEdited({ ...values, ...patch });
        const next = { ...serverErrors };
        for (const key of Object.keys(patch)) {
          delete next[key as keyof PolicyFormErrors];
        }
        setServerErrors(next);
      }}
      onSubmit={() => void submit()}
    />
  );
}
