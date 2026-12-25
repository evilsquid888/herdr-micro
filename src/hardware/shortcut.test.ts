import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'vitest';

import type { Logger } from '../log.js';
import { silentLogger } from '../testing/fixtures.js';
import { parseShortcut, Shortcut } from './shortcut.js';

test('shortcuts become key codes, and anything else is refused', () => {
  assert.deepEqual(parseShortcut('ctrl+alt+l'), [0x11, 0x12, 0x4c]);
  assert.deepEqual(parseShortcut('Win+F13'), [0x5b, 0x7c]);
  assert.deepEqual(parseShortcut('shift+7'), [0x10, 0x37]);
  for (const bad of [
    '',
    'none',
    'l',
    'ctrl+',
    'ctrl+ctrl+l',
    'hyper+l',
    'ctrl+enter',
    'ctrl+f25',
  ]) {
    assert.equal(parseShortcut(bad), null, bad);
  }
});

function helpers() {
  const started: Array<{ stdin: PassThrough; sent: () => string; exit: () => void }> = [];
  const start = () => {
    const bus = new EventEmitter();
    const stdin = new PassThrough();
    started.push({ stdin, sent: () => String(stdin.read() ?? ''), exit: () => bus.emit('exit') });
    return Object.assign(bus, { stdin });
  };
  return { started, start };
}

test('the shortcut is down while the key is, through one helper', () => {
  const { started, start } = helpers();
  const shortcut = new Shortcut('ctrl+alt+l', silentLogger, 'win32', start);
  shortcut.hold(true);
  assert.equal(started[0]?.sent(), '17 18 76\n');
  shortcut.hold(false);
  assert.equal(started[0]?.sent(), '\n');
  shortcut.hold(true);
  assert.equal(started.length, 1);

  shortcut.stop();
  assert.equal(started[0]?.stdin.writableEnded, true, 'which is what makes the helper let go');
});

test('a lost helper is reported and replaced at the next press', () => {
  const { started, start } = helpers();
  const warnings: string[] = [];
  const log: Logger = { ...silentLogger, warn: (message) => void warnings.push(message) };
  const shortcut = new Shortcut('ctrl+alt+l', log, 'win32', start);
  shortcut.hold(true);
  started[0]?.exit();
  shortcut.hold(false);
  assert.equal(started.length, 1);
  shortcut.hold(true);
  assert.equal(started.length, 2);
  assert.deepEqual(warnings, ['shortcut helper stopped']);
});

test('with no shortcut, or off Windows, nothing is started', () => {
  const { started, start } = helpers();
  new Shortcut('none', silentLogger, 'win32', start).hold(true);
  new Shortcut('ctrl+alt+l', silentLogger, 'darwin', start).hold(true);
  assert.equal(started.length, 0);
});
