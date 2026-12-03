<p align="center">
  <img src="assets/logo/ranch-logo.svg" width="96" alt="Ranch logo">
</p>

<h1 align="center">Ranch</h1>

<p align="center">
  A <a href="https://herdr.dev">Herdr</a> layout for agent-heavy work.<br>
  See every coding agent's status, tasks, git state and pull request without opening its terminal.
</p>

![Ranch](preview.png)

Ranch is a layout plus ten mods for the Herdr app. It puts a projects sidebar of agent session cards on the left, a top bar for the current tab above the terminal panes, a right-hand panel stack (session details, files, changes, settings) and a status bar with agent usage limits and a resource manager along the bottom.

It works with **Claude Code, Codex, OpenCode, Pi and Antigravity**, on this computer and on remote Herdr machines. An optional task-reporting bridge (`ranch-tasks`) lets agents publish their plan, so the UI can show what each one is doing as it works.

- **Requires:** herdr-app ≥ 0.1.15 (0.1.19 recommended: newer features below turn on by themselves), herdr-core (`hc`) ≥ 0.1.20, Node.js (for task reporting and usage helpers), `git`. `gh` (authenticated) is optional and turns on the PR features.
- **Spec:** [`RECIPE.md`](RECIPE.md) is the full layout recipe (sizes, behaviours, limits). [`requirements.md`](requirements.md) is the design spec.

---

## Contents

- [Features](#features)
- [Layout](#layout)
- [Mods](#mods)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Install](#install)
- [Task reporting (`ranch-tasks`)](#task-reporting-ranch-tasks)
- [Updating](#updating)
- [Development](#development)
- [Repository layout](#repository-layout)
- [Privacy](#privacy)
- [Credits and licences](#credits-and-licences)

---

## Features

- **One glance at all your agents.** The sidebar groups session cards by machine → space → git checkout. Each card shows the status (working / needs you / done / idle), branch, task progress, diff stats and PR number.
- **"Needs you" first.** Blocked agents pulse, move to the front of the attention queue, and are one shortcut (`⌘⌥J`) away.
- **Session details.** Live task list, sub-agents, git state (ahead/behind, changed files, recent commits) and PR status with reviews and CI checks.
- **Worktree workflow.** The start-agent and new-space dialogs create `git worktree`s under `~/.herdr/worktrees/<repo>/<branch>` and open a space in them, on local or remote machines.
- **Usage limits.** The status bar shows each installed agent's rate-limit windows (Claude, Codex, Copilot, OpenCode Go, Antigravity), read only through each agent's own CLI.
- **Resource manager.** Memory and CPU per space, tab and terminal, orphaned terminals, listening ports. You can end processes from here.
- **Remote machines.** Remote spaces, folders, git and task stores work the same way as local ones.
- **Self-update.** Check for and apply updates from the settings panel.
- **Look options.** Settings › Look shows Ranch's own options: pane gaps (hairlines or rounded cards), fading the panes you're not in, a focus outline, and the status bar on or off. *(Herdr 0.1.19)*
- **Command palette.** Start agent, New space, Next agent that needs you, and every panel toggle are listed under "Ranch". *(0.1.18)*
- **Ctrl/Cmd-click a file path** in a terminal to open it in Ranch's viewer tab. By default this applies only to terminals on remote machines, which Herdr can't open itself; switch to "Always" in Ranch settings. *(0.1.17)*
- **Drag files into a terminal.** Drag a row from Files or Changes onto a terminal to type its path there. *(0.1.16)*
- **Window title and Dock badge.** The OS window title follows the current tab ("fix login — ranch") for window switchers and time trackers. On macOS, the Dock icon counts blocked agents. Both can be turned off in Ranch settings. *(0.1.16)*
- **Quiet when hidden.** While the window is minimized or covered, panels, the resource strip, usage and remote git stop polling, then catch up when it's back. *(0.1.18)*

### Working with agents

Ranch never types into an agent, deletes anything or messages your phone unless you click or turn the setting on.

- **Reply without switching.** A blocked card, pane header, toast or board card has **Reply**: a dialog shows the bottom of the agent's screen, its numbered choices as buttons (or y/n), Enter / Esc, and a text box. Text is sent with `hc send` (`--force` when the agent is showing a dialog).
- **Inbox** (`⌘⌥5`). One panel for everything waiting on you: **Needs you** (blocked, longest waiting first), **To review** (finished agents, with their prompt, diff stats and last screen lines; Open Changes, Ask a reviewer, Dismiss), **Quiet** (working agents that haven't reported anything for N minutes; Settings › Inbox), and **Recent** sessions you can resume (`claude --resume`, `codex resume`, `opencode --session`) in the same folder. The top-bar Inbox button counts what needs you and what's to review.
- **Pane headers.** Each terminal pane gets a slim header with the agent's status, current task, progress, branch, Reply when blocked and zoom. Settings › Look › Pane header: on hover (default) or always. *(0.1.19)*
- **Ranch-styled notifications.** Herdr's toasts use Ranch's look and offer Reply and Go to. A blocked agent's toast stays 12 seconds and while you hover it. *(0.1.19)*
- **Ask a reviewer.** From the Session panel or the Inbox, start a read-only Claude Code or Codex reviewer (a different agent than the author when both are installed) as a helper of the agent (`hc run --bg --parent`): its findings come back into the agent's input when it's done.
- **CI failure to the agent.** A failed check in the PR card has **Send to agent**: Ranch fetches the failed log (`gh run view --log-failed`) and opens a brief you can edit before sending.
- **Undo last turn.** At each prompt you send, the bridge snapshots the worktree (tracked and untracked files) under `refs/ranch/checkpoints/<terminal>/`, without touching the index, HEAD or branches; the newest 20 are kept and plain pushes don't send them. **Undo last turn…** in the Session panel lists the files a checkpoint would restore, unstage or delete, and changes nothing until you click Undo. `RANCH_CHECKPOINTS=0` turns snapshots off.
- **Start agent extras.** Run the same prompt on up to three agents in their own worktrees and compare them side by side (**Compare agents** window: diff stats, commits, files, open or remove each); start in the background; fill the prompt and branch from a GitHub issue (`gh issue list`); attach files; and a warning, with a one-click switch, when the chosen agent's usage window is above 85%.
- **Merged-PR cleanup.** A worktree whose PR has merged shows a remove button on its sidebar card and in the PR card. It opens Herdr's worktree dialog, which asks before removing anything.
- **Phone ping** (off by default). When an agent has been blocked for a while (30 s / 1 min / 5 min) and the window is hidden, Ranch posts to an [ntfy](https://ntfy.sh) topic you choose (Settings › Phone ping). Details (agent name and task) are off unless you turn them on.
- **Port preview.** **Preview a port…** (palette or Session panel) lists the ports listening on an agent's machine and opens one in your browser. For a remote machine it starts an `ssh -L` tunnel first, as a background terminal you can end like any other.
- **Agent rules.** **Agent rules…** opens a tab that edits the instructions your agents read (repo `CLAUDE.md` / `AGENTS.md`, local and user files) with Ranch's own block shown read-only. Local files only; saving checks the file hasn't changed underneath.
- **Agent board** (`⌘⌥B`). A second layout, `ranch-board`, with your agents as cards in Needs you / Working / Quiet / Done / Idle columns above the terminal. `⌘⌥B` switches back.

## Layout

```
┌──────────────┬─────────────────────────────────────────────────────────┐
│ brand        │ top bar: current tab · attention · launchers · panels   │
├──────────────┼──────────────────────────────────────┬──────────────────┤
│              │                                      │ panel stack      │
│ projects     │                                      │  ├ session       │
│ tree         │        terminal panes (active tab)   │  ├ files         │
│ (machines →  │                                      │  ├ changes       │
│  spaces →    │                                      │  └ settings      │
│  sessions)   │                                      │ (hidden default) │
├──────────────┴──────────────────────────────────────┴──────────────────┤
│ usage meter                                  resources · ports · hosts │
└────────────────────────────────────────────────────────────────────────┘
```

Defined in [`layouts/ranch.json`](layouts/ranch.json), preview art in [`layouts/ranch.svg`](layouts/ranch.svg). Each terminal pane has a `ranch-pane` header, and the layout's `toast` is `ranch-toast`.

[`layouts/ranch-board.json`](layouts/ranch-board.json) is the same layout with an agent board (`ranch-board`) above the terminal panes.

### Look options (Settings › Look)

Declared in the layout's `options`. Each value patches the layout with `set`, and Herdr saves your pick in `settings.json`.

| Option | Values | What it changes |
| --- | --- | --- |
| Pane gaps | Hairline (default) / 6 / 10 | `main`: hairlines between panes, or rounded 10px cards with that gap on `chrome` |
| Fade other panes | Off (default) / Subtle / Strong | `main` pane `veil` 0.15 / 0.35 |
| Focus outline | off (default) | `main` pane `focus` 1px `accent` when a tab is split |
| Status bar | on (default) | hides `status-row`; usage and resources stop polling |
| Pane header | On hover (default) / Always | `main` pane `header.reveal` |

Dragging the panel's divider highlights it in `accent`.

| Region | Block | Mod | Size |
| --- | --- | --- | --- |
| Sidebar brand header | `brand` | `ranch-chrome` | 42px, window drag |
| Projects tree | `tree` | `ranch-sidebar` | sidebar 268px (44–480), collapses to a rail |
| Top bar | `tabs` | `ranch-topbar` | 42px, window drag |
| Terminal panes | `main` | (Herdr active tab) | fills |
| Right panel | `panel-body` stack | `ranch-session`, `ranch-files`, `ranch-changes`, `ranch-settings`, `ranch-inbox` | 360px (280–640), hidden by default |
| Status bar, left | `usage` | `ranch-usage` | 28px row |
| Status bar, right | `status` | `ranch-chrome` (`{status: true}`) | 28px row |

Dialogs (`ranch-launch`, `ranch-newspace`, `ranch-reply`, `ranch-undo`, `ranch-port`) don't have a layout block. They open as popups. `ranch-compare` opens as a window and `ranch-rules` as a tab.

## Mods

Every mod lives in `mods/ranch-*/` and is `place: "none"`. Ranch places them only through its layout.

| Mod | What it does |
| --- | --- |
| [`ranch-chrome`](mods/ranch-chrome) | Brand header (logo, space search, sidebar collapse) and the right side of the status bar: the **Resource Manager** popover (memory and CPU per terminal, orphans, ports, end processes), terminal count, ports and hosts. |
| [`ranch-sidebar`](mods/ranch-sidebar) | The projects tree: machines → spaces → git checkouts/worktrees → session cards, with status, branch, diff and PR. Folders are kept after their last session closes. Includes drag reordering, settled-tab groups, status filters, j/k keyboard navigation, and the **activity feed** (`activity.js`), which reads the task stores and publishes `ranch.activity`. Tab names are left to Herdr. |
| [`ranch-topbar`](mods/ranch-topbar) | Current tab (icon, status, space / tab name, branch, cwd), attention pill, agent launchers, and panel toggles. The last open panel is remembered per space. Also sets the OS window title and Dock badge, and adds Ranch's command-palette entries. |
| [`ranch-session`](mods/ranch-session) | Session Details panel: Tasks, Sub-agents, Git and PR cards. |
| [`ranch-files`](mods/ranch-files) | Read-only file browser and the file viewer tab. A restyled clone of Herdr 0.1.15's `files` mod. Its `link.js` handles Ctrl/Cmd-clicked file paths in terminals (`link_handlers`). |
| [`ranch-changes`](mods/ranch-changes) | Git diff viewer with history and stashes. A restyled clone of Herdr 0.1.15's `changes` mod. |
| [`ranch-settings`](mods/ranch-settings) | All Ranch settings: top-bar agents, card and panel toggles, refresh intervals, status-bar items, window title / Dock badge, Ctrl-click links, task-reporting health and setup per machine, and updates. |
| [`ranch-launch`](mods/ranch-launch) | **Start agent** dialog (`⌘⌥N`): prompt, agent picker, and an optional new worktree and branch. |
| [`ranch-newspace`](mods/ranch-newspace) | **New space** dialog: machine, folder (with a remote-aware folder browser), worktree and branch. |
| [`ranch-usage`](mods/ranch-usage) | Usage meter for agent rate limits, with a hover panel and display preferences. Adapted from Orca's usage-limits mod. |
| [`ranch-inbox`](mods/ranch-inbox) | **Inbox** panel (`⌘⌥5`): needs you, to review, quiet agents, recent sessions to resume. |
| [`ranch-reply`](mods/ranch-reply) | **Reply** dialog: the agent's screen, its choices as buttons, and a text box. Also previews briefs (CI failures) before they are sent. |
| [`ranch-pane`](mods/ranch-pane) | Pane header: status, current task, progress, branch, Reply, zoom. |
| [`ranch-toast`](mods/ranch-toast) | Notification toast in Ranch's style, with Reply and Go to. |
| [`ranch-undo`](mods/ranch-undo) | **Undo last turn** dialog: pick a checkpoint, see what changes, then undo. |
| [`ranch-compare`](mods/ranch-compare) | **Compare agents** window for a several-agents start. |
| [`ranch-port`](mods/ranch-port) | **Preview a port** dialog, with ssh tunnels for remote machines. |
| [`ranch-rules`](mods/ranch-rules) | **Agent rules** editor tab. |
| [`ranch-board`](mods/ranch-board) | Agent board for the `ranch-board` layout. |

The Herdr mods `picker`, `new-menu`, `menu`, `confirm`, `machine-add` and `worktree` are used as they ship.

Shared code lives in [`lib/`](lib). Herdr mods can't import from outside their own folder, so `scripts/sync-lib.sh` copies into each `mods/ranch-*/lib/` only the `lib/*.js` files that mod imports (and what those import), and deletes copies it no longer needs. **Edit `lib/`, never the copies.**

## Keyboard shortcuts

From [`keys.json`](keys.json) (layouts `ranch` and `ranch-board`). Use `Ctrl+Alt` instead of `⌘⌥` on Windows/Linux.

| Keys | Action |
| --- | --- |
| `⌘⌥1` / `2` / `3` / `4` / `5` | Toggle the Session / Files / Changes / Settings / Inbox panel |
| `⌘⌥J` | Jump to the next blocked or done tab |
| `⌘⌥N` | Open the Start-agent dialog |
| `⌘⌥B` | Switch between the Ranch and Agent board layouts |

The same actions, plus **New space…**, **Preview a port…**, **Agent rules…** and **Compare agents**, are in the command palette under "Ranch" (`mods/ranch-topbar/mod.json` `palette`).

With the sidebar focused: `j`/`k` or arrows to move, `Enter` to select, `→` to switch to the pane, `x` to settle or unsettle, `p` to peek the agent, `c` to copy the branch.

> On Windows, `Ctrl+Alt+<key>` is AltGr on many keyboard layouts. If it clashes with typing characters, rebind to `ctrl-shift-alt-*` in `keys.json`.

## Install

### From herdr.dev

Install Ranch from [herdr.dev/layouts](https://herdr.dev/layouts). Herdr's install agent follows [`RECIPE.md`](RECIPE.md). Then switch to it:

```sh
herdr-app do layout.switch --name ranch
```

### Manually

```sh
git clone https://github.com/Ramanan-Bala/herdr-ranch.git
cd herdr-ranch
HERDR=${HERDR_APP_HOME:-$HOME/.config/herdr-app}

sh scripts/sync-lib.sh                       # copy the lib/ files each mod uses (needs node)
cp layouts/ranch.json layouts/ranch.svg layouts/ranch-board.json layouts/ranch-board.svg "$HERDR/layouts/"
cp -R mods/ranch-* "$HERDR/mods/"
# merge the "layout:ranch" and "layout:ranch-board" blocks from keys.json into $HERDR/keys.json

herdr-app do layout.switch --name ranch
```

Then turn on task reporting (next section). You can run it from the shell, or click **Set up** in the Ranch settings panel.

## Task reporting (`ranch-tasks`)

Herdr already knows whether an agent is working or blocked. The tasks, session titles, sub-agents and PRs come from the bridge, which writes one JSON store per terminal to `~/.herdr/ranch/tasks/<terminal>.json`.

```sh
node bin/ranch-tasks install          # shows which files it will change, then asks
node bin/ranch-tasks install --yes    # no prompt
~/.herdr/ranch/bin/ranch-tasks status # per-agent install state (--json available)
~/.herdr/ranch/bin/ranch-tasks uninstall
~/.herdr/ranch/bin/ranch-tasks gc     # remove stores for terminals that no longer exist
```

The Claude Code, Codex and Pi prompt hooks also start `ranch-tasks checkpoint` in the background, which keeps the turn snapshots used by **Undo last turn** (see Features). Set `RANCH_CHECKPOINTS=0` in the agent's environment to turn them off.

`install` copies itself to `~/.herdr/ranch/bin/`. The launcher finds Node on its own, so it works with nvm, volta or Homebrew. It then wires up each agent it finds:

| Agent | What gets installed |
| --- | --- |
| Claude Code | Hooks in `~/.claude/settings.json`, rules in `~/.claude/RANCH.md` (imported from `CLAUDE.md`) |
| Codex | Hooks in `~/.codex/hooks.json`, rules in `~/.codex/AGENTS.md`. Trust them once with `/hooks`. |
| OpenCode | Plugin `~/.config/opencode/plugins/ranch-tasks.js`, rules in `AGENTS.md`, and `"experimental": { "todo": true }` |
| Pi | Extension `~/.pi/agent/extensions/ranch-tasks.js`, rules in `AGENTS.md`, plus optional OpenCode themes and a status line |
| Antigravity | A Ranch-owned `agy` plugin in `~/.gemini/config/plugins/ranch-tasks/` |

All of it can be undone. Every edited file is backed up to `~/.herdr/ranch/backups/`, everything created is recorded in `~/.herdr/ranch/install.json`, and `uninstall` puts it all back. Hooks never print to the agent's context. Errors go to `~/.herdr/ranch/logs/adapter.log`.

**Remote machines:** agents on a remote machine report only if the bridge is installed there too. With a remote space showing, click **Set up** in Settings or Session Details. This copies the bridge over `hc exec` and installs it (needs `sh` and `tar` on both machines).

Codex and OpenCode each have setup caveats (the Codex `update_plan` tool, sandbox writable roots, OpenCode `--standalone`). See [`RECIPE.md`](RECIPE.md) for details.

## Updating

Open the **Updates** card in Ranch settings and use **Check now** / **Update**, or run:

```sh
~/.herdr/ranch/bin/ranch-tasks update check
~/.herdr/ranch/bin/ranch-tasks update --yes
```

The updater shallow-clones `main` into `~/.herdr/ranch/src` and replaces `layouts/ranch.*`, `layouts/ranch-board.*` and `mods/ranch-*`. It backs up any files you edited first, and re-runs task-reporting install if you have it. It never touches `keys.json`. If you use the symlinked dev install, update with `git pull` instead.

## Development

```sh
npm run reload   # symlink layout + mods into Herdr and reload Ranch
sh scripts/link-dev.sh --unlink   # undo the dev links

npm test         # sync lib/ and run node --test test/*.test.js
npm run check    # sync lib/, herdr-app check every mod, validate JSON
npm run verify   # both
```

Without a POSIX shell, run `node scripts/check.mjs`.

Things to know when writing mods (more under "Watch out" in [`RECIPE.md`](RECIPE.md)):

- Mod code uses gpui-kit, not the DOM. There is no CSS and no `setTimeout`, so use `cx.timer` / `cx.spawn`. Colours come only from `theme()` tokens.
- Anything clickable or hoverable needs a unique `.id(...)`. Controls inside `window_drag` areas must `cx.stop_propagation()` on left mouse-down.
- `herdr-app check` doesn't run render paths. Test a real build too.
- Herdr doesn't hot-reload mods through symlinks. `npm run reload` switches layouts away and back to reload them.

## Repository layout

```
layouts/          ranch and ranch-board layouts + .svg previews
mods/ranch-*/     the nineteen Ranch mods (each with a synced lib/ copy)
lib/              shared source for mods (git, tasks, settings, sysstats, links, …)
adapters/         ranch-tasks: CLI, installer, per-agent hooks/plugins, updater
bin/ranch-tasks   task-reporting entry point
scripts/          sync-lib, check, link-dev
test/             node:test suites and hook fixtures
assets/logo/      Ranch logo and mark
keys.json         ranch layout shortcuts
RECIPE.md         full layout recipe (herdr.dev format)
requirements.md   design spec
```

## Privacy

Ranch runs `git`, `gh`, `sh` and `hc`. It reads `~/.herdr/ranch/tasks/`. It goes on the network only through `gh`, through `git` to this repository for updates, through each agent's own CLI for usage limits, through `ssh` for port tunnels you start, and, if you turn on Phone ping, to the ntfy server and topic you set (only "an agent needs you" unless you turn on details). It reads no tokens and sends no telemetry.

## Credits and licences

- The usage meter (`mods/ranch-usage`) is adapted from [Orca](https://github.com/VladTemp27/herdr-orca)'s usage-limits mod (Apache-2.0). See [`THIRD_PARTY.md`](THIRD_PARTY.md), [`licenses/herdr-orca/`](licenses/herdr-orca) and [`mods/ranch-usage/CHANGES.md`](mods/ranch-usage/CHANGES.md).
- `ranch-files` and `ranch-changes` are clones of Herdr 0.1.15's shipped `files` and `changes` mods.
