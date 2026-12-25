// End-to-end check against the Herdr that is running now. No pad needed.
//
//   npm run build && node tools/e2e.mjs [--machine box]
//
// It opens a space called "pad test" with fake agents in it, walks them through
// every state, presses the pad's keys in software, and closes the space again.
// It puts the tab you were on back when it finishes. With --machine it also
// starts one short-lived terminal there.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { DEFAULT_CONFIG } from '../dist/config.js';
import { PadControls } from '../dist/hardware/controls.js';
import { findPrograms } from '../dist/hc/commands.js';
import { HerdrClient } from '../dist/herdr/client.js';
import { Store } from '../dist/state/store.js';
import { wireClientToStore } from '../dist/wiring.js';

const AGENT = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const programs = findPrograms();
const machine = process.argv.includes('--machine')
  ? process.argv[process.argv.indexOf('--machine') + 1]
  : null;

const out = (file, args) => execFileSync(file, args, { encoding: 'utf8', windowsHide: true });
const app = (...args) => JSON.parse(out(programs.app, args) || 'null');
const act = (command, args = {}) => app('do', command, JSON.stringify(args));
const hc = (...args) => JSON.parse(out(programs.hc, args) || 'null');

const warnings = [];
const log = { info() {}, error() {}, warn: (m, f) => warnings.push(`${m} ${JSON.stringify(f ?? {})}`) };

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  ok    ${name}${note ? `  (${note})` : ''}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${error.message.split('\n').slice(0, 6).join('\n        ')}`);
  }
}

async function until(what, test, ms = 6000) {
  const start = Date.now();
  for (;;) {
    const value = await test();
    if (value) return Date.now() - start;
    if (Date.now() - start > ms) throw new Error(`timed out: ${what}`);
    await sleep(10);
  }
}

const dir = mkdtempSync(join(tmpdir(), 'pad-e2e-'));
const before = app('status');
let events; // the live `hc events`, so a check can cut it off
const client = new HerdrClient(log, {
  raiseWindow: false, // the window you are working in stays where it is
  openEvents: (file) => {
    const child = spawn(file, ['events', '--json'], { windowsHide: true });
    child.stdout.setEncoding('utf8');
    events = child;
    return {
      onData: (l) => child.stdout.on('data', l),
      onEnd: (l) => child.on('close', () => l('cut')),
      stop: () => child.kill(),
    };
  },
});
const store = new Store(log);
const transitions = [];
store.on('transition', (t) => transitions.push(t));
let seeds = 0;
client.on('seed', () => seeds++);
wireClientToStore(client, store);
const controls = new PadControls(client, store, DEFAULT_CONFIG.controls, log, () => {});
const key = (name, pressed) => controls.handle({ kind: 'key', key: name, pressed });
const press = (name) => {
  key(name, true);
  key(name, false);
};

const slot = (address) => store.view().findIndex((s) => s.paneId === address);
const status = (address) => store.view()[slot(address)]?.status ?? null;
const focused = () => client.currentPaneId();

let made = 0;
let space;
async function openAgent(state) {
  const control = join(dir, `agent-${++made}`);
  writeFileSync(control, state);
  const argv = [process.execPath, AGENT, control];
  const args = { name: `agent ${made}`, argv, focus: false };
  const r = space ? act('tab.new', { ...args, space }) : act('space.new', { ...args, tab: args.name, name: 'pad test', folder: dir });
  space ??= r.space;
  assert.ok(r.terminal, `no terminal in ${JSON.stringify(r)}`);
  return {
    address: r.terminal,
    tab: r.tab,
    say: (s) => writeFileSync(control, s),
    typed: () => (existsSync(`${control}.typed`) ? readFileSync(`${control}.typed`, 'utf8') : ''),
  };
}

try {
  await client.start();
  await until('the first snapshot', () => seeds === 1);

  console.log('\nExisting agents');
  await check('every key matches what the Herdr app shows', async () => {
    const shown = new Map();
    for (const s of app('ls').spaces)
      for (const t of s.tabs) for (const x of t.terminals) if (x.status) shown.set(x.terminal, x.status);
    const keys = store.view().filter((s) => s.paneId);
    for (const s of keys) assert.equal(s.status, shown.get(s.paneId), s.paneId);
    return `${keys.length} keys, ${shown.size} agents`;
  });

  console.log('\nOne agent through its life');
  const a = await openAgent('working');
  await check('a new tab gets a key', async () => `${await until('key', () => status(a.address) === 'working')} ms`);
  for (const state of ['blocked', 'working']) {
    await check(`-> ${state}`, async () => {
      a.say(state);
      return `${await until(state, () => status(a.address) === state)} ms`;
    });
  }
  await check('-> error reads as needing you', async () => {
    a.say('error');
    await until('blocked', () => status(a.address) === 'blocked');
  });
  await check('finishing goes straight to done, with no flash of idle', async () => {
    a.say('working');
    await until('working', () => status(a.address) === 'working');
    transitions.length = 0;
    a.say('idle');
    await until('done', () => transitions.some((t) => t.paneId === a.address));
    await sleep(200);
    assert.deepEqual(transitions.filter((t) => t.paneId === a.address).map((t) => t.to), ['done']);
  });

  console.log('\nMore agents than keys');
  const crowd = [];
  for (let i = 0; i < 7; i++) crowd.push(await openAgent('blocked'));
  await check('six blocked agents fill all six keys', async () => {
    await until('six blocked', () => store.view().every((s) => s.status === 'blocked'));
  });
  await check('an agent that keeps its key does not move when others change', async () => {
    const was = store.view().map((s) => s.paneId);
    const leaver = crowd.find((c) => slot(c.address) === 2) ?? crowd.find((c) => slot(c.address) >= 0);
    const at = slot(leaver.address);
    leaver.say('working');
    await until('replaced', () => slot(leaver.address) < 0);
    const now = store.view().map((s) => s.paneId);
    was.forEach((id, i) => { if (i !== at) assert.equal(now[i], id, `slot ${i}`); });
  });

  console.log('\nPad controls');
  const target = crowd.find((c) => slot(c.address) >= 0);
  await check('an agent key jumps to that agent', async () => {
    press(`AG0${slot(target.address)}`);
    return `${await until('focus', async () => (await focused()) === target.address)} ms`;
  });
  await check('Esc and Enter keys type at the focused agent', async () => {
    press('ACT07');
    await until('esc', () => target.typed().includes('1b'));
    press('ACT12');
    await until('enter', () => target.typed().includes('0d'));
  });
  await check('holding the last agent key shows the cheat sheet, a tap jumps', async () => {
    const shown = () => app('status').overlays.includes('creator-micro');
    const start = await focused();
    key('AG05', true);
    await until('sheet', shown);
    key('AG05', false);
    await until('closed', () => !shown());
    assert.equal(await focused(), start, 'a hold must not jump');
    const { paneId } = store.view()[5];
    press('AG05');
    await until('focus', async () => (await focused()) === paneId);
    press(`AG0${slot(target.address)}`);
    await until('back', async () => (await focused()) === target.address);
  });
  await check('next and previous tab', async () => {
    const start = app('status').tab;
    press('ACT09');
    await until('next', () => app('status').tab !== start);
    press('ACT08');
    await until('back', () => app('status').tab === start);
  });
  await check('the attention key goes to an agent that needs you or has finished', async () => {
    const waiting = new Set(
      client.world.agents().filter((x) => ['blocked', 'done'].includes(x.agent_status)).map((x) => x.pane_id),
    );
    const from = await focused();
    press('ACT06');
    let to;
    await until('another agent', async () => (to = await focused()) && to !== from);
    assert.ok(waiting.has(to), `${to} was not waiting`);
  });
  await check('the dial moves between spaces', async () => {
    const start = app('status').space;
    controls.handle({ kind: 'dial', action: 'counterclockwise' });
    await until('next space', () => app('status').space !== start);
    controls.handle({ kind: 'dial', action: 'clockwise' });
    await until('back', () => app('status').space === start);
  });
  await check('text is submitted to an agent', async () => {
    target.say('idle');
    await until('not blocked', () => client.world.agents().find((x) => x.pane_id === target.address)?.agent_status !== 'blocked');
    await client.submitToPane(target.address, '--hello');
    await until('typed', () => target.typed().includes(Buffer.from('--hello').toString('hex')));
  });

  console.log('\nGoing away');
  await check('an agent that exits gives up its key', async () => {
    const c = crowd.find((x) => slot(x.address) >= 0);
    c.say('exit');
    return `${await until('gone', () => slot(c.address) < 0)} ms`;
  });
  await check('a closed tab gives up its key', async () => {
    const c = crowd.find((x) => slot(x.address) >= 0);
    act('tab.close', { id: c.tab, confirmed: true });
    return `${await until('gone', () => slot(c.address) < 0)} ms`;
  });
  await check('losing the event stream shows idle, then recovers', async () => {
    events.kill();
    await until('idle', () => store.view().every((s) => !s.status || s.status === 'idle'));
    return `back after ${await until('reseeded', () => seeds === 2 && store.view().some((s) => s.status === 'blocked'))} ms`;
  });

  if (machine) {
    console.log(`\nOn ${machine}`);
    await check('a remote agent gets a key, follows its state, and leaves', async () => {
      const osc = (s) => `printf '\\033]7501;state=${s}:app=pad-test\\033\\\\'; sleep 2`;
      const r = hc('run', '--bg', '--json', '--no-notify', '--on', machine, '--name', 'pad-e2e', '--', 'sh', '-c', `${osc('blocked')}; ${osc('working')}; ${osc('blocked')}`);
      const address = r.address.includes('/') ? r.address : `${machine}/${r.address}`;
      const agent = () => client.world.agents().find((x) => x.pane_id === address)?.agent_status;
      await until('blocked', () => agent() === 'blocked');
      await until('blocked again', () => agent() !== 'blocked');
      await until('blocked last', () => agent() === 'blocked');
      await until('gone', () => agent() === undefined);
      hc('rm', '--json', address);
      return address;
    });
  }
} catch (error) {
  failed++;
  console.log(`  FAIL  ${error.stack}`);
} finally {
  if (space) act('space.close', { id: space, confirmed: true });
  if (before.tab) act('tab.select', { id: before.tab });
  client.stop();
  await sleep(300);
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (warnings.length) console.log(`warnings:\n  ${warnings.join('\n  ')}`);
process.exit(failed ? 1 : 0);
