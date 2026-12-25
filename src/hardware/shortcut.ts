import { spawn } from 'node:child_process';
import type { Writable } from 'node:stream';

import { type Logger, reason } from '../log.js';

const MODIFIERS: Record<string, number> = { ctrl: 0x11, alt: 0x12, shift: 0x10, win: 0x5b };

/**
 * `ctrl+alt+l` as Windows key codes, or null if it is not a shortcut. Needs a
 * modifier, and takes only a letter, a digit or F1-F24 with it.
 */
export function parseShortcut(text: string): number[] | null {
  const parts = text.toLowerCase().split('+');
  const key = parts.pop() ?? '';
  const held = parts.map((part) => MODIFIERS[part]);
  if (held.length === 0 || new Set(held).size !== held.length) return null;

  const codes = held.filter((code) => code !== undefined);
  if (codes.length !== held.length) return null;

  const f = /^f([1-9]|1\d|2[0-4])$/.exec(key);
  if (f) return [...codes, 0x6f + Number(f[1])];
  return /^[a-z0-9]$/.test(key) ? [...codes, key.toUpperCase().charCodeAt(0)] : null;
}

/** Reads key codes, one shortcut a line. It is given numbers and nothing else. */
const HELPER = `
Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $codes = @($line.Split(' ') | ForEach-Object { [byte]$_ })
  foreach ($c in $codes) { [W.K]::keybd_event($c, 0, 0, [UIntPtr]::Zero) }
  Start-Sleep -Milliseconds 30
  [array]::Reverse($codes)
  foreach ($c in $codes) { [W.K]::keybd_event($c, 0, 2, [UIntPtr]::Zero) }
}`;

type Helper = {
  stdin: Pick<Writable, 'write' | 'on'> | null;
  on(event: 'error' | 'exit', listener: (error?: unknown) => void): unknown;
  kill(): unknown;
};

const startHelper = (): Helper =>
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', HELPER], {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'ignore'],
  });

/**
 * Presses one keyboard shortcut, for a pad that reports its dictation key
 * instead of typing it. The helper stays running because starting it takes
 * longer than anyone wants to wait for a microphone.
 */
export class Shortcut {
  private helper: Helper | null = null;
  private readonly codes: number[] | null;

  constructor(
    text: string,
    private readonly log: Logger,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly start: () => Helper = startHelper,
  ) {
    this.codes = parseShortcut(text);
  }

  /** Get the helper ready ahead of the first press. */
  prepare(): void {
    if (this.helper || !this.codes || this.platform !== 'win32') return;
    const helper = this.start();
    const lost = (why: string) => {
      if (this.helper !== helper) return;
      this.helper = null;
      this.log.warn('shortcut helper stopped', { reason: why });
    };
    helper.on('error', (error) => lost(reason(error)));
    helper.on('exit', () => lost('exited'));
    helper.stdin?.on('error', (error) => lost(reason(error)));
    this.helper = helper;
  }

  press(): void {
    if (!this.codes) return;
    if (this.platform !== 'win32') {
      this.log.warn('pressing a shortcut only works on Windows so far');
      return;
    }
    this.prepare();
    this.helper?.stdin?.write(`${this.codes.join(' ')}\n`);
  }

  stop(): void {
    const helper = this.helper;
    this.helper = null;
    helper?.kill();
  }
}
