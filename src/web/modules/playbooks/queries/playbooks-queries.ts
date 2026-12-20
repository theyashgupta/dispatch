import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  createPlaybook,
  deletePlaybook,
  generatePlaybookDraft,
  getPlaybooks,
  updatePlaybook,
  type PlaybookWriteInput,
} from "./playbooks-api.js";

export const playbooksKeys = {
  all: ["playbooks"] as const,
  list: ["playbooks", "list"] as const,
};

/**
 * Read the playbooks fresh on every page open, and drop it once the page closes.
 *
 * @remarks A cached list would show rows that a write made elsewhere already removed.
 */
export function playbooksQueryOptions() {
  return queryOptions({
    queryKey: playbooksKeys.list,
    queryFn: getPlaybooks,
    gcTime: 0,
  });
}

export function usePlaybooksQuery() {
  return useQuery(playbooksQueryOptions());
}

export function createPlaybookMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: createPlaybook,
    onSuccess: (result: Awaited<ReturnType<typeof createPlaybook>>) => {
      if (result.ok) {
        return queryClient.invalidateQueries({ queryKey: playbooksKeys.list });
      }
    },
  };
}

export function useCreatePlaybookMutation() {
  const queryClient = useQueryClient();
  return useMutation(createPlaybookMutationOptions(queryClient));
}

export function updatePlaybookMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: { slug: string; input: PlaybookWriteInput }) =>
      updatePlaybook(vars.slug, vars.input),
    onSuccess: (result: Awaited<ReturnType<typeof updatePlaybook>>) => {
      if (result.ok) {
        return queryClient.invalidateQueries({ queryKey: playbooksKeys.list });
      }
    },
  };
}

export function useUpdatePlaybookMutation() {
  const queryClient = useQueryClient();
  return useMutation(updatePlaybookMutationOptions(queryClient));
}

export function deletePlaybookMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: deletePlaybook,
    onSuccess: (result: Awaited<ReturnType<typeof deletePlaybook>>) => {
      if (result.ok) {
        return queryClient.invalidateQueries({ queryKey: playbooksKeys.list });
      }
    },
  };
}

export function useDeletePlaybookMutation() {
  const queryClient = useQueryClient();
  return useMutation(deletePlaybookMutationOptions(queryClient));
}

export const generatePlaybookDraftMutationOptions = {
  mutationFn: generatePlaybookDraft,
};

export function useGeneratePlaybookDraftMutation() {
  return useMutation(generatePlaybookDraftMutationOptions);
}
