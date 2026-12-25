import assert from 'node:assert/strict';
import { test } from 'vitest';

import { sameKeymap, withHerdrLayer } from './keymap.js';

const none = (n: number) => Array<string>(n).fill('KC_NONE');
const layer = (id: number, keymap: string[][]) => ({
  id,
  name: `Layer ${id + 1}`,
  layout: { keymap, encoders: [none(3)], joystick: { type: 'JOYSTICK', sectors: [] } },
  lights: { backlight: { effect: 'solid' } },
});
const doc = () => ({
  version: 1,
  activeProfileId: 7,
  profiles: [
    { id: 3, layers: [] },
    {
      id: 7,
      layers: [
        layer(0, [['KC_A', 'KC_B'], none(4), none(4), ['KA_A0', 'KC_ENT', 'KC_M']]),
        layer(1, [none(2), none(4), none(4), none(3)]),
      ],
    },
  ],
  macros: [{ id: 0, name: 'Dictate' }],
});

test('one layer changes, taking the dictation key along, and nothing else does', () => {
  const before = doc();
  const change = withHerdrLayer(JSON.stringify(before), 1);
  const after = JSON.parse(change.json);
  assert.deepEqual([change.changed, change.replaces], [true, []]);

  const herdr = after.profiles[1].layers[1];
  assert.equal(herdr.name, 'Herdr');
  assert.deepEqual(herdr.layout.keymap[0], ['KV_OAI_AG00', 'KV_OAI_AG01']);
  assert.deepEqual(herdr.layout.keymap[3], ['KA_A0', 'KC_ESC', 'KV_OAI_ACT12']);
  assert.deepEqual(herdr.layout.encoders, [['KV_OAI_ENC_CW', 'KV_OAI_ENC_CC', 'KV_OAI_ENC_CLK']]);

  after.profiles[1].layers[1] = before.profiles[1]!.layers[1];
  assert.deepEqual(after, before);
});

test('running it twice changes nothing the second time', () => {
  const once = withHerdrLayer(JSON.stringify(doc()), 1);
  const twice = withHerdrLayer(once.json, 1);
  assert.deepEqual([twice.changed, twice.replaces], [false, []]);
});

test('bindings that would be lost are named', () => {
  const { replaces } = withHerdrLayer(JSON.stringify(doc()), 0);
  assert.deepEqual(
    replaces,
    ['KC_A', 'KC_B', 'KC_ENT', 'KC_M'],
    'but not dictation, which is kept',
  );
});

test('a layer or a file that is not there is refused', () => {
  assert.throws(() => withHerdrLayer(JSON.stringify(doc()), 2), /no layer 3/);
  assert.throws(() => withHerdrLayer('{}', 0), /no layers/);
  assert.throws(() => withHerdrLayer('[]', 0), /not an object/);
});

test('settings compare by content', () => {
  assert.ok(sameKeymap('{"a":1,"b":{"c":2,"d":3}}', '{ "b": {"d":3,"c":2}, "a": 1 }'));
  assert.ok(!sameKeymap('{"a":[1,2]}', '{"a":[2,1]}'));
});
