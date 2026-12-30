# herdr-micro for herdr-core

Turns a Work Louder Creator Micro 2 Pro into a control pad for the
[Herdr](https://herdr.dev) desktop app: see which coding agents are working,
finished or waiting for you, and jump to them with one key.

It covers every machine Herdr is connected to, so an agent on a server gets a
key just like one on your own PC.

It also drives the Telesin Codex Micro, on its own or with the Creator Micro at
the same time.

| | Status |
| --- | --- |
| Windows 11 | Works, tested with a real pad and hc 0.1.23 |
| macOS | Should work, not tested yet |
| Linux | Unit tests only |

## What the pad does

```
   ┌───────┬───────┬───────┬───────┐
   │ dial  │ AG01  │ AG00  │ stick │
   ├───────┼───────┼───────┼───────┤
   │ AG02  │ AG03  │ AG04  │ AG05  │   agents
   ├───────┼───────┼───────┼───────┤
   │ ACT06 │ ACT07 │ ACT08 │ ACT09 │   who is waiting, Esc, previous tab, next tab
   ├───────┴┬──────┴─┬─────┴───────┤
   │ ACT10  │ ACT11  │    ACT12    │   dictation, Esc, Enter
   └────────┴────────┴─────────────┘
```

| Key | Does |
| --- | --- |
| `AG00`-`AG05` | Shows an agent's status; press to jump to it |
| `ACT06` | Jumps to an agent that needs you or has finished; press again for the next |
| `ACT07` | Esc, to the agent you are looking at in Herdr |
| `ACT08` / `ACT09` | Previous / next tab, in every dial mode |
| `ACT10` | Your dictation shortcut, copied from the same key on the pad's layer 1 |
| `ACT11` | Esc, to whatever app is in front |
| `ACT12` | Enter, to the agent you are looking at in Herdr |

### Key lights

| Light | The agent |
| --- | --- |
| Amber | Needs you: it is blocked or stopped on an error |
| Blue, breathing | Is working |
| Green | Has finished, and you have not looked yet |
| Dim white | Is idle |
| Off | No agent on this key |

With more than six agents, the ones that need you come first, then pinned,
working, finished and idle ones. An agent that keeps its key never moves to
another. A sub-agent gets a key only while it needs you.

### Dial and joystick

Press the dial down to change mode. The glow around the pad shows which one.

| Glow | Turn the dial | Tilt the joystick |
| --- | --- | --- |
| Green (`workspaces`) | Move between spaces | Move between the panes of a split tab |
| Blue (`agents`) | Move between agents | Move between the panes of a split tab |
| Orange or brown (`harness`) | Page up / page down | Arrow keys, to the agent |

## Set up

You need Node 22 or later, the Herdr app, and the pad on USB or Bluetooth.
USB is the better choice for a pad that stays on your desk (see
[Bluetooth](#bluetooth)). **Quit the Work
Louder Input app first and keep it closed**, tray icon included: it and this
would fight over the lights.

```sh
git clone https://github.com/evilsquid888/herdr-micro
cd herdr-micro
npm ci --ignore-scripts
npm run build
npm run setup              # shows what would change on the pad
npm run setup -- --write   # changes it
npm start                  # runs until you stop it
```

`setup` changes one layer, layer 2 unless you add `--layer N`. It will not
replace keys already on that layer unless you add `--force`. It saves a backup
under `~/.local/state/herdr-micro/keymap-backups` first and prints the path. To
undo it:

```sh
npm run setup -- --restore <backup> --write
```

## Bluetooth

Pair the pad in your system's Bluetooth settings and unplug the cable; the
bridge finds it by itself. Both pads have connected this way on Windows.

On battery the pads put themselves to sleep to save power:

- The Creator Micro 2 stays connected but its lights go out until you press a
  key. With its automatic sleep on, that can be after less than a minute.
- The Codex Micro drops the connection. Press a key to wake it, and the bridge
  reconnects within a few seconds.

## Cheat sheet

```sh
npm run install-mod
```

adds a window to the Herdr app that shows the pad's layout, what each key does
and which agent is on it. Hold `AG05`, the last agent key, to see it, and let
go to close it; a tap still jumps to that agent. It is also in the command
palette as "Creator Micro keys". Run it again after
an update. To remove it, delete `~/.config/herdr-app/mods/creator-micro`.

## Telesin Codex Micro

Plug it in by USB and run `npm start`. Skip `npm run setup`: its layout is fixed
and every key reports to the bridge already. Both pads show the same agents, and
share the dial mode.

Its dictation key cannot type a shortcut by itself, so the bridge holds
down `dictation` from the settings below while you hold the key, Ctrl+Alt+L
unless you change it. Push-to-talk works. That works
on Windows only for now. Its Esc goes to the agent you are looking at in Herdr,
not to whatever app is in front.

Quit the Codex app while this runs, or both will set the lights.

## If something is wrong

- **Every key is dark.** The pad is on another layer, or `npm start` is not
  running.
- **The lights flicker or show the wrong thing.** The Input app is probably
  running.
- **`Creator Micro unavailable` on macOS.** Allow your terminal under Privacy &
  Security > Input Monitoring.
- **`Creator Micro unavailable` on Linux.** Add this to
  `/etc/udev/rules.d/70-herdr-micro.rules`, run
  `sudo udevadm control --reload-rules && sudo udevadm trigger`, and replug:

  ```
  KERNEL=="hidraw*", ATTRS{idVendor}=="303a", ATTRS{idProduct}=="8298", TAG+="uaccess"
  ```

- **It cannot find Herdr.** Set `HERDR_MICRO_HC` and `HERDR_MICRO_APP` to the
  full paths of `hc` and `herdr-app`.

## Settings

Optional, in `~/.config/herdr-micro/config.toml`. Leave out anything you do not
want to change. Restart to apply. These are the defaults:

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
cheat_sheet_key = "AG05"
dictation = "ctrl+alt+l"
dial_mode_order = ["workspaces", "agents", "harness"]

[controls.bindings]
ACT06 = "attention"
ACT07 = "escape"
ACT08 = "tab-prev"
ACT09 = "tab-next"
ACT10 = "dictate"
ACT11 = "escape"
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

- **Key actions** are `attention`, `escape`, `tab-prev`, `tab-next`, `enter`,
  `cheat-sheet`, `dictate` and `none`. `ACT10` and `ACT11` only matter on the
  Codex Micro: the Creator Micro types those two itself.
- **Joystick directions** are `pane` or `none`. In `harness` mode it is always
  the arrow keys.
- **`dial_mode_order`** lists the modes to cycle through. Leave one out to drop
  it. The first is the one it starts in.
- **`raise_window`** brings Herdr to the front when you press an agent key.
- **`dictation`** is the shortcut `dictate` holds down: `ctrl`, `alt`, `shift` or `win`
  with a letter, digit or F1-F24, or `none`.
- **`cheat_sheet_key`** is the key to hold for the cheat sheet, or `none`. Its tap
  acts when you let go. `ACT10` and `ACT11` cannot be used.
- **`[underglow] color`**, unset by default, keeps one glow colour in every mode.
- **`[harness] enabled = false`** removes the third mode. `scroll_steps` is pages
  per notch, 1 to 12.
- **`[harness.underglow] active`** is the glow for agents other than Claude Code,
  which is always orange.

## Privacy

It listens on no network port and contacts nothing itself. It runs `hc` and
`herdr-app`, and talks to the pad over USB. With a Codex Micro on Windows it also
keeps one PowerShell process, which only holds down your dictation shortcut.

The bridge writes what is on each key to `~/.local/state/herdr-micro/pad.json`
for the cheat sheet. A log of status changes (terminal, label, old and new status, time) is kept in
`~/.local/state/herdr-micro/metrics.jsonl` on your computer only. Set
`enabled = false` under `[metrics]` to turn it off.

## Development

```sh
npm test                      # unit tests; needs no Herdr or pad
npm run typecheck
npm run e2e                   # against the Herdr running now; needs no pad
npm run e2e -- --machine box  # also tries an agent on that machine
```

`e2e` opens a space called "pad test" with fake agents, walks them through every
state, presses the keys in software and closes the space again. Your view jumps
around while it runs.

| Where | What |
| --- | --- |
| `src/hc/world.ts` | Turns `hc events --json` into agents and their status |
| `src/state/store.ts` | Decides which agent gets which key |
| `src/herdr/client.ts` | Sends presses back through `herdr-app do` and `hc` |
| `src/hardware/` | Talks to the pad |
| `src/harness/` | The third dial mode |
| `mod/creator-micro/` | The cheat sheet, a Herdr mod |
| `src/keymap.ts`, `src/setup.ts` | Puts the layer on the pad |

`tools/hid-probe.mjs` lists the pad's USB interfaces and listens to it.
`tools/led-probe.mjs` lights it until the next repaint.

## Differences from the original

This is a fork of
[jkirkpatrick24/herdr-micro](https://github.com/jkirkpatrick24/herdr-micro),
which works with the original terminal Herdr. This one:

- talks to herdr-core and the desktop app, on every connected machine
- runs on Windows
- shows the most urgent six agents, and keeps each on its key
- uses `ACT06` to jump to whoever is waiting
- has its key cheat sheet as a Herdr mod, showing live agents
- supports the Telesin Codex Micro, alone or beside the Creator Micro
- keeps the tab keys working in every mode, so it has no `/model` key
- makes idle keys visible, in white
- sets up the pad itself, with a backup
