import { useState } from "react";
import {
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { BoardKey } from "../../shared/types.js";
import {
  addWorkspaceFolder,
  browseDirectory,
  discoverWorkspaceFolder,
  getWorkspaceFolders,
  removeWorkspaceFolder,
} from "./workspace-folders-api.js";

export const workspaceFoldersKeys = {
  all: ["workspaces"] as const,
  folders: (board: BoardKey) => ["workspaces", "folders", board] as const,
  discover: (board: BoardKey, path: string) =>
    ["workspaces", "discover", board, path] as const,
  browse: (path?: string) => ["workspaces", "browse", path ?? null] as const,
};

export function workspaceFoldersQueryOptions(board: BoardKey) {
  return queryOptions({
    queryKey: workspaceFoldersKeys.folders(board),
    queryFn: () => getWorkspaceFolders(board),
  });
}

export function discoverWorkspaceFolderQueryOptions(
  board: BoardKey,
  path: string,
) {
  return queryOptions({
    queryKey: workspaceFoldersKeys.discover(board, path),
    queryFn: () => discoverWorkspaceFolder(board, path),
  });
}

/** The selected folder already has an observer that handles newly added folders. */
export function useDiscoverOtherFolders(
  board: BoardKey,
  folders: readonly string[],
  selected: string | null,
) {
  return useQueries({
    queries: folders
      .filter((path) => path !== selected)
      .map((path) => ({
        ...discoverWorkspaceFolderQueryOptions(board, path),
        staleTime: 0,
      })),
  });
}

export function browseDirectoryQueryOptions(path?: string) {
  return queryOptions({
    queryKey: workspaceFoldersKeys.browse(path),
    queryFn: () => browseDirectory(path),
  });
}

/**
 * Read the registered workspace folders.
 *
 * @remarks Settings shows the registry as the server holds it each time it opens, so a cached read from
 * an earlier visit never stands in for it.
 */
export function useWorkspaceFoldersQuery(board: BoardKey) {
  return useQuery({
    ...workspaceFoldersQueryOptions(board),
    refetchOnMount: "always",
  });
}

/**
 * Read the repos of a registered folder.
 *
 * @remarks Every pick is read fresh, because a repo can vanish from disk between two picks. The key is
 * shared with the workspaces module's discovery, so both read one cache entry. `seeded` skips the read
 * for a folder whose repos a just-finished add put in the cache.
 */
export function useDiscoverFolderQuery(
  board: BoardKey,
  path: string | null,
  seeded = false,
) {
  return useQuery({
    ...discoverWorkspaceFolderQueryOptions(board, path ?? ""),
    enabled: path !== null && !seeded,
    staleTime: 0,
  });
}

/**
 * List the child folders of a path for the folder browser.
 *
 * @remarks Every listing is read fresh, because a folder can change between two visits and the browser
 * must never show a stale tree. `path` left out lists the home folder.
 */
export function useBrowseDirectoryQuery(
  path: string | undefined,
  enabled: boolean,
) {
  return useQuery({
    ...browseDirectoryQueryOptions(path),
    enabled,
    staleTime: 0,
  });
}

/**
 * Pick the browse target after the folder browser opens or closes.
 *
 * @remarks Closing keeps the target so the closing dialog does not record the home folder as the last folder browsed.
 */
export function browseTargetOnOpenChange(
  next: boolean,
  current: string | undefined,
): string | undefined {
  return next ? undefined : current;
}

export function useFolderBrowser() {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | undefined>();
  const browse = useBrowseDirectoryQuery(target, open);
  return {
    open,
    onOpenChange: (next: boolean) => {
      setTarget((t) => browseTargetOnOpenChange(next, t));
      setOpen(next);
    },
    listing: browse.data,
    loading: browse.isFetching,
    error: browse.isError,
    onNavigate: setTarget,
  };
}

export function addWorkspaceFolderMutationOptions(
  queryClient: QueryClient,
  board: BoardKey,
) {
  return {
    mutationFn: (path: string) => addWorkspaceFolder(board, path),
    onSuccess: (
      result: Awaited<ReturnType<typeof addWorkspaceFolder>>,
      path: string,
    ) => {
      if (!result.ok) return;
      queryClient.setQueryData(workspaceFoldersKeys.discover(board, path), {
        repos: result.repos,
      });
      queryClient.setQueryData(
        workspaceFoldersKeys.folders(board),
        (old: Awaited<ReturnType<typeof getWorkspaceFolders>> | undefined) =>
          old && !old.folders.includes(path)
            ? { ...old, folders: [...old.folders, path] }
            : old,
      );
    },
  };
}

export function useAddWorkspaceFolderMutation(board: BoardKey) {
  const queryClient = useQueryClient();
  return useMutation(addWorkspaceFolderMutationOptions(queryClient, board));
}

/**
 * Build the mutation options that drop a workspace folder.
 *
 * @remarks The folder leaves the cached registry before the request answers and stays out if the request fails.
 */
export function removeWorkspaceFolderMutationOptions(
  queryClient: QueryClient,
  board: BoardKey,
) {
  return {
    mutationFn: (path: string) => removeWorkspaceFolder(board, path),
    onMutate: (path: string) => {
      queryClient.setQueryData(
        workspaceFoldersKeys.folders(board),
        (old: Awaited<ReturnType<typeof getWorkspaceFolders>> | undefined) =>
          old && { ...old, folders: old.folders.filter((f) => f !== path) },
      );
    },
  };
}

export function useRemoveWorkspaceFolderMutation(board: BoardKey) {
  const queryClient = useQueryClient();
  return useMutation(removeWorkspaceFolderMutationOptions(queryClient, board));
}
