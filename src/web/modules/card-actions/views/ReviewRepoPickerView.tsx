import type { ComponentProps } from "react";
import { ReviewRepoPickerContainer } from "@/modules/card-actions/containers/ReviewRepoPickerContainer";

export function ReviewRepoPickerView(
  props: ComponentProps<typeof ReviewRepoPickerContainer>,
) {
  return <ReviewRepoPickerContainer {...props} />;
}
