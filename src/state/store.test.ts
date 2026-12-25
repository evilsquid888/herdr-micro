import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'vitest';
import type { AgentInfo, AgentStatus, WorkspaceInfo } from '../herdr/rpc.js';
import type { Logger } from '../log.js';
import { agent, setStatus, silentLogger, workspace } from '../testing/fixtures.js';
import { type SlotView, Store, type Transition } from './store.js';

const SETTLE = 20;
const newStore = () => new Store(silentLogger, { settleMs: SETTLE });

const statuses = (v: SlotView[]) => v.map((s) => s.status);
const panes = (v: SlotView[]) => v.map((s) => s.paneId);
const labels = (v: SlotView[]) => v.map((s) => s.label);

/** Two agents in one workspace, plus one in another -- the real shape. */
function mixedSession(first: AgentStatus = 'idle'): [AgentInfo[], WorkspaceInfo[]] {
  return [
    [
      agent('w1:p1', 'w1', first, 'claude'),
      agent('w1:p2', 'w1', 'idle', 'omp'),
      agent('w2:p1', 'w2', 'idle', 'pi'),
    ],
    [workspace('w1', 'herdr-micro'), workspace('w2', 'test-alpha')],
  ];
}

// ---------------------------------------------------------------------------
// Agents, not workspaces
// ---------------------------------------------------------------------------

test('each agent gets its own key, including two in one workspace', () => {
  const store = newStore();
  store.applySeed(...mixedSession());

  assert.deepEqual(panes(store.view()).slice(0, 4), ['w1:p1', 'w1:p2', 'w2:p1', null]);
  assert.deepEqual(labels(store.view()).slice(0, 3), [
    'herdr-micro/claude',
    'herdr-micro/omp',
    'test-alpha/pi',
  ]);
});

test('two agents in one workspace hold independent statuses', () => {
  const store = newStore();
  store.applySeed(...mixedSession());

  setStatus(store, 'w1:p1', 'blocked');
  setStatus(store, 'w1:p2', 'working');

  // The whole point of agent keys: neither masks the other.
  assert.deepEqual(statuses(store.view()).slice(0, 3), ['blocked', 'working', 'idle']);
});

// ---------------------------------------------------------------------------
// Slot stability -- a key must not move while the user is reaching for it
// ---------------------------------------------------------------------------

test('slots do not move on a status change', () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  const before = panes(store.view());

  setStatus(store, 'w2:p1', 'blocked');
  setStatus(store, 'w1:p1', 'done');

  assert.deepEqual(panes(store.view()), before);
});

test('only the first six agents are displayed', () => {
  const store = newStore();
  store.applyAgents(Array.from({ length: 8 }, (_, i) => agent(`w1:p${i}`, 'w1', 'idle', 'claude')));
  assert.equal(store.view().length, 6);
  assert.deepEqual(panes(store.view()), ['w1:p0', 'w1:p1', 'w1:p2', 'w1:p3', 'w1:p4', 'w1:p5']);
});

test('overflow is reported once, not on every refresh, and re-arms after it clears', () => {
  const warnings: Array<Record<string, unknown> | undefined> = [];
  const log: Logger = { info() {}, warn: (_m, fields) => void warnings.push(fields), error() {} };
  const store = new Store(log, { settleMs: SETTLE });
  const listOf = (n: number) =>
    Array.from({ length: n }, (_, i) => agent(`w1:p${i}`, 'w1', 'idle', 'claude'));

  store.applyAgents(listOf(8));
  store.applyAgents(listOf(8));

  // agent.list refreshes every couple of seconds forever; warning per pass
  // would bury every other line in the log.
  assert.equal(warnings.length, 1, 'the same overflow must not be re-reported');
  assert.deepEqual(warnings[0], { agents: 8, slots: 6, hidden: 2 });

  // Dropping back within the slot count re-arms it, so a later overflow is
  // reported rather than swallowed by the first one having already fired.
  store.applyAgents(listOf(3));
  store.applyAgents(listOf(7));

  assert.equal(warnings.length, 2, 'a fresh overflow after a quiet period is news again');
  assert.deepEqual(warnings[1], { agents: 7, slots: 6, hidden: 1 });
});

// ---------------------------------------------------------------------------
// Who gets a key when there are more agents than keys
// ---------------------------------------------------------------------------

const crowd = (...states: AgentStatus[]) =>
  states.map((s, i) => agent(`p${i}`, 'w1', s, 'claude', { stateChangeSeq: 100 - i }));

test('blocked, then working, then done, then idle', () => {
  const store = newStore();
  store.applyAgents(
    crowd('idle', 'idle', 'done', 'idle', 'working', 'done', 'blocked', 'working', 'idle'),
  );
  // Filled in Herdr's order, so what is next to what matches the sidebar.
  assert.deepEqual(panes(store.view()), ['p0', 'p2', 'p4', 'p5', 'p6', 'p7']);
});

test('an agent that needs you takes the least urgent key and moves nobody else', () => {
  const store = newStore();
  store.applyAgents(crowd('idle', 'working', 'idle', 'working', 'done', 'working', 'idle'));
  assert.deepEqual(panes(store.view()), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);

  setStatus(store, 'p6', 'blocked');
  assert.deepEqual(panes(store.view()), ['p0', 'p1', 'p6', 'p3', 'p4', 'p5']);
  assert.equal(store.agentForSlot(2)?.paneId, 'p6', 'and the key presses what it shows');
});

test('an agent leaving frees its own key without shifting the rest', () => {
  const store = newStore();
  const all = crowd('idle', 'idle', 'idle');
  store.applyAgents(all);
  store.applyAgents(all.filter((a) => a.pane_id !== 'p0'));
  assert.deepEqual(panes(store.view()).slice(0, 3), [null, 'p1', 'p2']);

  store.applyAgents([...all.slice(1), agent('new', 'w1', 'working')]);
  assert.deepEqual(panes(store.view()).slice(0, 3), ['new', 'p1', 'p2']);
});

test('a pinned agent keeps a key while idle, but not over one that needs you', () => {
  const store = newStore();
  const pinned = agent('pin', 'w1', 'idle', 'claude', { pinned: true });
  store.applyAgents([...crowd(...Array<AgentStatus>(6).fill('working')), pinned]);
  assert.ok(panes(store.view()).includes('pin'));

  store.applyAgents([...crowd(...Array<AgentStatus>(6).fill('blocked')), pinned]);
  assert.ok(!panes(store.view()).includes('pin'));
});

test('keys keep their agents across a reconnect', () => {
  const store = newStore();
  store.applyAgents(crowd('idle', 'idle', 'idle'));
  store.applyAgents(crowd('idle', 'idle', 'idle').slice(1));
  const before = panes(store.view());
  store.setDisconnected();
  store.applySeed(crowd('idle', 'idle', 'idle').slice(1), []);
  assert.deepEqual(panes(store.view()), before);
});

// ---------------------------------------------------------------------------
// unknown-settling -- the anti-flicker measure
// ---------------------------------------------------------------------------

test('brief unknown holds the previous colour', async () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'working');

  setStatus(store, 'w1:p1', 'unknown');
  assert.equal(store.view()[0]?.status, 'working', 'unknown must not repaint immediately');

  setStatus(store, 'w1:p1', 'working');
  await delay(SETTLE * 3);
  assert.equal(store.view()[0]?.status, 'working', 'a resolved unknown must not settle later');
});

test('sustained unknown settles to idle', async () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'working');
  setStatus(store, 'w1:p1', 'unknown');

  await delay(SETTLE * 3);
  assert.equal(store.view()[0]?.status, 'idle');
});

test('sustained unknown preserves done rather than eating the notification', async () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'done');
  setStatus(store, 'w1:p1', 'unknown');

  await delay(SETTLE * 3);
  assert.equal(store.view()[0]?.status, 'done');
});

test('settling one agent does not disturb its neighbour', async () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'working');
  setStatus(store, 'w1:p2', 'blocked');

  setStatus(store, 'w1:p1', 'unknown');
  await delay(SETTLE * 3);

  assert.deepEqual(statuses(store.view()).slice(0, 2), ['idle', 'blocked']);
});

// ---------------------------------------------------------------------------
// The dedupe gate
// ---------------------------------------------------------------------------

test('changed fires only when the rendered view differs', () => {
  const store = newStore();
  let changes = 0;
  store.on('changed', () => changes++);

  store.applySeed(...mixedSession());
  const afterSeed = changes;

  for (let i = 0; i < 100; i++) {
    setStatus(store, 'w1:p1', 'idle');
  }
  assert.equal(changes, afterSeed, 'identical frames must not repaint');

  setStatus(store, 'w1:p1', 'blocked');
  assert.equal(changes, afterSeed + 1, 'a real change must repaint exactly once');
});

// ---------------------------------------------------------------------------
// Stale colour across a gap
// ---------------------------------------------------------------------------

test('disconnect paints every key idle', () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'blocked');
  setStatus(store, 'w1:p2', 'working');

  store.setDisconnected();
  assert.deepEqual(statuses(store.view()).slice(0, 2), ['idle', 'idle']);
  assert.deepEqual(panes(store.view()).slice(0, 2), ['w1:p1', 'w1:p2'], 'labels survive');
});

test('no colour survives a reconnect and reseed', () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'blocked');

  store.setDisconnected();
  store.applySeed(...mixedSession());

  assert.equal(store.view()[0]?.status, 'idle');
});

test('the first transition after a reseed is dated from the reseed, not from before the outage', async () => {
  const store = newStore();
  const seen: Transition[] = [];
  const OUTAGE = 40;

  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'working');
  await delay(OUTAGE);

  store.on('transition', (t: Transition) => seen.push(t));
  store.setDisconnected();
  store.applySeed(...mixedSession());

  // The reseed itself is silent: every agent is rebuilt from scratch at idle,
  // so there is no change to narrate. Asserting only over what the reseed emits
  // therefore asserts over nothing at all.
  assert.equal(seen.length, 0, 'a rebuild is not a transition');

  // The cleared statusSince is observable only on the NEXT real change. A
  // surviving entry would date this from before the outage and write that
  // fabricated duration into metrics.jsonl on every single reconnect.
  setStatus(store, 'w1:p1', 'blocked');

  assert.equal(seen.length, 1, 'a real change after the reseed still reports');
  assert.ok(
    seen[0]!.durationMs < OUTAGE / 2,
    `duration ${seen[0]!.durationMs}ms spans the ${OUTAGE}ms outage`,
  );
});

test('a reseed carrying a non-idle status is still not a transition', () => {
  const store = newStore();
  const seen: Transition[] = [];
  store.on('transition', (t: Transition) => seen.push(t));

  // The status arrives WITH the snapshot, which is the case the all-idle
  // fixture above cannot reach: applySeed builds the agent at idle and then
  // hands it this, so a naive commit reads the rebuild as a change and writes
  // one fabricated `idle -> working, 0ms` row per non-idle agent, every
  // reconnect, into the file that answers how often an agent blocks.
  const working = mixedSession('working');

  store.applySeed(...working);
  assert.equal(seen.length, 0, 'the first seed narrates nothing');
  assert.equal(store.view()[0]?.status, 'working', 'but the status still reaches the key');

  store.setDisconnected();
  store.applySeed(...working);
  assert.equal(seen.length, 0, 'and neither does a reconnect');

  // Silence at the seed must not cost the next real change its `from`.
  setStatus(store, 'w1:p1', 'blocked');
  assert.equal(seen.length, 1, 'a real change after the reseed still reports');
  assert.equal(seen[0]?.from, 'working', 'dated from the state the seed established');
});

test('an agent seeded idle is dated from the seed, not from its first change', async () => {
  const store = newStore();
  const seen: Transition[] = [];
  store.on('transition', (t: Transition) => seen.push(t));
  const IDLE_FOR = 40;

  // The case the non-idle fixture above cannot reach. applySeed builds every
  // agent at `idle` and then hands it its real status, so an agent herdr
  // reports as idle is committed a status it already holds -- and that commit
  // is the only chance it gets to be dated. Left unstamped, `since ?? now`
  // dated the first real change from the change itself and every idle->working
  // row in metrics.jsonl read 0ms, zeroing exactly the durations the file is
  // kept to measure.
  store.applySeed(...mixedSession());
  await delay(IDLE_FOR);
  setStatus(store, 'w1:p1', 'working');

  assert.equal(seen.length, 1, 'the change after the seed still reports');
  assert.ok(
    seen[0]!.durationMs >= IDLE_FOR / 2,
    `idle duration ${seen[0]!.durationMs}ms does not span the ${IDLE_FOR}ms it was idle for`,
  );
});

// ---------------------------------------------------------------------------
// Authoritative reconciliation
// ---------------------------------------------------------------------------

test('an agent vanishing from agent.list clears its key', async () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'working');
  setStatus(store, 'w1:p2', 'working');

  store.applyAgents([agent('w1:p1', 'w1', 'working', 'claude')]);

  await delay(SETTLE * 3);
  assert.deepEqual(panes(store.view()).slice(0, 2), ['w1:p1', null]);
  assert.equal(statuses(store.view())[0], 'working', 'the surviving agent is untouched');
});

test('a vanished agent that was done keeps its unseen completion until it drops', async () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  setStatus(store, 'w1:p1', 'done');

  // Still listed, but herdr can no longer classify it.
  setStatus(store, 'w1:p1', 'unknown');
  await delay(SETTLE * 3);
  assert.equal(store.view()[0]?.status, 'done', 'an unseen completion is still worth showing');
});

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

test('workspace labels resolve and follow renames', () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  assert.equal(store.view()[0]?.label, 'herdr-micro/claude');

  store.applyWorkspaces([workspace('w1', 'fix-auth')]);
  assert.equal(store.view()[0]?.label, 'fix-auth/claude');
  assert.equal(store.view()[1]?.label, 'fix-auth/omp', 'both agents follow the rename');
});

test('an agent moved to an unlabelled workspace stops naming the old one', () => {
  const store = newStore();
  store.applySeed(...mixedSession());
  assert.equal(store.view()[0]?.label, 'herdr-micro/claude');

  // The agent is now in w3, which no workspace.list has described yet. Keeping
  // the label already held would name herdr-micro -- a workspace this agent has
  // left -- which reads as correct and is not. The id is the honest answer.
  store.applyAgents([agent('w1:p1', 'w3', 'working')]);
  assert.equal(store.view()[0]?.label, 'w3/claude');

  store.applyWorkspaces([workspace('w3', 'fix-auth')]);
  assert.equal(store.view()[0]?.label, 'fix-auth/claude', 'and repairs when the label lands');
});

test('an agent in an unlabelled workspace falls back to the id', () => {
  const store = newStore();
  store.applyAgents([agent('w9:p1', 'w9', 'idle', 'claude')]);
  assert.equal(store.view()[0]?.label, 'w9/claude');

  store.applyWorkspaces([workspace('w9', 'late-label')]);
  assert.equal(store.view()[0]?.label, 'late-label/claude');
});
