import { useMutation } from "@tanstack/react-query";
import { pollSource } from "./source-poll-api.js";

export const pollSourceMutationOptions = {
  mutationFn: pollSource,
};

export function usePollSourceMutation() {
  return useMutation(pollSourceMutationOptions);
}
