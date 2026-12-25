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

/**
 * Reads the key codes to hold down, or an empty line to let go. It is given
 * numbers and nothing else. When the bridge goes, however it goes, its input
 * ends and it lets go too: a stuck Ctrl would make the keyboard unusable.
 */
const HELPER = `
Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'
$held = @()
do {
  $line = [Console]::In.ReadLine()
  [array]::Reverse($held)
  foreach ($c in $held) { [W.K]::keybd_event($c, 0, 2, [UIntPtr]::Zero) }
  $held = @()
  if ($line) {
    $held = @($line.Split(' ') | ForEach-Object { [byte]$_ })
    foreach ($c in $held) { [W.K]::keybd_event($c, 0, 0, [UIntPtr]::Zero) }
  }
} while ($null -ne $line)`;

type Helper = {
  stdin: Pick<Writable, 'write' | 'end' | 'on'> | null;
  on(event: 'error' | 'exit', listener: (error?: unknown) => void): unknown;
};

const startHelper = (): Helper =>
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', HELPER], {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'ignore'],
  });

/**
 * Holds one keyboard shortcut down for as long as a pad's dictation key is, so
 * push-to-talk works too. For a pad that reports the key instead of typing it. The helper stays running because starting it takes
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

  hold(down: boolean): void {
    if (!this.codes) return;
    if (this.platform !== 'win32') {
      if (down) this.log.warn('pressing a shortcut only works on Windows so far');
      return;
    }
    if (down) this.prepare();
    this.helper?.stdin?.write(down ? `${this.codes.join(' ')}\n` : '\n');
  }

  /** Ends the helper by closing its input, so it lets go of the keys first. */
  stop(): void {
    const helper = this.helper;
    this.helper = null;
    helper?.stdin?.end();
  }
}
