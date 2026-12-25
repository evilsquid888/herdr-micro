import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';

import { DEFAULT_CONFIG } from '../config.js';
import type { Logger } from '../log.js';
import { silentLogger } from '../testing/fixtures.js';
import { PadFile, type PadState } from './pad-file.js';

const state: PadState = {
  keys: [null],
  mode: 'workspaces',
  glow: '#95BF47',
  buttons: {},
  cheatSheetKey: 'AG05',
  colors: DEFAULT_CONFIG.colors,
};

test('the last of several quick updates is what the file holds', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pad-file-'));
  t.onTestFinished(() => rm(dir, { recursive: true }));
  const path = join(dir, 'new', 'pad.json');
  const file = new PadFile(silentLogger, state, path);

  void file.update({ keys: ['t1'] });
  void file.update({ mode: 'agents' });
  await file.update({ keys: ['box/t2'] });

  const { at, ...rest } = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(rest, { ...state, keys: ['box/t2'], mode: 'agents' });
  assert.ok(Math.abs(Date.now() - at) < 5000);
});

test('a file that cannot be written is reported once and harms nothing', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pad-file-'));
  t.onTestFinished(() => rm(dir, { recursive: true }));
  const warnings: string[] = [];
  const log: Logger = { ...silentLogger, warn: (message) => void warnings.push(message) };
  const file = new PadFile(log, state, dir);
  await file.update({});
  await file.update({});
  assert.deepEqual(warnings, ['pad state not written']);
});
