import assert from 'node:assert/strict';
import { test } from 'vitest';

import { type ControlConfig, DEFAULT_CONFIG } from '../config.js';
import type { Logger } from '../log.js';
import { Store } from '../state/store.js';
import { fakeHerdr, terminal } from '../testing/fake-herdr.js';
import { agent, silentLogger } from '../testing/fixtures.js';
import { PadControls } from './controls.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A pad wired to a real HerdrClient over stand-in programs, so the assertions
 * are on the exact command lines Herdr would be given.
 */
async function pad(
  t: { onTestFinished(fn: () => unknown): void },
  terminals: Array<Record<string, unknown>> = [],
  extra: { controls?: Partial<ControlConfig>; log?: Logger; focused?: string } = {},
) {
  const fake = fakeHerdr(silentLogger);
  t.onTestFinished(() => fake.client.stop());
  fake.focused = extra.focused ?? null;
  await fake.client.start();
  fake.snapshot(terminals);

  const store = new Store(silentLogger);
  const modes: string[] = [];
  const controls = new PadControls(
    fake.client,
    store,
    { ...DEFAULT_CONFIG.controls, ...extra.controls },
    extra.log ?? silentLogger,
    (mode) => modes.push(mode),
    30,
  );

  const calls = (method: string) => fake.calls.filter((c) => c.method === method);
  const awaitCalls = async (method: string, count: number) => {
    for (let i = 0; i < 200 && calls(method).length < count; i++) await wait(2);
    return calls(method).map((c) => c.params);
  };
  /** Let anything still on its way arrive, then pin the whole ordered log. */
  const expectMethods = async (...expected: string[]) => {
    await wait(20);
    assert.deepEqual(
      fake.calls.map((c) => c.method),
      expected,
    );
  };
  const key = (name: string, pressed = true) =>
    controls.handle({ kind: 'key', key: name, pressed });
  const dial = (action: 'clockwise' | 'counterclockwise' | 'click') =>
    controls.handle({ kind: 'dial', action });

  return { fake, store, controls, modes, key, dial, awaitCalls, expectMethods };
}

// ---------------------------------------------------------------------------
// Dial
// ---------------------------------------------------------------------------

test('dial click cycles modes, reports each one, and wraps', async (t) => {
  const { controls, modes, dial } = await pad(t);
  dial('click');
  dial('click');
  assert.equal(controls.dialMode, 'harness');
  dial('click');
  assert.deepEqual(modes, ['agents', 'harness', 'workspaces']);
});

test('the dial steps spaces in both directions', async (t) => {
  const { dial, awaitCalls, expectMethods } = await pad(t);
  dial('clockwise');
  await awaitCalls('space.prev', 1);
  dial('counterclockwise');
  await awaitCalls('space.next', 1);
  await expectMethods('space.prev', 'space.next');
});

const needy = [
  terminal('idle', 'idle', { status_ms: 9 }),
  terminal('busy', 'working'),
  terminal('old', 'blocked', { status_ms: 1 }),
  terminal('new', 'blocked', { status_ms: 5 }),
  terminal('read', 'done', { turn: 3, labels: { 'herdr.seen': '3' } }),
  terminal('unread', 'idle', { turn: 3, labels: { 'herdr.seen': '2' } }),
];

test('agent mode starts at whatever needs you most, most recent first', async (t) => {
  const { dial, awaitCalls } = await pad(t, needy);
  dial('click');
  dial('counterclockwise');
  assert.deepEqual(await awaitCalls('agent.focus', 1), [{ terminal: 'new' }]);
});

test('agent mode steps on from the focused agent and wraps', async (t) => {
  const { fake, dial, awaitCalls } = await pad(t, needy, { focused: 'old' });
  dial('click');
  dial('counterclockwise');
  await awaitCalls('agent.focus', 1);
  fake.focused = 'new';
  dial('clockwise');
  const focused = await awaitCalls('agent.focus', 2);
  assert.deepEqual(focused, [{ terminal: 'unread' }, { terminal: 'read' }]);
});

test('agent mode does nothing with no agents', async (t) => {
  const { dial, expectMethods } = await pad(t);
  dial('click');
  dial('clockwise');
  await expectMethods();
});

test('a harness-mode turn does nothing here, because the layer already took it', async (t) => {
  const { controls, dial, expectMethods } = await pad(t, needy, { focused: 'busy' });
  dial('click');
  dial('click');
  assert.equal(controls.dialMode, 'harness');
  dial('clockwise');
  await expectMethods();
});

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

test('escape and enter go to the focused terminal', async (t) => {
  const { key, awaitCalls } = await pad(t, [], { focused: 'box/t7' });
  key('ACT07');
  await awaitCalls('hc keys', 1);
  key('ACT12');
  assert.deepEqual(await awaitCalls('hc keys', 2), [
    ['--json', '--', 'box/t7', 'esc'],
    ['--json', '--', 'box/t7', 'enter'],
  ]);
});

test('no key is sent when nothing is focused', async (t) => {
  const { key, expectMethods } = await pad(t);
  key('ACT12');
  await expectMethods();
});

test('the tab keys step tabs', async (t) => {
  const { key, awaitCalls, expectMethods } = await pad(t);
  key('ACT08');
  await awaitCalls('tab.prev', 1);
  key('ACT09');
  await awaitCalls('tab.next', 1);
  await expectMethods('tab.prev', 'tab.next');
});

test('the attention key visits what is waiting, and only that', async (t) => {
  const { fake, key, awaitCalls } = await pad(t, needy, { focused: 'busy' });
  for (const [i, expected] of ['new', 'old', 'unread', 'new'].entries()) {
    key('ACT06');
    const focused = await awaitCalls('agent.focus', i + 1);
    assert.deepEqual(focused.at(-1), { terminal: expected });
    fake.focused = expected;
  }
});

test('holding the cheat sheet key shows it until release, and does not jump', async (t) => {
  const { fake, store, key, expectMethods } = await pad(t);
  store.applySeed(
    [0, 1, 2, 3, 4, 5].map((i) => agent(`t${i}`, 'w1', 'idle')),
    [],
  );
  key('AG05');
  await wait(60);
  assert.equal(fake.sheet, true);
  key('AG05', false);
  await expectMethods('mod.open', 'mod.open');
  assert.equal(fake.sheet, false);
});

test('letting go does not reopen a sheet already closed with Esc', async (t) => {
  const { fake, key, expectMethods } = await pad(t);
  key('AG05');
  await wait(60);
  fake.sheet = false;
  key('AG05', false);
  await expectMethods('mod.open');
  assert.equal(fake.sheet, false);
});

test('tapping the cheat sheet key jumps to its agent on release', async (t) => {
  const { fake, store, key, expectMethods } = await pad(t);
  store.applySeed(
    [0, 1, 2, 3, 4, 5].map((i) => agent(`t${i}`, 'w1', 'idle')),
    [],
  );
  key('AG05');
  await expectMethods();
  key('AG05', false);
  await wait(50);
  await expectMethods('agent.focus');
  assert.deepEqual(
    fake.calls.map((c) => c.params),
    [{ terminal: 't5' }],
  );
});

test('a key bound to the cheat sheet toggles it', async (t) => {
  const { key, awaitCalls } = await pad(t, [], {
    controls: { buttons: { ACT07: 'cheat-sheet' } },
  });
  key('ACT07');
  assert.deepEqual(await awaitCalls('mod.open', 1), [{ name: 'creator-micro' }]);
});

test('the attention key does nothing when nobody is waiting', async (t) => {
  const { key, expectMethods } = await pad(t, [terminal('busy', 'working')]);
  key('ACT06');
  await expectMethods();
});

test('an agent key focuses the agent shown on it, and an empty one nothing', async (t) => {
  const { store, key, awaitCalls, expectMethods } = await pad(t);
  store.applySeed([agent('t1', 'w1', 'idle'), agent('box/t2', 'w1', 'idle')], []);
  key('AG04');
  key('AG01');
  assert.deepEqual(await awaitCalls('agent.focus', 1), [{ terminal: 'box/t2' }]);
  await expectMethods('agent.focus');
});

test('the dictation key is held for as long as it is down', async () => {
  const fake = fakeHerdr(silentLogger);
  const held: boolean[] = [];
  const controls = new PadControls(
    fake.client,
    new Store(silentLogger),
    DEFAULT_CONFIG.controls,
    silentLogger,
    () => {},
    30,
    (down) => held.push(down),
  );
  controls.handle({ kind: 'key', key: 'ACT10', pressed: true });
  assert.deepEqual(held, [true]);
  controls.handle({ kind: 'key', key: 'ACT10', pressed: false });
  assert.deepEqual(held, [true, false]);
});

test('key releases and unmapped keys do nothing', async (t) => {
  const { controls, key, expectMethods } = await pad(t, needy, { focused: 'busy' });
  controls.handle({ kind: 'key', key: 'ACT06', pressed: false });
  key('ACT10');
  key('ACT99');
  await expectMethods();
});

test('a refused command is logged with what Herdr said', async (t) => {
  const warnings: unknown[] = [];
  const log: Logger = { ...silentLogger, warn: (msg, fields) => void warnings.push([msg, fields]) };
  const { fake, key, awaitCalls } = await pad(t, [], { log });
  fake.failing.add('tab.next');
  key('ACT09');
  await awaitCalls('tab.next', 1);
  await wait(5);
  assert.deepEqual(warnings, [['next tab failed', { reason: 'no tab.next' }]]);
});

// ---------------------------------------------------------------------------
// Joystick
// ---------------------------------------------------------------------------

test('joystick focuses the nearest pane direction once per sector', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  controls.handle({ kind: 'joystick', angle: 0, distance: 0.3 });
  controls.handle({ kind: 'joystick', angle: 0.02, distance: 0.9 });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.1 });
  controls.handle({ kind: 'joystick', angle: 0.5, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 2);

  assert.deepEqual(directions, [{ direction: 'right' }, { direction: 'left' }]);
});

test('every sector maps to its own direction', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  for (const angle of [0, 0.25, 0.5, 0.75]) {
    controls.handle({ kind: 'joystick', angle, distance: 0.9 });
    controls.handle({ kind: 'joystick', angle, distance: 0 });
  }
  const directions = await awaitCalls('pane.go', 4);

  assert.deepEqual(directions, [
    { direction: 'right' },
    { direction: 'down' },
    { direction: 'left' },
    { direction: 'up' },
  ]);
});

test('an angle between cardinals snaps to the nearest, not the lower', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  // 0.2 is nearer sector 1 than sector 0. Truncating instead of rounding would
  // read it as 'right'. protocol.ts forwards the device's angle unnormalised,
  // so the rounding rule is a live path, not an internal detail.
  controls.handle({ kind: 'joystick', angle: 0.2, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 1);

  assert.deepEqual(directions, [{ direction: 'down' }]);
});

test('an angle past the last sector wraps to the first', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  // 0.9 rounds to sector 4, which only exists as sector 0 after the wrap.
  // Without it the lookup is undefined and the push silently does nothing.
  controls.handle({ kind: 'joystick', angle: 0.9, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 1);

  assert.deepEqual(directions, [{ direction: 'right' }]);
});

test('a negative angle maps to its direction rather than being dropped', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  // protocol.ts forwards whatever finite angle the pad reports, so a signed one
  // is a live path. Taking the modulo of the sector alone kept the sign, and a
  // negative index found nothing in SECTORS: up, left and down were all
  // silently unreachable while right still worked, so the stick looked broken
  // in three directions out of four.
  controls.handle({ kind: 'joystick', angle: -0.25, distance: 0.9 });
  controls.handle({ kind: 'joystick', angle: -0.5, distance: 0.9 });
  controls.handle({ kind: 'joystick', angle: -0.75, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 3);

  assert.deepEqual(directions, [{ direction: 'up' }, { direction: 'left' }, { direction: 'down' }]);
});

test('a joystick nudge inside the dead zone never engages a direction', async (t) => {
  const { controls, awaitCalls, expectMethods } = await pad(t);

  // The nudge and the push are in different sectors on purpose: were the dead
  // zone ignored, the nudge would fire 'down' of its own and show up here. A
  // same-sector pair would be swallowed by the dedupe and prove nothing.
  controls.handle({ kind: 'joystick', angle: 0.25, distance: 0.2 });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.3 });
  const directions = await awaitCalls('pane.go', 1);

  await expectMethods('pane.go');
  assert.deepEqual(directions, [{ direction: 'right' }]);
});

test('releasing through the inner ring re-arms the same direction', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  await awaitCalls('pane.go', 1);

  // Falling below the release ring clears the sector, so pushing back to the
  // very same direction has to fire again rather than being deduped.
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.05 });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 2);

  assert.deepEqual(directions, [{ direction: 'right' }, { direction: 'right' }]);
});

test('a push of exactly the engage distance counts as engaged', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  // Exactly ENGAGE_DISTANCE: the guard is `< ENGAGE`, so this must act. Were it
  // `<=`, the push would be swallowed and nothing would ever fire.
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.25 });
  const directions = await awaitCalls('pane.go', 1);

  assert.deepEqual(directions, [{ direction: 'right' }]);
});

test('a fall to exactly the release distance counts as released', async (t) => {
  const { controls, awaitCalls } = await pad(t);

  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  await awaitCalls('pane.go', 1);

  // Exactly RELEASE_DISTANCE: the guard is `<= RELEASE`, so the sector clears
  // and the same direction re-arms. Were it `<`, the dedupe would swallow it.
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.1 });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 2);

  assert.deepEqual(directions, [{ direction: 'right' }, { direction: 'right' }]);
});

test('a held joystick keeps its sector without falling through the release ring', async (t) => {
  const { controls, awaitCalls, expectMethods } = await pad(t);

  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  await awaitCalls('pane.go', 1);

  // Above the release ring but below engage: still held, so no re-fire. The
  // opposite sector then fires, and is the receipt that it never did.
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.15 });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  controls.handle({ kind: 'joystick', angle: 0.5, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 2);

  await expectMethods('pane.go', 'pane.go');
  assert.deepEqual(directions, [{ direction: 'right' }, { direction: 'left' }]);
});

test('changing dial mode does not replay a held joystick position', async (t) => {
  const { controls, awaitCalls, expectMethods } = await pad(t);

  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  await awaitCalls('pane.go', 1);

  controls.handle({ kind: 'dial', action: 'click' });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  await expectMethods('pane.go');

  controls.handle({ kind: 'joystick', angle: 0, distance: 0 });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 2);
  assert.deepEqual(directions, [{ direction: 'right' }, { direction: 'right' }]);
});

test('consumed joystick reports keep navigation aligned across ownership changes', async (t) => {
  const { controls, awaitCalls, expectMethods } = await pad(t);

  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  await awaitCalls('pane.go', 1);

  // The layer owns this push left. Giving it back while held must not move a pane.
  controls.handle({ kind: 'joystick', angle: 0.5, distance: 0.9 }, true);
  controls.handle({ kind: 'joystick', angle: 0.5, distance: 0.9 });
  await expectMethods('pane.go');

  // A release while owned must still re-arm navigation for a genuinely new push.
  controls.handle({ kind: 'joystick', angle: 0.5, distance: 0 }, true);
  controls.handle({ kind: 'joystick', angle: 0.5, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 2);
  await expectMethods('pane.go', 'pane.go');
  assert.deepEqual(directions, [{ direction: 'right' }, { direction: 'left' }]);
});

test('a joystick direction mapped away from pane focus is ignored', async (t) => {
  const { controls, awaitCalls, expectMethods } = await pad(t, [], {
    controls: { joystick: { ...DEFAULT_CONFIG.controls.joystick, up: 'none' } },
  });

  controls.handle({ kind: 'joystick', angle: 0.75, distance: 0.9 });
  controls.handle({ kind: 'joystick', angle: 0, distance: 0.9 });
  const directions = await awaitCalls('pane.go', 1);

  await expectMethods('pane.go');
  assert.deepEqual(directions, [{ direction: 'right' }]);
});

// ---------------------------------------------------------------------------
// Failure handling
// ---------------------------------------------------------------------------

test('a store that throws is contained rather than crashing the pad', async (t) => {
  const warnings: string[] = [];
  const log: Logger = {
    info: () => {},
    warn: (message: string) => void warnings.push(message),
    error: () => {},
  };
  const { store, controls, expectMethods } = await pad(t, [], { log });
  // One method of a real Store replaced, to reach the synchronous catch in
  // handle() -- the net that stops a bad pad event taking the daemon down.
  store.agentForSlot = () => {
    throw new Error('slot lookup exploded');
  };

  assert.doesNotThrow(() => controls.handle({ kind: 'key', key: 'AG00', pressed: true }));

  assert.deepEqual(warnings, ['pad control failed']);
  await expectMethods();
});
