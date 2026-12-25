import assert from 'node:assert/strict';
import { test } from 'vitest';

import { Store } from './state/store.js';
import { agent, clientBus, silentLogger, workspace } from './testing/fixtures.js';
import { wireClientToStore } from './wiring.js';

test('every client event reaches the store', () => {
  const store = new Store(silentLogger);
  const { client, emit } = clientBus();
  const lost: string[] = [];
  let updates = 0;
  wireClientToStore(client, store, {
    onUpdate: () => updates++,
    onDisconnected: (why) => lost.push(why),
  });

  emit('seed', [agent('t1', 'w1', 'idle')], [workspace('w1', 'api')]);
  assert.equal(store.view()[0]?.label, 'api/claude');

  emit('workspaces', [workspace('w1', 'web')]);
  assert.equal(store.view()[0]?.label, 'web/claude');

  emit('agents', [agent('t1', 'w1', 'blocked')]);
  assert.equal(store.view()[0]?.status, 'blocked');

  emit('disconnected', 'gone');
  assert.equal(store.view()[0]?.status, 'idle');
  assert.deepEqual([updates, lost], [2, ['gone']]);
});
