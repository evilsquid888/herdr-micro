# herdr-micro for herdr-core

Agent status lights and controls for the [Herdr](https://herdr.dev) desktop app
on a Work Louder Creator Micro 2 Pro.

A fork of [jkirkpatrick24/herdr-micro](https://github.com/jkirkpatrick24/herdr-micro),
which does this for the original terminal Herdr. This one speaks to herdr-core
(`hc`) and the desktop app instead, so agents on every machine you have added
with `hc machine add` get a key too. Tested on Windows 11 with hc 0.1.23. macOS
should work and is not tested yet.

## Layout

```
   ┌───────┬───────┬───────┬───────┐
   │   ◎   │ AG01  │ AG00  │   ✛   │     ◎  dial      ✛  joystick
   ├───────┼───────┼───────┼───────┤
   │ AG02  │ AG03  │ AG04  │ AG05  │
   ├───────┼───────┼───────┼───────┤
   │ ACT06 │ ACT07 │ ACT08 │ ACT09 │
   ├───────┴───────┼───────┴───────┤
   │  ACT10 ACT11  │     ACT12     │
   └───────────────┴───────────────┘
```

| Key | Does |
| --- | --- |
| `AG00`-`AG05` | Show an agent's status; press to jump to it |
| `ACT06` | Jump to an agent that needs you or has finished; again for the next |
| `ACT07` | Esc |
| `ACT08` / `ACT09` | Previous / next tab |
| `ACT10` / `ACT11` | Whatever your first layer has on the wide key, such as dictation |
| `ACT12` | Enter |
| Dial | Turn to move through spaces or agents; click to change which |
| Joystick | Move between the panes of a split tab |

| Key light | Meaning |
| --- | --- |
| Amber, steady | Needs you: blocked, or stopped on an error |
| Blue, breathing | Working |
| Green, steady | Finished, and you have not looked yet |
| Dim white | Idle |
| Off | No agent |

These are the statuses the Herdr app shows, by the same rule.

With more than six agents, keys go to the ones that need you, then pinned,
working, finished and idle ones, most recent first. An agent that keeps its key
never moves to another. A sub-agent gets a key only while it needs you.

## Set up

Needs Node 22 or later, Herdr, and the pad on USB. **Close the Work Louder Input
app first**, and keep it closed while this runs: two programs driving the pad
garble each other.

```sh
npm ci --ignore-scripts
npm run build
npm run setup              # shows what would change on the pad
npm run setup -- --write   # does it
npm start
```

`setup` puts the Herdr layer on layer 2 (`--layer N` for another) and touches
nothing else. It refuses to replace a layer that has keys on it unless given
`--force`, saves a backup under `~/.local/state/herdr-micro/keymap-backups`, and
reads the result back. `npm run setup -- --restore <backup> --write` undoes it.
The pad has to be on that layer: on any other, every key stays dark while this
runs.

## Working inside one agent

Click the dial round to its third mode, `harness`, to drive the agent you are
looking at. The glow turns orange for Claude Code.

| Control | Does |
| --- | --- |
| Dial | Page up / page down |
| Joystick | Arrow keys |
| `ACT12` | Enter |

Everything else, the tab keys included, works as in the other modes. Click the
dial again to leave.

## Configuration

Optional TOML configuration lives at `~/.config/herdr-micro/config.toml`. Every
key is optional; a missing or malformed value is logged and falls back to the
default rather than rejecting the rest of the file. These are the defaults:

```toml
[colors]
idle = "#FFFFFF"
working = "#1E5AA8"
done = "#1E8A3C"
blocked = "#C87A0A"

[underglow]
brightness = 0.5

[underglow.dial]
workspaces = "#95BF47"
agents = "#2C6ECB"
harness = "#8A6A4F"

[controls]
raise_window = true
dial_mode_order = ["workspaces", "agents", "harness"]

[controls.bindings]
ACT06 = "attention"
ACT07 = "escape"
ACT08 = "tab-prev"
ACT09 = "tab-next"
ACT10 = "none"
ACT11 = "none"
ACT12 = "enter"

[controls.joystick]
up = "pane"
down = "pane"
left = "pane"
right = "pane"

[harness]
enabled = true
scroll_steps = 1

[harness.underglow]
active = "#8A6A4F"

[metrics]
enabled = true
```

- **Colours** are `#rrggbb`. There is no key for `unknown` on purpose -- it
  borrows idle's, as described under [Layout](#layout).
- **`[underglow.dial]`** is one colour per dial mode. `#000000` is off rather
  than a shade, so a mode can still be given no ring at all.
- **`[underglow] brightness`** is `0` to `1` and applies to every mode.
- **`[underglow] color`** is unset by default. Setting it holds that one colour
  in every mode and gives up the indicator, leaving nothing to show which mode
  the dial is in -- so set it only if you would rather the pad glowed one
  colour than read the dial.
- **`dial_mode_order`** is the modes to cycle through, in order, with no
  repeats. It does not have to name them all -- omitting one is how you drop a
  mode you never use. The first entry is the mode at startup.
- **`raise_window`** brings the Herdr window forward when an agent key is
  pressed.
- **Button actions**: `attention`, `escape`, `tab-prev`, `tab-next`, `enter`,
  `none`. The agent keys are fixed. `ACT10`/`ACT11` type
  whatever the pad's layer gives them, so binding them here does nothing.
- **Joystick actions**: `pane` or `none`.
- **`[harness] enabled`** turns the second layer off entirely: the layer is
  never constructed, and `harness` is dropped from `dial_mode_order` so the
  dial has no detent that does nothing. Scrolling goes with it -- it is a
  control of that layer.
- **`[harness] scroll_steps`** is pages per dial detent, 1–12. Scrolling sends
  Page Up/Page Down to the focused terminal, so what scrolls is up to the
  program in it.
- **`[harness.underglow]`** is the ring while the layer is up. `active` is the
  fallback for a harness with no colour of its own, and what shows during the
  round trip before the harness is known; a recognised harness overrides it.
  Brightness comes from `[underglow] brightness`, and a static
  `[underglow] color` still wins over all of it.

## Environment

`hc` and `herdr-app` are looked for in their install folders and then on `PATH`.
`HERDR_MICRO_HC` and `HERDR_MICRO_APP` name them outright.

## Metrics

One NDJSON line per settled transition is appended to
`~/.local/state/herdr-micro/metrics.jsonl`: pane id, label, from, to, and time
spent in the previous state. Nothing gates on it -- it exists so "how often
does an agent block, and for how long" is answerable later. Writes are
fire-and-forget, and one failure disables metrics for the rest of the run.
Set `enabled = false` under `[metrics]` to turn it off.

## How it works

- One `hc events --json` runs all the time. `src/hc/world.ts` folds it into
  agents, following herdr-core's event rules and herdr-app's `herdr.seen` label.
- `src/state/store.ts` decides who gets a key and drops repaints that change
  nothing.
- Presses run `herdr-app do ...` and `hc keys` / `hc send`. No shell is involved
  and nothing listens on the network.

## Tests

```sh
npm test                    # unit tests, nothing real needed
npm run e2e                 # against the Herdr that is running now
npm run e2e -- --machine box
```

`e2e` opens a space called "pad test" with fake agents, walks them through every
state, presses the keys in software and closes the space again. Your view jumps
around for a few seconds while it runs. It does not need the pad.

`tools/hid-probe.mjs` lists the pad's HID interfaces and listens to it.
`tools/led-probe.mjs` lights it, until the next repaint.
