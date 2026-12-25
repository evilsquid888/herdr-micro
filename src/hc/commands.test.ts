import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'vitest';

import { findPrograms, run } from './commands.js';

test('a command returns what it printed, with its arguments untouched', async () => {
  const awkward = ['a b', '"q"', '--flag', '%PATH%', '$HOME', '&', 'é'];
  const out = await run(process.execPath, [
    '-e',
    'console.log(JSON.stringify(process.argv.slice(1)))',
    '--',
    ...awkward,
  ]);
  assert.deepEqual(JSON.parse(out), awkward);
});

test('a failed command says what the program said', async () => {
  await assert.rejects(run(process.execPath, ['-e', 'console.error("nope");process.exit(3)']), {
    message: 'nope',
  });
  await assert.rejects(run(process.execPath, ['-e', 'process.exit(3)']), /Command failed/);
  await assert.rejects(run('no-such-program-here', []), /ENOENT/);
});

test('programs come from the environment, then their install folder, then PATH', () => {
  const home = join('home', 'me');
  const hc = join('L', 'Programs', 'herdr-core', 'hc.exe');
  const find = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform, there: string[]) =>
    findPrograms(env, platform, (p) => there.includes(p), home);

  assert.deepEqual(find({ LOCALAPPDATA: 'L' }, 'win32', [hc]), { hc, app: 'herdr-app' });
  assert.deepEqual(find({ HERDR_MICRO_HC: 'x', HERDR_MICRO_APP: 'y' }, 'win32', [hc]), {
    hc: 'x',
    app: 'y',
  });
  const mac = join(home, 'Applications', 'Herdr.app', 'Contents', 'MacOS', 'herdr-app');
  assert.deepEqual(find({}, 'darwin', [mac, '/opt/homebrew/bin/hc']), {
    hc: '/opt/homebrew/bin/hc',
    app: mac,
  });
});
