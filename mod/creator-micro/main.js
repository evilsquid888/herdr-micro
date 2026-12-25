// What every key on the Creator Micro does right now, laid out like the pad.
// The bridge writes pad.json; agent status is Herdr's own, so it is always live.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, closeOverlay, home, props, readTextFile, run, theme } from "herdr";

/** The bridge rewrites the file every 10 s, so an older one means it stopped. */
const STALE_MS = 25_000;

const ACTIONS = {
  attention: ["Who's waiting", "jump to them"],
  escape: ["Esc", "to this agent"],
  "tab-prev": ["Previous tab", ""],
  "tab-next": ["Next tab", ""],
  enter: ["Enter", "to this agent"],
  "cheat-sheet": ["This sheet", "open or close"],
  none: ["", ""],
};

const MODES = {
  workspaces: ["Spaces", "move between panes"],
  agents: ["Agents", "move between panes"],
  harness: ["Scroll", "arrow keys"],
};

const STATUS = {
  blocked: "needs you",
  working: "working",
  done: "finished",
  idle: "idle",
};

export default class CreatorMicro extends View {
  init(_props, cx) {
    this.pad = null;
    this.text = undefined;
    this.live = false;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.every(1000, (cx) => this.load(cx));
    this.load(cx);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${home()}/.local/state/herdr-micro/pad.json`).catch(() => null);
      let pad = this.pad;
      if (text !== this.text) {
        try {
          pad = JSON.parse(text);
        } catch {
          // Caught halfway through a write; the next look gets it whole.
        }
      }
      const live = !!pad && Date.now() - pad.at < STALE_MS;
      if (text === this.text && live === this.live) return;
      Object.assign(this, { text, pad, live });
      cx.notify();
    });
  }

  close_() {
    closeOverlay(props().overlay);
  }

  key(id, title, note, t) {
    return v_flex()
      .id(id)
      .flex_1()
      .min_w(0)
      .h(78)
      .p(10)
      .gap(3)
      .rounded(10)
      .border_1()
      .border_color(t.border)
      .bg(t.surface)
      .child(div().text_size(12.5).font_semibold().truncate().text_color(t.foreground).child(title))
      .child(div().text_size(11).truncate().text_color(t.dim).child(note));
  }

  agentKey(slot, t) {
    const address = this.live ? this.pad.keys?.[slot] : null;
    const agent = address && agents().find((a) => a.address === address);
    if (!agent) return this.key(`agent-${slot}`, "—", "no agent", t);

    // The colour on the key, not the theme's: there amber can mean working.
    const color = agent.status === "idle" ? t.dim : (this.pad.colors?.[agent.status] ?? t.dim);
    return this.key(`agent-${slot}`, agent.title || agent.space_name, agent.space_name, t)
      .border_color(agent.status === "idle" ? t.border : color)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        run("agent.focus", { terminal: address });
        this.close_();
      })
      .child(
        h_flex()
          .gap(5)
          .items_center()
          .child(div().size(8).rounded(4).bg(color))
          .child(div().text_size(11).text_color(t.muted).child(STATUS[agent.status] ?? agent.status)),
      );
  }

  render(_cx) {
    const t = theme();
    const pad = this.pad;
    const [turn, tilt] = MODES[pad?.mode] ?? MODES.workspaces;
    const action = (name) => {
      const [title, note] = ACTIONS[pad?.buttons?.[name] ?? "none"] ?? ["", ""];
      return this.key(name, title, note, t);
    };
    const held = pad?.cheatSheetKey === "AG05";
    const hold = held ? "Hold the last agent key to see this." : "Click an agent to go to it.";
    const row = (...keys) => h_flex().gap(10).children(keys);

    return v_flex()
      .id("creator-micro")
      .track_focus(this.handle)
      .on_key_down((e) => {
        if (e.key === "escape") this.close_();
      })
      .size_full()
      .p(18)
      .gap(10)
      .bg(t.popover)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Creator Micro"))
          .child(
            div()
              .id("close")
              .px(6)
              .py(2)
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click(() => this.close_())
              .child("Esc"),
          ),
      )
      .child(
        row(
          this.key("dial", `Dial: ${turn}`, "press for next mode", t).border_color(pad?.glow ?? t.border),
          this.agentKey(1, t),
          this.agentKey(0, t),
          this.key("stick", "Joystick", tilt, t),
        ),
      )
      .child(row(...[2, 3, 4, 5].map((slot) => this.agentKey(slot, t))))
      .child(row(...["ACT06", "ACT07", "ACT08", "ACT09"].map(action)))
      .child(
        row(
          this.key("ACT10", "Dictate", "your own shortcut", t),
          this.key("ACT11", "Esc", "to any app", t),
          action("ACT12"),
        ),
      )
      .child(
        div()
          .text_size(11.5)
          .text_color(this.live ? t.dim : t.blocked)
          .child(
            this.live
              ? `Dial glow: green spaces, blue agents, orange scroll. ${hold}`
              : "The pad bridge is not running. Start it with: npm start",
          ),
      );
  }
}
