import type { Harness } from './types.js';

/**
 * Claude Code.
 *
 * No controls of its own: the tab keys must change tab in every dial mode, and
 * no other key is free. The arrows, Enter and paging come from the layer.
 */
export const claude: Harness = {
  kind: 'claude',
  ring: '#FF7A00',
  controls: [],
};
