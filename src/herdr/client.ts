import { type ChildProcess, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

import type { Direction } from '../config.js';
import { findPrograms, type Programs, type Runner, run } from '../hc/commands.js';
import { HcWorld } from '../hc/world.js';
import { asArray, isRecord, str } from '../json.js';
import { type Logger, reason } from '../log.js';
import type { AgentInfo, WorkspaceInfo } from './rpc.js';

/** The slice of a child process the event stream needs, so tests can stand in. */
export type EventSource = {
  onData(listener: (chunk: string) => void): void;
  onEnd(listener: (why: string) => void): void;
  stop(): void;
};

export type ClientOptions = {
  programs?: Programs;
  run?: Runner;
  openEvents?: (hc: string) => EventSource;
  /** Bring the Herdr window forward when an agent key is pressed. */
  raiseWindow?: boolean;
  settleMs?: number;
  silenceMs?: number;
  backoffMinMs?: number;
  backoffMaxMs?: number;
  focusPollMs?: number;
};

const DEFAULTS = {
  raiseWindow: true,
  /**
   * A turn ends as two events, `status` and then `turn`, and only the second
   * says the agent is done rather than idle. Waiting this long before telling
   * anyone keeps a finishing agent from flashing idle on its way to done.
   */
  settleMs: 40,
  /** core sends a heartbeat every 15 s, so three missed ones is a dead stream. */
  silenceMs: 50_000,
  backoffMinMs: 500,
  backoffMaxMs: 15_000,
  focusPollMs: 750,
};

export type HerdrClientEvents = {
  /** First state after every (re)connect. A rebuild, not a set of changes. */
  seed: (agents: AgentInfo[], workspaces: WorkspaceInfo[]) => void;
  agents: (list: AgentInfo[]) => void;
  workspaces: (list: WorkspaceInfo[]) => void;
  /** The focused terminal changed. Only while `watchFocus` is on. */
  focus: () => void;
  disconnected: (reason: string) => void;
};

export declare interface HerdrClient {
  on<K extends keyof HerdrClientEvents>(e: K, l: HerdrClientEvents[K]): this;
  emit<K extends keyof HerdrClientEvents>(e: K, ...a: Parameters<HerdrClientEvents[K]>): boolean;
}

export type HerdrClientEventSource = {
  on<K extends keyof HerdrClientEvents>(e: K, l: HerdrClientEvents[K]): unknown;
};

/**
 * Herdr, through its own two programs: `hc` for what the agents are doing and
 * for typing at them, `herdr-app` for what is on screen.
 *
 * Programs rather than core's socket, because they are the documented surface
 * and the same on Windows and macOS. One `hc events` runs for the life of the
 * bridge; everything else is a short call made when a control is used.
 */
export class HerdrClient extends EventEmitter {
  private readonly opts: Required<Omit<ClientOptions, 'programs' | 'run' | 'openEvents'>>;
  private readonly programs: Programs;
  private readonly exec: Runner;
  private readonly openEvents: (hc: string) => EventSource;

  private world = new HcWorld();
  private source: EventSource | null = null;
  private stopped = true;
  private seeded = false;
  private backoff: number;
  private retryTimer: NodeJS.Timeout | null = null;
  private settleTimer: NodeJS.Timeout | null = null;
  private silenceTimer: NodeJS.Timeout | null = null;
  private focusTimer: NodeJS.Timeout | null = null;
  private lastFocus: string | null | undefined;

  constructor(
    private readonly log: Logger,
    opts: ClientOptions = {},
  ) {
    super();
    const { programs, run: runner, openEvents, ...rest } = opts;
    this.opts = { ...DEFAULTS, ...rest };
    this.programs = programs ?? findPrograms();
    this.exec = runner ?? run;
    this.openEvents = openEvents ?? spawnEvents;
    this.backoff = this.opts.backoffMinMs;
  }

  // -- Events ---------------------------------------------------------------

  async start(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    this.log.info('using herdr programs', { ...this.programs });
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.watchFocus(false);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.closeSource();
  }

  private connect(): void {
    this.world = new HcWorld();
    this.seeded = false;

    let source: EventSource;
    try {
      source = this.openEvents(this.programs.hc);
    } catch (error) {
      this.lose(reason(error));
      return;
    }
    this.source = source;

    let text = '';
    source.onData((chunk) => {
      if (this.source !== source) return;
      this.watchSilence();
      const lines = (text + chunk).split('\n');
      text = lines.pop() ?? '';
      for (const line of lines) this.take(line);
    });
    source.onEnd((why) => {
      if (this.source === source) this.lose(why);
    });
    this.watchSilence();
  }

  private take(line: string): void {
    if (!line.trim()) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.log.warn('unreadable line from hc events', { chars: line.length });
      return;
    }

    const applied = this.world.apply(message);
    if (applied === 'ignored') return;
    if (applied === 'snapshot') this.backoff = this.opts.backoffMinMs;

    this.settleTimer ??= setTimeout(() => {
      this.settleTimer = null;
      this.publish();
    }, this.opts.settleMs);
  }

  private publish(): void {
    const agents = this.world.agents();
    const workspaces = this.world.workspaces();

    if (this.seeded) {
      this.emit('workspaces', workspaces);
      this.emit('agents', agents);
      return;
    }
    this.seeded = true;
    this.log.info('herdr connected', { agents: agents.length });
    this.emit('seed', agents, workspaces);
  }

  private watchSilence(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(
      () => this.lose('no heartbeat from herdr-core'),
      this.opts.silenceMs,
    );
    this.silenceTimer.unref?.();
  }

  private lose(why: string): void {
    this.closeSource();
    if (this.stopped) return;

    this.log.warn('herdr events lost', { reason: why, retryInMs: this.backoff });
    this.emit('disconnected', why);
    // Not unref'd: while Herdr is away this timer is all that keeps us running.
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, this.backoff);
    this.backoff = Math.min(this.backoff * 2, this.opts.backoffMaxMs);
  }

  private closeSource(): void {
    for (const t of [this.settleTimer, this.silenceTimer]) if (t) clearTimeout(t);
    this.settleTimer = null;
    this.silenceTimer = null;
    const source = this.source;
    this.source = null;
    source?.stop();
  }

  // -- What is on screen ----------------------------------------------------

  async agentList(): Promise<AgentInfo[]> {
    return this.world.agents(await this.currentPaneId());
  }

  /** The terminal in the app's focused pane. */
  async currentPaneId(): Promise<string | null> {
    // Two calls: `status` names the pane, and only `ls` says what is in it.
    const [status, ls] = await Promise.all([this.app('status'), this.app('ls')]);
    const pane = isRecord(status) ? str(status.focused_pane) : undefined;
    if (!pane || !isRecord(ls)) return null;

    for (const space of asArray(ls.spaces)) {
      for (const tab of isRecord(space) ? asArray(space.tabs) : []) {
        for (const t of isRecord(tab) ? asArray(tab.terminals) : []) {
          if (isRecord(t) && t.pane === pane) return str(t.terminal) ?? null;
        }
      }
    }
    return null;
  }

  /**
   * Report focus changes while on. The app has no focus event, so this asks,
   * and only the harness layer needs to know: it is on while that layer is.
   */
  watchFocus(on: boolean): void {
    if (on === (this.focusTimer !== null)) return;
    if (!on) {
      if (this.focusTimer) clearInterval(this.focusTimer);
      this.focusTimer = null;
      return;
    }

    this.lastFocus = undefined;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking) return;
      asking = true;
      try {
        const now = await this.currentPaneId();
        if (this.focusTimer !== timer) return;
        const moved = this.lastFocus !== undefined && now !== this.lastFocus;
        this.lastFocus = now;
        if (moved) this.emit('focus');
      } catch {
        // The app is closed. A press will say so; a poll need not repeat it.
      } finally {
        asking = false;
      }
    }, this.opts.focusPollMs);
    timer.unref?.();
    this.focusTimer = timer;
  }

  // -- Commands -------------------------------------------------------------

  async focusAgent(address: string): Promise<void> {
    await this.do('agent.focus', { terminal: address });
    // With no arguments the app raises the window that is already open.
    if (this.opts.raiseWindow) await this.exec(this.programs.app, []);
  }

  stepSpace(step: -1 | 1): Promise<void> {
    return this.do(step > 0 ? 'space.next' : 'space.prev');
  }

  stepTab(step: -1 | 1): Promise<void> {
    return this.do(step > 0 ? 'tab.next' : 'tab.prev');
  }

  /** Needs the mod from `npm run install-mod`; the app says so if it is missing. */
  async toggleCheatSheet(): Promise<void> {
    await this.do('mod.open', { name: 'creator-micro' });
  }

  /**
   * The app can only toggle a mod: `overlay.close` wants an id it never tells
   * us, and says ok to a wrong one. So look first.
   */
  async showCheatSheet(show: boolean): Promise<void> {
    const status: unknown = JSON.parse(await this.exec(this.programs.app, ['status']));
    const shown = isRecord(status) && asArray(status.overlays).includes('creator-micro');
    if (shown !== show) await this.toggleCheatSheet();
    if (show && this.opts.raiseWindow) await this.exec(this.programs.app, []);
  }

  focusPaneDirection(direction: Direction): Promise<void> {
    return this.do('pane.go', { direction });
  }

  async sendKeysToPane(address: string, keys: string[]): Promise<void> {
    await this.exec(this.programs.hc, ['keys', '--json', '--', address, ...keys]);
  }

  async sendKeysToFocusedPane(keys: string[]): Promise<void> {
    const address = await this.currentPaneId();
    if (address) await this.sendKeysToPane(address, keys);
  }

  /** Paste a line and press Enter. core refuses if the agent is blocked. */
  async submitToPane(address: string, text: string): Promise<void> {
    await this.exec(this.programs.hc, ['send', '--json', '--', address, text]);
  }

  private async do(command: string, args: Record<string, string> = {}): Promise<void> {
    await this.exec(this.programs.app, ['do', command, JSON.stringify(args)]);
  }

  private async app(what: 'status' | 'ls'): Promise<unknown> {
    return JSON.parse(await this.exec(this.programs.app, [what]));
  }
}

function spawnEvents(hc: string): EventSource {
  const child: ChildProcess = spawn(hc, ['events', '--json'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout?.setEncoding('utf8');
  let said = '';
  child.stderr?.setEncoding('utf8').on('data', (text: string) => {
    said = (said + text).slice(-500);
  });

  return {
    onData: (listener) => void child.stdout?.on('data', listener),
    onEnd: (listener) => {
      // Either may come first, or alone; the client ignores the second.
      child.on('error', (error) => listener(error.message));
      child.on('close', (code) => listener(said.trim() || `hc events exited (${code})`));
    },
    stop: () => void child.kill(),
  };
}
