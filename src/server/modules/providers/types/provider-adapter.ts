import type { CommandItem } from "../../../../shared/chat-commands.js";
import type { SessionModelOption } from "../../../../shared/session-model.js";
import type { ProviderAccount } from "./provider-account.js";

type Runtime = "stream" | "tmux";

export interface ProviderAdapter {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly runtimes: readonly Runtime[];
  readonly attach: "exclusive" | "shared";
  commands(
    cwd: string,
    home?: string,
    runtime?: Runtime,
  ): Promise<CommandItem[]>;

  /** Resolve the executable so launch can use the installed CLI. */
  detect(): Promise<string>;
  /** Identify the login that owns a configuration directory. */
  account(configDir?: string): Promise<ProviderAccount>;
  /** Supply the choices shown by the model picker. */
  models(): SessionModelOption[];
}
