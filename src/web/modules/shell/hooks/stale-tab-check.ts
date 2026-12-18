import { staleTabAction } from "@/modules/shell/domain/stale-tab";

const key = "dispatch-reloaded-for";

function firstDraft(document: Document) {
  return Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "textarea,input",
    ),
  ).find(
    (field) =>
      field.hasAttribute("data-composer") &&
      (field.hasAttribute("data-has-attachments") ||
        field.hasAttribute("data-send-pending") ||
        field.value.length > 0),
  );
}

/** Check the live fields again on every click because drafts change between polls. */
export function checkTab(page: Window, version: string, manual: boolean) {
  const draft = firstDraft(page.document);
  const dialog = page.document.querySelector(
    '[role="dialog"],[role="alertdialog"]',
  );
  let reloaded: boolean;
  try {
    reloaded = page.sessionStorage.getItem(key) === version;
  } catch {
    reloaded = true;
  }
  const action = staleTabAction({
    stale: true,
    draft: !!draft,
    dialog: !!dialog,
    reloaded: !manual && reloaded,
  });
  if (action === "bar") {
    if (manual && !dialog) draft?.focus();
    return { draft: !!draft, dialog: !!dialog };
  }
  try {
    page.sessionStorage.setItem(key, version);
  } catch {
    if (!manual) return { draft: false, dialog: false };
  }
  page.location.reload();
  return null;
}
