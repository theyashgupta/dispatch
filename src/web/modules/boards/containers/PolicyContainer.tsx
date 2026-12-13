import { useState } from "react";
import { toast } from "sonner";
import type { Board } from "../../../../shared/types.js";
import { MoveToChatDialog } from "@/modules/boards/components/MoveToChatDialog";
import { PolicyForm } from "@/modules/boards/components/PolicyForm";
import {
  defaultAccountFromPick,
  defaultAccountView,
  knownDefaultAccount,
} from "@/modules/boards/domain/default-account";
import { loopModelOptions } from "@/modules/boards/domain/loop-models";
import {
  chatMovedText,
  groupPlaybookOptions,
  isPolicyDirty,
  listedModels,
  policyFormValues,
  policyPayload,
  policySaveFailedText,
  runtimeTurnedStream,
  serverFieldErrors,
  validatePolicyForm,
  type PolicyFormErrors,
  type PolicyFormValues,
} from "@/modules/boards/domain/policy-form";
import type { ChatMoveSession } from "@/modules/boards/queries/boards-api";
import {
  useChatMovesMutation,
  useFetchChatMoves,
  useSavePolicyMutation,
} from "@/modules/boards/queries/boards-queries";
import { useAccountsQuery } from "@/queries/accounts-queries";
import { usePlaybookPickerQuery } from "@/queries/playbook-picker-queries";

export function PolicyContainer({ board }: { board: Board }) {
  const save = useSavePolicyMutation(board.key);
  const playbookNames = usePlaybookPickerQuery().data?.valid.map((p) => p.name);
  const accounts = useAccountsQuery().data?.accounts;
  const [edited, setEdited] = useState<PolicyFormValues | null>(null);
  const [serverErrors, setServerErrors] = useState<PolicyFormErrors>({});
  const fetchChatMoves = useFetchChatMoves();
  const chatMoves = useChatMovesMutation(board.key);
  const [movable, setMovable] = useState<ChatMoveSession[] | null>(null);

  const saved = policyFormValues(board.policy);
  const values = knownDefaultAccount(listedModels(edited ?? saved), accounts);
  const errors = validatePolicyForm(values);

  async function submit(): Promise<void> {
    if (Object.keys(errors).length > 0) return;
    const turnedStream = runtimeTurnedStream(saved, values);
    const result = await save.mutateAsync(policyPayload(values, saved));
    if (result.ok) {
      setEdited(null);
      setServerErrors({});
      toast.success("Policy saved.");
      if (turnedStream) await offerChatMoves();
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

  async function offerChatMoves(): Promise<void> {
    try {
      const sessions = await fetchChatMoves(board.key);
      if (sessions.length > 0) setMovable(sessions);
    } catch {
      return;
    }
  }

  async function moveToChat(cardIds: string[]): Promise<void> {
    const result = await chatMoves.mutateAsync(cardIds);
    setMovable(null);
    if (!result.ok) {
      toast.error("Switch to chat view failed. Try again from each card.");
      return;
    }
    toast.success(chatMovedText(result.moved.length, result.refused.length));
  }

  function change(patch: Partial<PolicyFormValues>): void {
    setEdited({ ...values, ...patch });
    const next = { ...serverErrors };
    for (const key of Object.keys(patch)) {
      delete next[key as keyof PolicyFormErrors];
    }
    setServerErrors(next);
  }

  return (
    <>
      <PolicyForm
        values={values}
        errors={{ ...serverErrors, ...errors }}
        loopOptions={loopModelOptions()}
        playbookOptions={groupPlaybookOptions(
          playbookNames,
          values.groupPlaybook,
        )}
        account={defaultAccountView({
          accounts,
          stored: saved.defaultAccountId,
          value: values.defaultAccountId,
          now: new Date(),
        })}
        dirty={isPolicyDirty(values, saved)}
        pending={save.isPending}
        readOnly={board.archived}
        onChange={change}
        onAccountPick={(id) =>
          change({ defaultAccountId: defaultAccountFromPick(id) })
        }
        onSubmit={() => void submit()}
      />
      {movable !== null && (
        <MoveToChatDialog
          sessions={movable}
          pending={chatMoves.isPending}
          onClose={() => setMovable(null)}
          onMove={() => void moveToChat(movable.map((s) => s.cardId))}
        />
      )}
    </>
  );
}
