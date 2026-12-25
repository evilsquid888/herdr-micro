import type { ControlConfig, DialMode } from '../config.js';
import type { HerdrClient } from '../herdr/client.js';
import { type AgentInfo, Key } from '../herdr/rpc.js';
import { type Logger, reason } from '../log.js';
import type { Store } from '../state/store.js';
import { ArrowStick } from './joystick.js';
import type { PadInput } from './protocol.js';

/** Agent navigation order: the agent most in need of a human comes first. */
const ATTENTION: Record<string, number> = { blocked: 4, done: 3, working: 2, idle: 1 };

/** Longer than a tap, shorter than a wait. */
const HOLD_MS = 400;

/** Turns pad input into herdr commands. Every action is best-effort. */
export class PadControls {
  private mode: DialMode;
  /** Navigation owns the stick by default; the harness layer borrows it. */
  private readonly stick = new ArrowStick();
  /** Running while the cheat sheet key is down but not yet held long enough. */
  private holding: NodeJS.Timeout | null = null;
  /** Opening the sheet, while it is up. */
  private sheet: Promise<void> | null = null;

  constructor(
    private readonly client: HerdrClient,
    private readonly store: Store,
    private readonly settings: ControlConfig,
    private readonly log: Logger,
    private readonly onModeChange: (mode: DialMode) => void,
    private readonly holdMs = HOLD_MS,
    private readonly dictate: (down: boolean) => void = () => {},
  ) {
    this.mode = settings.dialModeOrder[0] ?? 'workspaces';
  }

  get dialMode(): DialMode {
    return this.mode;
  }

  /** Consumed joystick reports still update position, but never move a pane. */
  handle(input: PadInput, consumed = false): void {
    try {
      if (input.kind === 'joystick') {
        this.handleJoystick(input.angle, input.distance, consumed);
      } else if (!consumed) {
        if (input.kind === 'key') this.handleKey(input.key, input.pressed);
        else this.handleDial(input.action);
      }
    } catch (error) {
      this.log.warn('pad control failed', { reason: reason(error) });
    }
  }

  private handleKey(key: string, pressed: boolean): void {
    if (this.settings.buttons[key] === 'dictate') this.dictate(pressed);
    else if (key === this.settings.cheatSheetKey) this.handleHold(key, pressed);
    else if (pressed) this.press(key);
  }

  /**
   * Held, the key shows the cheat sheet until it is let go. Tapped, it does its
   * usual job, on release because only then is it known to be a tap.
   */
  private handleHold(key: string, pressed: boolean): void {
    if (pressed) {
      if (this.holding) clearTimeout(this.holding);
      this.holding = setTimeout(() => {
        this.holding = null;
        this.sheet = this.run('cheat sheet', this.client.showCheatSheet(true));
      }, this.holdMs);
      return;
    }

    if (this.holding) {
      clearTimeout(this.holding);
      this.holding = null;
      this.press(key);
    } else if (this.sheet) {
      // After the open, or a quick release would leave the sheet up.
      const opened = this.sheet;
      this.sheet = null;
      void this.run(
        'close cheat sheet',
        opened.then(() => this.client.showCheatSheet(false)),
      );
    }
  }

  /** The six agent keys are fixed; the rest are whatever the config binds. */
  private press(key: string): void {
    const agentKey = /^AG0([0-5])$/.exec(key);
    if (agentKey) {
      const slot = Number(agentKey[1]);
      const agent = this.store.agentForSlot(slot);
      if (agent) void this.run('agent.focus', this.client.focusAgent(agent.paneId));
      return;
    }

    switch (this.settings.buttons[key] ?? 'none') {
      case 'attention':
        void this.run('jump to the neediest agent', this.focusNeediest());
        break;
      case 'escape':
        void this.run('send escape', this.client.sendKeysToFocusedPane([Key.escape]));
        break;
      case 'tab-prev':
        void this.run('previous tab', this.client.stepTab(-1));
        break;
      case 'tab-next':
        void this.run('next tab', this.client.stepTab(1));
        break;
      case 'enter':
        void this.run('send enter', this.client.sendKeysToFocusedPane([Key.enter]));
        break;
      case 'cheat-sheet':
        void this.run('cheat sheet', this.client.toggleCheatSheet());
        break;
      // Held rather than pressed; see handleKey.
      case 'dictate':
      case 'none':
        break;
    }
  }

  /** Clicking cycles the mode; turning navigates within whichever is active. */
  private handleDial(action: 'clockwise' | 'counterclockwise' | 'click'): void {
    if (action === 'click') {
      const order = this.settings.dialModeOrder;
      const index = order.indexOf(this.mode);

      this.mode = order[(index + 1) % order.length] ?? 'workspaces';

      this.onModeChange(this.mode);
      this.log.info('dial mode changed', { mode: this.mode });
      return;
    }

    // Clockwise steps backwards through the lists, matching the pad's legend.
    const step = action === 'clockwise' ? -1 : 1;

    switch (this.mode) {
      case 'workspaces':
        void this.run('workspace navigation', this.client.stepSpace(step));
        break;
      case 'agents':
        void this.run('agent navigation', this.stepAgent(step));
        break;
      // The harness layer scrolls the focused pane with its own dial turns and
      // consumes them, so one never reaches here through `harnessSurface`.
      // Named anyway, so the exhaustive check below stays a compile error for a
      // mode nobody handled rather than for this one.
      case 'harness':
        break;
      default: {
        // A new DialMode is a compile error here rather than a dial that turns
        // and quietly does the last branch's job.
        const unhandled: never = this.mode;
        this.log.warn('dial mode has no turn behaviour', { mode: unhandled });
      }
    }
  }

  /**
   * The stick streams a continuous position, so this fires once per sector
   * entered: holding it in one direction moves one pane, not hundreds.
   */
  private handleJoystick(angle: number, distance: number, consumed: boolean): void {
    // Read first and act second: a consumed report still has to move the
    // stick's position, or handing it back would replay a direction already
    // held. `true` because this is the reader the stick belongs to by default.
    const direction = this.stick.read(angle, distance, true);
    if (consumed || !direction) return;
    if (this.settings.joystick[direction] !== 'pane') return;

    this.log.info('joystick pane focus requested', { angle, distance, direction });
    void this.run('pane navigation', this.client.focusPaneDirection(direction));
  }

  /**
   * Ordered by how much attention the agent needs, so one turn from anywhere
   * reaches whatever is blocked. Ties break on most-recently-changed.
   */
  private async stepAgent(step: -1 | 1): Promise<void> {
    const ordered = byAttention(await this.client.agentList());
    if (ordered.length === 0) return;

    // Focused pane not in the list means the user is somewhere else entirely,
    // so the first turn lands on the neediest agent rather than stepping.
    const current = ordered.findIndex((agent) => agent.focused);

    const next = current < 0 ? ordered[0] : cycle(ordered, current, step);
    if (next) await this.client.focusAgent(next.pane_id);
  }

  /**
   * Straight to whatever needs a person, or has finished and not been read.
   * Pressed again it moves on to the next such agent, so it never gets stuck
   * on one that is still waiting.
   */
  private async focusNeediest(): Promise<void> {
    const waiting = byAttention(await this.client.agentList()).filter(
      (agent) => agent.agent_status === 'blocked' || agent.agent_status === 'done',
    );
    const current = waiting.findIndex((agent) => agent.focused);
    const next = current < 0 ? waiting[0] : cycle(waiting, current, 1);
    if (next) await this.client.focusAgent(next.pane_id);
  }

  /** A failed command is logged and dropped: the pad must never throw at herdr. */
  private async run(label: string, operation: Promise<void>): Promise<void> {
    try {
      await operation;
    } catch (error) {
      this.log.warn(`${label} failed`, { reason: reason(error) });
    }
  }
}

/** Neediest first; ties break on most recently changed. */
function byAttention(agents: AgentInfo[]): AgentInfo[] {
  return [...agents].sort(
    (a, b) =>
      (ATTENTION[b.agent_status] ?? 0) - (ATTENTION[a.agent_status] ?? 0) ||
      (b.state_change_seq ?? 0) - (a.state_change_seq ?? 0),
  );
}

/** Step through `items`, wrapping at both ends. */
function cycle<T>(items: T[], current: number, step: -1 | 1): T | undefined {
  if (items.length === 0) return undefined;
  return items[(current + step + items.length) % items.length];
}
