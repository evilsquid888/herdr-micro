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

## The harness layer

One way in: click the dial round to `harness`. It is a mode you sit in for a
stretch of work against one agent, and its contents come from the *harness*
running in the focused pane -- Claude Code, pi, omp. The first layer is about
navigation, and every control in it is a herdr operation, so it works the same
everywhere. This one acts on the agent itself, and those controls differ per
harness in mechanism rather than only in vocabulary: a thinking level is text
prepended to a prompt, `/clear` is a command that applies on Enter, and
`/model` opens a list that then has to be driven. So each harness supplies its
own glue against a shared interface, in `src/harness/`.

Today exactly one control ships, for Claude Code:

| Key | Control |
| --- | --- |
| `ACT08` | Open the full model picker (`/model`) |

Inside the layer the joystick is the four arrow keys, `ACT12` sends Enter, and
the dial pages the focused pane. All three go to the agent, not to herdr, so a
list can be driven and committed and its output read without leaving the mode.

Scrolling used to be a dial mode of its own, which meant leaving the agent you
were working with in order to read what it had just written. It is not a
per-harness control -- paging a terminal is the same operation whatever is
running in it -- so it sits beside the stick and Enter rather than in a
harness's own list. What the dial turn used to do here, stepping agents to
re-aim the layer, is what `AG00`-`AG05` and the tab keys are for.

Those three plus whatever the harness binds are the whole claim. Everything
else keeps its meaning: the dial click still cycles modes, and
`ACT06`/`ACT07`/`ACT09` still jump to who needs you, send Esc and change tab. A mode
you sit in has no business killing the rest of the pad for as long as it is
selected.

There was briefly a second way in -- holding `ACT10` or `ACT11` for a single
action without leaving the dial where it was. It cost more state than
everything else in the layer put together: the wide keycap has two switches
under it, so the layer had to track which were down, whether a cap still down
from cancelling a picker was asking for the layer or merely resting on it, and
whether a control press whose round trip lost the race to the release still
counted. One door removed all of it. `ACT10` and `ACT11` are reserved for
dictation instead.

`AG00`-`AG05` keep their normal meaning inside the layer: they still focus
their agent, and the ring follows onto whatever harness that agent runs. The
layer acts on the *focused* agent, so swallowing them would leave it impossible
to re-aim. Their key LEDs go on showing agent status throughout -- the layer
never touches them.

A harness with no glue -- anything but Claude Code for now -- opens an inert
layer where every key declines, rather than borrowing another harness's
commands and typing them at something that does not speak them.

The ring says which harness the keys are about to drive: **orange** for Claude
Code, the configured `active` colour for an unrecognised one, and **red** while
a picker is open, because that is the one state that captures every key on the
pad.

### The picker

The model picker runs `/model`, matching Claude Code's slash command rather
than its model-switch shortcut. It is an interactive list, so once it is open
the pad drives it: the dial moves the highlight, clicking commits -- as does a
key bound to `enter` -- and a key bound to `escape` cancels.

The dial turn is the one control that means two things. While a list is up it
moves the highlight; the rest of the time it pages the pane. A list is the only
thing on screen worth stepping through, and there is nothing to scroll behind
it, so the two never want the dial at once.

The joystick and Enter work anywhere in the layer, not just while a list is up,
which is wider than the picker on purpose. The dial has one axis and a list can
want two -- Claude Code puts the effort setting on left and right -- and
committing one screen can put up another, by which time the pad has already
left picker state. A push is one key press rather than one per report, so
holding the stick moves a row and not a hundred; it re-reads from rest each
time the stick changes hands, so a stick already leaning does not count until
it moves. Enter goes out on the same queue as the arrows, so it cannot overtake
the one that chose the row. `[controls.joystick]` says where a *pane* push
should go and has nothing to say in here: a direction switched off there is
still an arrow key.

A picker holds the pad until you end it. There are four ways out, and two of
them cannot be configured away: the dial click commits and an agent key
abandons it on the way past, while the keys bound to `enter` and `escape`
commit and cancel. The focus moving by any other route ends it too -- from the
keyboard, or from the mouse -- because the
bridge watches the app's focus while the layer is up.

While a picker is open it swallows every key except the agent keys, the two it
drives the list with, and the stick. That is not tidiness: `ACT07` would
otherwise reach the navigation layer, send `Esc`, close the list on screen, and
leave the pad driving a picker that was no longer there. An agent key is the
one thing that does get through, and it abandons the picker on the way past:
the layer acts on the *focused* agent, and a list in a pane you have just left
is not one the pad should still be steering.

**There is no timeout.** A picker waits for you, because every way out of one is
a single key already under a finger -- commit, cancel, or an agent key on the
way past -- and a list being read is not an abandoned one. Expiring underneath a
list still on screen would hand the dial back to workspace navigation without
saying so. Cancel from the keyboard instead of the pad and the pad is left
driving a picker that has gone: any of the ways out clears it, and since the
dial click is one of them, clicking round to another mode ends the picker on
the first click and changes mode on the one after.

Two things the layer does not do. It never verifies that the picker actually
opened -- it assumes. And it
does not light the keys with the layer's legend, so the agent keys go on showing
agent status while it is held; whether the pad's `v.oai.thstatus` ids even
address the `ACT` keys is untested.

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
