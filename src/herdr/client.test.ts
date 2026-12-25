import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'vitest';

import type { Logger } from '../log.js';
import { fakeHerdr, terminal } from '../testing/fake-herdr.js';
import { silentLogger } from '../testing/fixtures.js';
import { HerdrClient } from './client.js';

type Ctx = { onTestFinished(fn: () => unknown): void };

async function connected(t: Ctx, opts: Record<string, number | boolean> = {}, log?: Logger) {
  const fake = fakeHerdr(log ?? silentLogger, { backoffMinMs: 10, backoffMaxMs: 40, ...opts });
  t.onTestFinished(() => fake.client.stop());
  const seen: string[] = [];
  const show = (l: Array<{ pane_id: string; agent_status: string }>) =>
    l.map((a) => `${a.pane_id}:${a.agent_status}`).join(',');
  fake.client.on('seed', (a) => seen.push(`seed ${show(a)}`));
  fake.client.on('agents', (a) => seen.push(`agents ${show(a)}`));
  fake.client.on('disconnected', (why) => seen.push(`lost ${why}`));
  fake.client.on('focus', () => seen.push('focus'));
  await fake.client.start();
  return { fake, seen };
}

test('the first snapshot seeds and later events update', async (t) => {
  const { fake, seen } = await connected(t);
  fake.snapshot([terminal('t1', 'idle')]);
  await delay(10);
  fake.event(2, 'status', 't1', { status: { state: 'working' }, records: {} });
  await delay(10);
  assert.deepEqual(seen, ['seed t1:idle', 'agents t1:working']);
});

test('a finishing agent never shows idle on the way to done', async (t) => {
  const { fake, seen } = await connected(t, { settleMs: 20 });
  fake.snapshot([terminal('t1', 'working', { labels: { 'herdr.seen': '0' } })]);
  await delay(40);
  fake.event(2, 'status', 't1', { status: { state: 'idle' }, records: {} });
  await delay(5);
  fake.event(3, 'turn', 't1', { turn: 1 });
  await delay(40);
  assert.deepEqual(seen, ['seed t1:working', 'agents t1:done']);
});

test('lines split across chunks, blank and broken ones included', async (t) => {
  const { fake, seen } = await connected(t);
  const line = JSON.stringify({ seq: 1, terminals: [terminal('t1', 'idle')] });
  const stream = fake.streams[0]!;
  stream.send(`\nnot json\n${line.slice(0, 30)}`);
  stream.send(line.slice(30));
  await delay(5);
  assert.deepEqual(seen, [], 'nothing until the line ends');
  stream.send('\n');
  await delay(5);
  assert.deepEqual(seen, ['seed t1:idle']);
});

test('a lost stream reconnects and seeds from scratch, backing off between tries', async (t) => {
  const { fake, seen } = await connected(t);
  fake.snapshot([terminal('t1', 'working')]);
  await delay(10);
  fake.streams[0]!.end('core restarted');
  assert.equal(fake.streams[0]!.stopped, true);
  await delay(5);
  assert.equal(fake.streams.length, 1, 'not at once');
  await delay(20);
  assert.equal(fake.streams.length, 2);
  fake.streams[0]!.send('{"seq":1,"terminals":[]}\n'); // a ghost of the old one
  fake.snapshot([terminal('t2', 'idle')]);
  await delay(10);
  assert.deepEqual(seen, ['seed t1:working', 'lost core restarted', 'seed t2:idle']);
});

test('a stream that goes silent counts as lost', async (t) => {
  const { fake, seen } = await connected(t, { silenceMs: 30 });
  fake.snapshot([]);
  await delay(20);
  fake.streams[0]!.send('{"method":"heartbeat","params":{"seq":1}}\n');
  await delay(20);
  assert.deepEqual(seen, ['seed '], 'a heartbeat is enough');
  await delay(25);
  assert.equal(seen[1], 'lost no heartbeat from herdr-core');
});

test('stopping ends the stream and does not reconnect', async (t) => {
  const { fake, seen } = await connected(t);
  fake.client.stop();
  fake.streams[0]!.end('killed');
  await delay(30);
  assert.equal(fake.streams.length, 1);
  assert.deepEqual(seen, []);
});

test('a missing hc is reported and retried, not thrown', async (t) => {
  const why: string[] = [];
  const client = new HerdrClient(silentLogger, {
    programs: { hc: 'no-such-program-here', app: 'x' },
    backoffMinMs: 10_000,
  });
  t.onTestFinished(() => client.stop());
  client.on('disconnected', (reason) => why.push(reason));
  await client.start();
  for (let i = 0; i < 100 && why.length === 0; i++) await delay(10);
  assert.match(why[0] ?? '', /ENOENT/);
  assert.equal(why.length, 1);
});

test('the window comes forward only when asked to', async (t) => {
  const { fake } = await connected(t, { raiseWindow: true });
  await fake.client.focusAgent('box/t7');
  assert.deepEqual(fake.calls, [
    { method: 'agent.focus', params: { terminal: 'box/t7' } },
    { method: 'raise', params: null },
  ]);
});

test('text that looks like an option is still text', async (t) => {
  const { fake } = await connected(t);
  await fake.client.submitToPane('t1', '--force');
  assert.deepEqual(fake.calls, [{ method: 'hc send', params: ['--json', '--', 't1', '--force'] }]);
});

test('focus is watched only while asked, and only moves are reported', async (t) => {
  const { fake, seen } = await connected(t, { focusPollMs: 5 });
  await delay(20);
  assert.equal(fake.lookups, 0);

  fake.focused = 't1';
  fake.client.watchFocus(true);
  await delay(30);
  assert.deepEqual(seen, [], 'learning where it is is not a move');
  fake.focused = 't2';
  await delay(30);
  assert.deepEqual(seen, ['focus']);

  fake.client.watchFocus(false);
  const asked = fake.lookups;
  await delay(20);
  assert.equal(fake.lookups, asked);
});
