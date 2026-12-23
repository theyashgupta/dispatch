import type { ComponentProps } from "react";
import type { WorkspaceAdd } from "@/components/WorkspaceAdd";
import { Field } from "@/components/ui/field";
import { FolderPicker } from "./FolderPicker";
import {
  NoRepositoryNotice,
  type NoRepositoryModel,
} from "./NoRepositoryNotice";
import { RepoRow } from "./RepoRow";
import { ModalFieldLabel } from "./ModalFieldLabel";
import {
  isRepoChecked,
  type WorkspaceRepo,
} from "@/modules/card-actions/domain/workspace-picker";

export interface PinnedRepo {
  path: string;
  base: string;
  label: string;
}

export interface WorkspacePickerModel {
  folders: string[];
  selectedFolder: string | null;
  noRepository: NoRepositoryModel | null;
  repos: WorkspaceRepo[] | null;
  missingRepos?: string[];
  newChat?: boolean;
  defaultChecked: boolean;
  pinned?: PinnedRepo | null;
  toggles: Record<string, boolean>;
  bases: Record<string, string>;
  browser: ComponentProps<typeof WorkspaceAdd>["browser"];
  onSelectFolder: (path: string) => void;
  onRemoveFolder: (path: string) => void;
  onAddFolder: (path: string) => Promise<string | null>;
  onToggleRepo: (path: string) => void;
  onBaseChange: (path: string, base: string) => void;
}

interface WorkspacePickerSectionProps {
  workspace: WorkspacePickerModel;
}

export function MissingReviewRepos({
  paths,
  newChat,
}: {
  paths: string[];
  newChat?: boolean;
}) {
  if (paths.length === 0) return null;
  return (
    <div role="status" className="flex flex-col gap-2 text-sm">
      {paths.map((path) => (
        <div
          key={path}
          className="flex flex-wrap justify-between gap-x-2 text-muted-foreground"
        >
          <span className="font-mono break-all">{path}</span>
          <span>No longer in the workspace</span>
        </div>
      ))}
      <p>
        The review will start{newChat ? " in a new chat," : ""} without{" "}
        {paths.length === 1 ? "this repository" : "these repositories"}.
      </p>
    </div>
  );
}

export function WorkspacePickerSection({
  workspace,
}: WorkspacePickerSectionProps) {
  const { selectedFolder, repos, toggles, bases, pinned } = workspace;
  return (
    <div className="flex flex-none flex-col gap-4">
      {workspace.noRepository !== null ? (
        <NoRepositoryNotice
          model={workspace.noRepository}
          onAdd={workspace.onAddFolder}
          browser={workspace.browser}
        />
      ) : (
        <FolderPicker
          folders={workspace.folders}
          selected={selectedFolder}
          onSelect={workspace.onSelectFolder}
          onRemove={workspace.onRemoveFolder}
          onAdd={workspace.onAddFolder}
          browser={workspace.browser}
        />
      )}
      {selectedFolder !== null && repos !== null && (
        <Field className="gap-1">
          <ModalFieldLabel>Repositories</ModalFieldLabel>
          {repos.length === 0 ? (
            <div className="text-sm leading-(--line-label) font-semibold text-muted-foreground">
              No git repositories found in this folder
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {repos.map((repo) => (
                <RepoRow
                  key={repo.path}
                  repo={repo}
                  checked={isRepoChecked(
                    toggles,
                    repo.path,
                    workspace.defaultChecked,
                  )}
                  base={
                    pinned?.path === repo.path
                      ? pinned.base
                      : (bases[repo.path] ?? repo.base)
                  }
                  pinnedLabel={
                    pinned?.path === repo.path ? pinned.label : undefined
                  }
                  onToggle={() => workspace.onToggleRepo(repo.path)}
                  onBaseChange={(base) =>
                    workspace.onBaseChange(repo.path, base)
                  }
                />
              ))}
            </div>
          )}
        </Field>
      )}
      {workspace.missingRepos && (
        <MissingReviewRepos
          paths={workspace.missingRepos}
          newChat={workspace.newChat}
        />
      )}
    </div>
  );
}
