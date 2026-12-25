import type { HerdrClientEventSource } from './herdr/client.js';
import type { Store } from './state/store.js';

export type WiringHooks = {
  /** Called for each update that reaches the store, for counters. */
  onUpdate?: () => void;
  /** Called before the store is blanked, so a caller can log the cause. */
  onDisconnected?: (reason: string) => void;
};

/** The one place herdr client events become Store mutations. */
export function wireClientToStore(
  client: HerdrClientEventSource,
  store: Store,
  hooks: WiringHooks = {},
): void {
  client.on('seed', (agents, workspaces) => {
    hooks.onUpdate?.();
    store.applySeed(agents, workspaces);
  });
  client.on('workspaces', (list) => store.applyWorkspaces(list));
  client.on('agents', (list) => {
    hooks.onUpdate?.();
    store.applyAgents(list);
  });
  client.on('disconnected', (reason) => {
    hooks.onDisconnected?.(reason);
    store.setDisconnected();
  });
}
