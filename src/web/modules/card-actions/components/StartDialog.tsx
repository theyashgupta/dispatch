import type { ReactNode, RefObject } from "react";
import type { Card } from "../../../../shared/types.js";
import { Field } from "@/components/ui/field";
import { ModalFieldLabel } from "./ModalFieldLabel";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { CardActionDialog } from "./CardActionDialog";
import { InheritToggleSection } from "./InheritToggleSection";
import { ModalActions } from "./ModalActions";
import { ModalBody } from "./ModalBody";
import {
  PlaybookPickerSection,
  type PlaybookPickerModel,
} from "./PlaybookPickerSection";
import {
  StartAccountSection,
  type StartAccountSectionProps,
} from "./StartAccountSection";
import { StartFailureNotice } from "./StartFailureNotice";
import { StartPromptField } from "./StartPromptField";
import {
  WorkspacePickerSection,
  type WorkspacePickerModel,
} from "./WorkspacePickerSection";
import {
  parkedStartNotice,
  type StartFailure,
} from "@/modules/card-actions/domain/start-copy";

export interface TicketStartFields {
  card: Card;
  newSession: boolean;
  inherit: boolean;
  onInheritChange: (inherit: boolean) => void;
  playbook: PlaybookPickerModel;
  onEditPlaybooks: () => void;
  extraDirection: string;
  onExtraDirectionChange: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

interface ReviewFieldsProps {
  fields: ReactNode;
}

export function ReviewFields({ fields }: ReviewFieldsProps) {
  if (!fields) return null;
  return (
    <Field className="flex-none gap-1">
      <ModalFieldLabel id="review-settings-label" asChild>
        <span>Model and effort</span>
      </ModalFieldLabel>
      <div
        role="group"
        aria-labelledby="review-settings-label"
        className="flex flex-wrap gap-2"
      >
        {fields}
      </div>
    </Field>
  );
}

interface StartDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCancel: () => void;
  title: string;
  ariaLabel?: string;
  workspace: WorkspacePickerModel;
  account?: StartAccountSectionProps;
  ticket?: TicketStartFields;
  notice?: ReactNode;
  fields?: ReactNode;
  limitNotice?: string;
  startRef?: RefObject<HTMLButtonElement | null>;
  failure: StartFailure | null;
  pending: boolean;
  canStart: boolean;
  onStart: () => void;
}

export function StartDialog({
  open,
  onOpenChange,
  onCancel,
  title,
  ariaLabel = "Start session",
  workspace,
  account,
  ticket,
  notice,
  fields,
  limitNotice,
  startRef,
  failure,
  pending,
  canStart,
  onStart,
}: StartDialogProps) {
  const parkedNotice =
    ticket && parkedStartNotice(ticket.card, ticket.newSession);
  return (
    <CardActionDialog
      open={open}
      onOpenChange={onOpenChange}
      onCancel={onCancel}
      title={title}
      ariaLabel={ariaLabel}
      className="max-h-[80vh]"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (ticket?.textareaRef ?? startRef)?.current?.focus();
      }}
    >
      <ModalBody>
        {parkedNotice && (
          <p className="m-0 text-sm text-muted-foreground">{parkedNotice}</p>
        )}
        <WorkspacePickerSection workspace={workspace} />
        {limitNotice && (
          <p className="m-0 text-sm text-muted-foreground">{limitNotice}</p>
        )}
        {account && <StartAccountSection {...account} />}
        <ReviewFields fields={fields} />
        {notice}
        {ticket?.newSession && (
          <InheritToggleSection
            card={ticket.card}
            inherit={ticket.inherit}
            onChange={ticket.onInheritChange}
          />
        )}
        {ticket && (
          <>
            <PlaybookPickerSection
              playbook={ticket.playbook}
              onEditPlaybooks={ticket.onEditPlaybooks}
            />
            <StartPromptField
              textareaRef={ticket.textareaRef}
              value={ticket.extraDirection}
              onChange={ticket.onExtraDirectionChange}
              placeholder="Optional direction for Claude. Press Start to launch"
            />
          </>
        )}
        {failure !== null && <StartFailureNotice failure={failure} />}
      </ModalBody>
      <ModalActions>
        <Button
          ref={startRef}
          variant="primary"
          size="md"
          className="px-4"
          disabled={!canStart}
          aria-busy={pending ? true : undefined}
          onClick={onStart}
        >
          {pending && <Spinner aria-hidden="true" />}
          Start
        </Button>
      </ModalActions>
    </CardActionDialog>
  );
}
