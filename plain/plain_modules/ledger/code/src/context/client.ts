// Front end client identity registration and fallback to core identity.
// func-id: identify-client

import { coreIdentity } from "../system/index.ts";

/**
 * Who runs turri: the front end's own name and version - turri's CLI, a desktop app, an editor's extension - as it says
 * it when it opens a session. The banner shows it, and the ledger and a run's report record it. Without one, it is the
 * core itself.
 */
export interface ClientInfo {
  /** The front end's name: `turri`, `turri desktop`. */
  name: string;
  version: string;
  /** The commit it runs from, when it runs from a clone - and whether the clone has changes on it. */
  commit?: string;
  changed?: boolean;
  /**
   * How it runs turri this time, in its own word - the ledger's `run.started` records it as the run's `mode`: `chat`
   * for a conversation in a terminal, `regenerate` for a command run unattended, `host` for a desktop app. Without one,
   * `frontend` - or `unattended`, with no front end.
   */
  mode?: string;
}

/** What is recorded of who ran turri. */
export interface Identity {
  name: string;
  version: string | null;
  git_commit: string | null;
  git_dirty: boolean | null;
}

const DEFAULT_CLIENT_NAME = "@turri-dev/core";

let registeredClient: ClientInfo | undefined;

/** The session's front end, said as it opens - undefined as it closes. */
export function setClient(info: ClientInfo | undefined): void {
  registeredClient = info;
}

/** Who runs turri now: the session's front end, else the core. */
export function clientIdentity(): Identity {
  if (registeredClient !== undefined) {
    return {
      name: registeredClient.name,
      version: registeredClient.version,
      git_commit: registeredClient.commit ?? null,
      git_dirty: registeredClient.changed ?? null,
    };
  }
  const core = coreIdentity();
  return {
    name: DEFAULT_CLIENT_NAME,
    version: core.version,
    git_commit: core.git_commit,
    git_dirty: core.git_dirty,
  };
}
