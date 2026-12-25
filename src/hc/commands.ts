import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Runs one program to completion and hands back its stdout. Never a shell. */
export type Runner = (file: string, args: string[]) => Promise<string>;

export type Programs = { hc: string; app: string };

const TIMEOUT_MS = 10_000;

export const run: Runner = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        // Both programs explain themselves; "Command failed: <path>" does not.
        const said = (stderr || stdout).trim().split('\n')[0];
        reject(new Error(said || error.message));
      },
    );
  });

/**
 * Where the two programs are. The installers' own folders come before PATH
 * because a bridge started at login may not have the PATH a terminal has.
 */
export function findPrograms(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
  home: string = homedir(),
): Programs {
  const local = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
  const places =
    platform === 'win32'
      ? {
          hc: [join(local, 'Programs', 'herdr-core', 'hc.exe')],
          app: [join(local, 'Programs', 'herdr-app', 'herdr-app.exe')],
        }
      : {
          hc: [join(home, '.local', 'bin', 'hc'), '/opt/homebrew/bin/hc', '/usr/local/bin/hc'],
          app: [
            join(home, '.local', 'bin', 'herdr-app'),
            join(home, 'Applications', 'Herdr.app', 'Contents', 'MacOS', 'herdr-app'),
            '/Applications/Herdr.app/Contents/MacOS/herdr-app',
          ],
        };

  return {
    hc: env.HERDR_MICRO_HC || places.hc.find(exists) || 'hc',
    app: env.HERDR_MICRO_APP || places.app.find(exists) || 'herdr-app',
  };
}
