import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import type { ColorConfig, ControlAction, DialMode } from '../config.js';
import { type Logger, reason } from '../log.js';

export const PAD_FILE = join(homedir(), '.local', 'state', 'herdr-micro', 'pad.json');
/** The cheat sheet takes a file much older than this to mean the bridge stopped. */
const REFRESH_MS = 10_000;

export type PadState = {
  /** Terminal address on each agent key. */
  keys: Array<string | null>;
  mode: DialMode;
  /** The glow's colour, `#rrggbb`. */
  glow: string;
  buttons: Record<string, ControlAction>;
  cheatSheetKey: string;
  colors: ColorConfig;
};

/**
 * What is on the pad, for the cheat sheet mod to read. Only the bridge knows
 * which agent has which key. Best effort: the pad works without it.
 */
export class PadFile {
  private writing: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private failed = false;

  constructor(
    private readonly log: Logger,
    private state: PadState,
    private readonly path: string = PAD_FILE,
  ) {}

  start(): void {
    this.timer ??= setInterval(() => void this.write(), REFRESH_MS);
    this.timer.unref?.();
    void this.write();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  update(change: Partial<PadState>): Promise<void> {
    this.state = { ...this.state, ...change };
    return this.write();
  }

  /** One at a time, so an older state never lands on top of a newer one. */
  private write(): Promise<void> {
    this.writing = this.writing.then(async () => {
      try {
        await mkdir(dirname(this.path), { recursive: true });
        await writeFile(this.path, JSON.stringify({ at: Date.now(), ...this.state }), 'utf8');
        this.failed = false;
      } catch (error) {
        if (!this.failed) this.log.warn('pad state not written', { reason: reason(error) });
        this.failed = true;
      }
    });
    return this.writing;
  }
}
