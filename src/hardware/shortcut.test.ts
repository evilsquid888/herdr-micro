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
  const started: Array<{ sent: () => string; exit: () => void; killed: boolean }> = [];
  const start = () => {
    const bus = new EventEmitter();
    const stdin = new PassThrough();
    const entry = {
      sent: () => String(stdin.read() ?? ''),
      exit: () => bus.emit('exit'),
      killed: false,
    };
    started.push(entry);
    return Object.assign(bus, {
      stdin,
      kill: () => {
        entry.killed = true;
        return true;
      },
    });
  };
  return { started, start };
}

test('presses share one helper, and a lost one is replaced', () => {
  const { started, start } = helpers();
  const warnings: string[] = [];
  const log: Logger = { ...silentLogger, warn: (message) => void warnings.push(message) };
  const shortcut = new Shortcut('ctrl+alt+l', log, 'win32', start);
  shortcut.press();
  shortcut.press();
  assert.equal(started.length, 1);
  assert.equal(started[0]?.sent(), '17 18 76\n17 18 76\n');

  started[0]?.exit();
  shortcut.press();
  assert.equal(started.length, 2);
  assert.deepEqual(warnings, ['shortcut helper stopped']);

  shortcut.stop();
  assert.equal(started[1]?.killed, true);
});

test('with no shortcut, or off Windows, nothing is started', () => {
  const { started, start } = helpers();
  new Shortcut('none', silentLogger, 'win32', start).press();
  new Shortcut('ctrl+alt+l', silentLogger, 'darwin', start).press();
  assert.equal(started.length, 0);
});
