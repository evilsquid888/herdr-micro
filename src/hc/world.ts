import type { AgentInfo, AgentStatus, WorkspaceInfo } from '../herdr/rpc.js';
import { asArray, isRecord, str } from '../json.js';

/**
 * herdr-core's terminals, folded from its event stream into the agents the pad
 * shows. Pure: lines in, state out, so every rule here is testable without a
 * running core. The folding rules are the ones in herdr-core's schema/README.md
 * ("Events") and herdr-app's docs/labels.md ("herdr.seen").
 */

type Terminal = Record<string, unknown>;

/** What one line of `hc events --json` did. */
export type Applied = 'snapshot' | 'changed' | 'ignored';

/** core's app names on the left, this project's harness kinds on the right. */
const KINDS: Record<string, string> = { 'claude-code': 'claude' };

export class HcWorld {
  private terminals = new Map<string, Terminal>();
  private seq = 0;

  apply(line: unknown): Applied {
    if (!isRecord(line)) return 'ignored';

    // The subscription's reply is printed bare, before any notification.
    if (line.method === undefined) {
      return Array.isArray(line.terminals) ? this.replace(line) : 'ignored';
    }

    const params = isRecord(line.params) ? line.params : {};
    // Sent to a subscriber that fell behind, and when a machine (re)connects.
    if (line.method === 'missed') return this.replace(params);
    if (line.method !== 'event') return 'ignored';

    if (typeof params.seq === 'number') {
      if (params.seq <= this.seq) return 'ignored'; // already in the snapshot
      this.seq = params.seq;
    }
    return this.applyEvent(params) ? 'changed' : 'ignored';
  }

  private replace(snapshot: Record<string, unknown>): Applied {
    this.seq = typeof snapshot.seq === 'number' ? snapshot.seq : 0;
    this.terminals = new Map();
    for (const t of asArray(snapshot.terminals)) {
      if (isRecord(t) && typeof t.address === 'string') this.terminals.set(t.address, t);
    }
    return 'snapshot';
  }

  private applyEvent(params: Record<string, unknown>): boolean {
    const address = params.terminal;
    if (typeof address !== 'string') return false; // a document event
    const data = isRecord(params.data) ? params.data : {};

    switch (params.type) {
      case 'created':
      case 'restarted':
        this.terminals.set(address, data);
        return true;
      case 'labels':
        // A relabel that brings a terminal into view carries its whole record.
        if (isRecord(data.record)) {
          this.terminals.set(address, data.record);
          return true;
        }
        return this.merge(address, data, ['labels']);
      case 'removed':
        return this.terminals.delete(address);
      case 'finished':
        return this.merge(address, { state: 'finished' }, ['state']);
      case 'status':
        return this.merge(address, data, ['status', 'records', 'reported', 'status_ms']);
      case 'turn':
        return this.merge(address, data, ['turn']);
      default:
        // title, size, foreground, keep, lost: nothing the pad shows.
        return false;
    }
  }

  private merge(address: string, data: Record<string, unknown>, keys: string[]): boolean {
    const t = this.terminals.get(address);
    if (!t) return false;
    const next = { ...t };
    for (const key of keys) next[key] = data[key];
    this.terminals.set(address, next);
    return true;
  }

  /** Every agent worth a key, in core's order. */
  agents(focused: string | null = null): AgentInfo[] {
    const out: AgentInfo[] = [];

    for (const [address, t] of this.terminals) {
      const status = agentStatus(t);
      if (t.state !== 'live' || !status) continue;
      // A sub-agent is its parent's business until it needs a person.
      if (str(t.parent) && status !== 'blocked') continue;

      const labels = isRecord(t.labels) ? t.labels : {};
      out.push({
        agent: kindOf(t),
        agent_status: status,
        pane_id: address,
        tab_id: str(labels['herdr.tab']) ?? '',
        workspace_id: spaceId(address, t),
        state_change_seq: typeof t.status_ms === 'number' ? t.status_ms : 0,
        pinned: Boolean(str(labels['herdr.pinned'])),
        focused: address === focused,
      });
    }

    return out;
  }

  /** Names for the spaces those agents are in. */
  workspaces(): WorkspaceInfo[] {
    const out = new Map<string, WorkspaceInfo>();
    for (const [address, t] of this.terminals) {
      if (t.state !== 'live') continue;
      const id = spaceId(address, t);
      if (!out.has(id)) out.set(id, { workspace_id: id, label: spaceName(address, t) });
    }
    return [...out.values()];
  }
}

/**
 * The status the Herdr app shows, by the rule every Herdr client shares:
 * blocked or error needs a person; otherwise a turn that ended after the last
 * one a person looked at is `done`, and anything else is `idle`.
 *
 * core's own word cannot be used as is: a program goes on saying `done` long
 * after it was read, and one that says `idle` when it finishes would never
 * show as done at all.
 */
export function agentStatus(t: Terminal): AgentStatus | null {
  const word = wordOf(t);
  if (word === null) return null;
  if (word === 'blocked' || word === 'error') return 'blocked';
  if (word === 'working') return 'working';

  const labels = isRecord(t.labels) ? t.labels : {};
  const label = str(labels['herdr.seen']);
  const seen = label === undefined ? Number.NaN : Number(label);
  // Nobody has recorded looking at it, so the program's own word is all there is.
  if (!Number.isFinite(seen)) return word === 'done' ? 'done' : 'idle';
  return typeof t.turn === 'number' && t.turn > seen ? 'done' : 'idle';
}

/** null: no agent there, or it has exited back to a shell. */
function wordOf(t: Terminal): string | null {
  if (isRecord(t.status) && typeof t.status.state === 'string') return t.status.state;
  // A startup dialog can block before the main session has said anything.
  const records = isRecord(t.records) ? Object.values(t.records) : [];
  return records.some((r) => isRecord(r) && r.state === 'blocked') ? 'blocked' : null;
}

function kindOf(t: Terminal): string {
  const records = isRecord(t.records) ? Object.values(t.records) : [];
  for (const r of [t.status, ...records]) {
    const app = isRecord(r) ? str(r.app) : undefined;
    if (app) return KINDS[app] ?? app;
  }
  return 'agent';
}

function machineOf(address: string): string {
  const slash = address.indexOf('/');
  return slash < 0 ? '' : address.slice(0, slash + 1);
}

/** Space ids are local to their machine, so two machines may repeat one. */
function spaceId(address: string, t: Terminal): string {
  const labels = isRecord(t.labels) ? t.labels : {};
  return machineOf(address) + (str(labels['herdr.space']) ?? address);
}

/** `where` reads "space / tab"; the machine goes in front when it is not this one. */
function spaceName(address: string, t: Terminal): string {
  const labels = isRecord(t.labels) ? t.labels : {};
  const where = str(labels.where)?.split(' / ')[0];
  return machineOf(address) + (where || str(t.name) || address);
}
