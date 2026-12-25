import assert from 'node:assert/strict';
import { test } from 'vitest';

import { terminal } from '../testing/fake-herdr.js';
import { agentStatus, HcWorld } from './world.js';

const event = (seq: number, type: string, address: string, data: unknown) => ({
  method: 'event',
  params: { seq, type, terminal: address, data },
});

function world(...terminals: Array<Record<string, unknown>>) {
  const w = new HcWorld();
  assert.equal(w.apply({ seq: 10, terminals }), 'snapshot');
  return w;
}
const states = (w: HcWorld) => w.agents().map((a) => `${a.pane_id}:${a.agent_status}`);

test('status follows the rule the Herdr app uses', () => {
  const seen = (n: string) => ({ labels: { 'herdr.seen': n } });
  const cases: Array<[Record<string, unknown>, string | null]> = [
    [terminal('t', 'working'), 'working'],
    [terminal('t', 'blocked', { turn: 1, ...seen('1') }), 'blocked'],
    [terminal('t', 'error'), 'blocked'],
    [terminal('t', 'idle', { turn: 2, ...seen('1') }), 'done'],
    [terminal('t', 'done', { turn: 2, ...seen('2') }), 'idle'],
    // Nobody has recorded looking, so the program's own word stands.
    [terminal('t', 'done', { turn: 2 }), 'done'],
    [terminal('t', 'idle', { turn: 2 }), 'idle'],
    [terminal('t', 'idle', { turn: 2, ...seen('junk') }), 'idle'],
    [terminal('t', null), null],
    [terminal('t', null, { records: { trust: { state: 'blocked' } } }), 'blocked'],
    [terminal('t', null, { records: { job: { state: 'working' } } }), null],
  ];
  for (const [t, expected] of cases) assert.equal(agentStatus(t), expected, JSON.stringify(t));
});

test('shells, finished terminals and quiet sub-agents get no key', () => {
  const w = world(
    terminal('shell', null),
    terminal('over', 'idle', { state: 'finished' }),
    terminal('sub', 'working', { parent: 't1' }),
    terminal('stuck', 'blocked', { parent: 't1' }),
    terminal('t1', 'working'),
  );
  assert.deepEqual(states(w), ['stuck:blocked', 't1:working']);
});

test('events change the terminal they name', () => {
  const w = world(terminal('t1', 'working', { labels: { 'herdr.seen': '0' } }));

  w.apply(event(11, 'status', 't1', { status: { state: 'idle', app: 'codex' }, records: {} }));
  assert.deepEqual(states(w), ['t1:idle']);
  w.apply(event(12, 'turn', 't1', { turn: 1 }));
  assert.deepEqual(states(w), ['t1:done']);
  w.apply(event(13, 'labels', 't1', { labels: { 'herdr.seen': '1' } }));
  assert.deepEqual(states(w), ['t1:idle']);

  w.apply(event(14, 'created', 'box/t2', terminal('box/t2', 'blocked')));
  w.apply(event(15, 'labels', 't3', { record: terminal('t3', 'working'), labels: {} }));
  assert.deepEqual(states(w), ['t1:idle', 'box/t2:blocked', 't3:working']);

  w.apply(event(16, 'finished', 'box/t2', { exit_code: 0 }));
  w.apply(event(17, 'removed', 't3', {}));
  assert.deepEqual(states(w), ['t1:idle']);
});

test('events already in the snapshot, or about nothing here, are ignored', () => {
  const w = world(terminal('t1', 'working'));
  const blocked = { status: { state: 'blocked' } };
  assert.equal(w.apply(event(10, 'status', 't1', blocked)), 'ignored');
  assert.equal(w.apply(event(11, 'status', 'ghost', blocked)), 'ignored');
  assert.equal(w.apply(event(12, 'title', 't1', { title: 'x' })), 'ignored');
  assert.equal(w.apply({ method: 'heartbeat', params: { seq: 12 } }), 'ignored');
  assert.equal(w.apply({ method: 'event', params: { seq: 13, type: 'doc', data: {} } }), 'ignored');
  for (const junk of [null, 'x', 4, [], {}]) assert.equal(w.apply(junk), 'ignored');
  assert.deepEqual(states(w), ['t1:working']);
});

test('a missed notice replaces everything', () => {
  const w = world(terminal('t1', 'working'));
  const missed = { method: 'missed', params: { seq: 50, terminals: [terminal('t9', 'idle')] } };
  assert.equal(w.apply(missed), 'snapshot');
  assert.deepEqual(states(w), ['t9:idle']);
  assert.equal(w.apply(event(50, 'removed', 't9', {})), 'ignored');
});

test('agents carry their kind, space, pin and focus', () => {
  const w = world(
    terminal('t1', 'idle', { labels: { 'herdr.pinned': '1' }, status_ms: 7 }),
    terminal('box/t1', 'idle', { app: 'codex', labels: { where: 'web / 2' } }),
  );
  const [a, b] = w.agents('box/t1');
  assert.deepEqual(
    [a?.agent, a?.pinned, a?.focused, a?.state_change_seq],
    ['claude', true, false, 7],
  );
  assert.deepEqual([b?.agent, b?.pinned, b?.focused], ['codex', false, true]);
  // The same space id on two machines is two spaces.
  assert.deepEqual(w.workspaces(), [
    { workspace_id: 'sp1', label: 'api' },
    { workspace_id: 'box/sp1', label: 'box/web' },
  ]);
});
