import type { Direction } from '../config.js';

/**
 * The vocabulary the pad side speaks, independent of how Herdr is reached.
 * The names are the ones upstream herdr-micro uses for the original Herdr; on
 * herdr-core a "pane" is a terminal, and its id is an address such as `t7` or
 * `box/t7`.
 */

/**
 * `done` is finished and not yet looked at. `unknown` is never reported by
 * herdr-core; the store keeps it for a status it cannot place.
 */
export type AgentStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';

export type AgentInfo = {
  agent: string;
  agent_status: AgentStatus;
  pane_id: string;
  tab_id: string;
  workspace_id: string;
  /** Orders agents by how recently they changed; herdr-core's `status_ms`. */
  state_change_seq?: number;
  /** Pinned in the app, so it keeps a key whatever its status. */
  pinned?: boolean;
  focused?: boolean;
};

export type WorkspaceInfo = { workspace_id: string; label: string };

/** Key names `hc keys` accepts. */
export const Key = {
  escape: 'esc',
  enter: 'enter',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  pageUp: 'pageup',
  pageDown: 'pagedown',
} as const satisfies Record<string, string> & Record<Direction, string>;
