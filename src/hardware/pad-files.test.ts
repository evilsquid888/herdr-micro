import assert from 'node:assert/strict';
import { test } from 'vitest';

import { type FakePad, fakeHid, padDeviceInfo } from '../testing/fake-pad.js';
import { PadFiles } from './pad-files.js';

/** Answer on the wire the way the pad does: 61 payload bytes to a report. */
function reply(pad: FakePad, message: unknown) {
  const bytes = Buffer.from(`${JSON.stringify(message)}\n`);
  for (let i = 0; i < bytes.length; i += 61) {
    const part = bytes.subarray(i, i + 61);
    pad.emitData(
      Buffer.concat([Buffer.from([6, 2, part.length]), part, Buffer.alloc(61 - part.length)]),
    );
  }
}
const sent = (pad: FakePad) =>
  JSON.parse(pad.writes.map((r) => Buffer.from(r.slice(3, 3 + r[2]!)).toString()).join(''));

test('a file longer than a report comes back whole, accents and all', async () => {
  const hid = fakeHid([padDeviceInfo()]);
  const files = PadFiles.open(hid.backend);
  const data = JSON.stringify({ name: 'é'.repeat(200) });

  const reading = files.read('keymap.json');
  assert.deepEqual(sent(hid.pad).params, { file: 'keymap.json' });
  reply(hid.pad, { m: 'v.oai.hid', p: { k: 'AG00', act: 1 } }); // a key pressed meanwhile
  reply(hid.pad, { id: 99, result: { data: 'for another program' } });
  reply(hid.pad, { id: 1, result: { data } });
  assert.equal(await reading, data);
  files.close();
  assert.equal(hid.pad.closed, true);
});

test('a refusal, a silence and a missing pad are all errors', async () => {
  const hid = fakeHid([padDeviceInfo()]);
  const files = PadFiles.open(hid.backend);
  const writing = files.write('keymap.json', '{}');
  reply(hid.pad, { id: 1, error: { message: 'full' } });
  await assert.rejects(writing, /full/);
  await assert.rejects(files.call('fs.read', {}, 5), /did not answer/);
  assert.throws(() => PadFiles.open(fakeHid([]).backend), /no Creator Micro 2/);
});
