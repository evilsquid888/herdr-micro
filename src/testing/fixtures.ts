import { EventEmitter } from 'node:events';

import type { HerdrClientEventSource, HerdrClientEvents } from '../herdr/client.js';
import type { AgentInfo, AgentStatus, WorkspaceInfo } from '../herdr/rpc.js';
import type { Logger } from '../log.js';
import type { Store } from '../state/store.js';

export const silentLogger: Logger = {
  info() {},
  warn() {},
  error() {},
};

/**
 * Typed builders. Because these are annotated with the real rpc.ts types, tsc
 * checks every fixture shape at build time -- which is where most of the value
 * of authoring the tests in TypeScript comes from.
 */

export function workspace(id: string, label = id): WorkspaceInfo {
  return { workspace_id: id, label };
}

export function agent(
  paneId: string,
  workspaceId: string,
  status: AgentStatus,
  kind = 'claude',
  opts: { stateChangeSeq?: number; focused?: boolean; pinned?: boolean } = {},
): AgentInfo {
  return {
    agent: kind,
    agent_status: status,
    pane_id: paneId,
    tab_id: `${workspaceId}:t1`,
    workspace_id: workspaceId,
    ...(opts.stateChangeSeq === undefined ? {} : { state_change_seq: opts.stateChangeSeq }),
    ...(opts.pinned === undefined ? {} : { pinned: opts.pinned }),
    // Absent unless asked for, matching the optional field on AgentInfo.
    ...(opts.focused === undefined ? {} : { focused: opts.focused }),
  };
}

/** One agent's status changing, as it reaches the store: inside a whole list. */
export function setStatus(store: Store, paneId: string, status: AgentStatus): void {
  store.applyAgents(
    [...store['agents'].values()].map((a) =>
      agent(a.paneId, a.workspaceId, a.paneId === paneId ? status : a.status, a.kind, {
        pinned: a.pinned,
        stateChangeSeq: a.changed,
      }),
    ),
  );
}

/**
 * A stand-in for the event half of a HerdrClient.
 *
 * `emit` is typed against HerdrClientEvents, so a test that emits the wrong
 * payload for an event fails to compile rather than at an assertion three
 * lines later. That is the whole reason this exists: the previous stub was an
 * EventEmitter cast through `unknown`, which typed every emit as `any[]`.
 */
export function clientBus(): {
  client: HerdrClientEventSource;
  emit<K extends keyof HerdrClientEvents>(e: K, ...a: Parameters<HerdrClientEvents[K]>): void;
} {
  const bus = new EventEmitter();

  return {
    client: {
      on(event, listener) {
        bus.on(event, listener);
      },
    },
    emit(event, ...args) {
      bus.emit(event, ...args);
    },
  };
}
