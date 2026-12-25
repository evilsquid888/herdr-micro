import type { EventSource } from '../herdr/client.js';
import { HerdrClient } from '../herdr/client.js';
import type { Logger } from '../log.js';

/** One terminal as herdr-core describes it, live and reporting unless told otherwise. */
export function terminal(
  address: string,
  state: string | null,
  extra: { app?: string; labels?: Record<string, string>; [key: string]: unknown } = {},
): Record<string, unknown> {
  const { app = 'claude-code', labels = {}, ...rest } = extra;
  return {
    address,
    state: 'live',
    status: state === null ? null : { state, app },
    status_ms: 1,
    records: {},
    reported: state !== null,
    turn: 0,
    parent: null,
    labels: { 'herdr.space': 'sp1', 'herdr.tab': `tb-${address}`, where: 'api / 1', ...labels },
    ...rest,
  };
}

export type Call = { method: string; params: unknown };

export type FakeHerdr = {
  client: HerdrClient;
  /** Everything asked of the two programs except the `status`/`ls` lookups. */
  calls: Call[];
  /** How often the app was asked what is focused. */
  lookups: number;
  focused: string | null;
  /** Whether the cheat sheet is up. */
  sheet: boolean;
  /** Make a command fail the way the program would. */
  failing: Set<string>;
  /** `hc events` processes opened so far; the last is the live one. */
  streams: Array<{ stopped: boolean; send(text: string): void; end(why: string): void }>;
  snapshot(terminals: Array<Record<string, unknown>>, seq?: number): void;
  event(seq: number, type: string, terminal: string, data: unknown): void;
};

/** A real HerdrClient over stand-ins for `hc` and `herdr-app`. */
export function fakeHerdr(log: Logger, opts: Record<string, number | boolean> = {}): FakeHerdr {
  const fake: FakeHerdr = {
    calls: [],
    lookups: 0,
    focused: null,
    sheet: false,
    failing: new Set(),
    streams: [],
    snapshot: (terminals, seq = 1) =>
      fake.streams.at(-1)?.send(`${JSON.stringify({ channel: null, seq, terminals })}\n`),
    event: (seq, type, address, data) =>
      fake.streams
        .at(-1)
        ?.send(
          `${JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { seq, type, terminal: address, data } })}\n`,
        ),
    client: new HerdrClient(log, {
      programs: { hc: 'hc', app: 'herdr-app' },
      settleMs: 1,
      raiseWindow: false,
      ...opts,
      run: async (file, args) => answer(fake, file, args),
      openEvents: () => open(fake),
    }),
  };
  return fake;
}

async function answer(fake: FakeHerdr, file: string, args: string[]): Promise<string> {
  if (file === 'herdr-app' && args[0] === 'status') {
    fake.lookups++;
    return JSON.stringify({
      focused_pane: fake.focused && `pane-${fake.focused}`,
      overlays: fake.sheet ? ['creator-micro'] : [],
    });
  }
  if (file === 'herdr-app' && args[0] === 'ls') {
    const terminals = fake.focused
      ? [{ terminal: fake.focused, pane: `pane-${fake.focused}` }]
      : [{ terminal: 'other', pane: 'pane-other' }];
    return JSON.stringify({ spaces: [{ tabs: [{ terminals }] }] });
  }

  const call: Call =
    file === 'hc'
      ? { method: `hc ${args[0]}`, params: args.slice(1) }
      : { method: args[1] ?? 'raise', params: args[2] ? JSON.parse(args[2]) : null };
  fake.calls.push(call);
  if (fake.failing.has(call.method)) throw new Error(`no ${call.method}`);
  if (call.method === 'mod.open') fake.sheet = !fake.sheet;
  return '{}';
}

function open(fake: FakeHerdr): EventSource {
  let onData: (chunk: string) => void = () => {};
  let onEnd: (why: string) => void = () => {};
  const stream = {
    stopped: false,
    send: (text: string) => onData(text),
    end: (why: string) => onEnd(why),
  };
  fake.streams.push(stream);
  return {
    onData: (listener) => {
      onData = listener;
    },
    onEnd: (listener) => {
      onEnd = listener;
    },
    stop: () => {
      stream.stopped = true;
    },
  };
}
