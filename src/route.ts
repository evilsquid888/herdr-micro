import type { AgentStatus } from './herdr/rpc.js';
import type { SlotView } from './state/store.js';

const GLYPH: Record<AgentStatus, string> = {
  idle: '·',
  working: '▶',
  blocked: '!',
  done: '✓',
  unknown: '?',
};

/**
 * The status row on stdout, mirroring what the pad's six keys show. Fixed
 * width per slot, so successive rows line up when read as a log.
 */
export function renderRow(view: SlotView[]): string {
  return view
    .map((s) => {
      if (!s.paneId) return '[ -                    ]';

      const glyph = GLYPH[s.status ?? 'idle'] ?? '?';
      return `[${glyph} ${(s.label ?? '').slice(0, 20).padEnd(20)}]`;
    })
    .join(' ');
}
