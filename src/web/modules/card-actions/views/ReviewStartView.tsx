import type { ComponentProps } from "react";
import { ReviewStartContainer } from "@/modules/card-actions/containers/ReviewStartContainer";

export function ReviewStartView(
  props: ComponentProps<typeof ReviewStartContainer>,
) {
  return <ReviewStartContainer {...props} />;
}
