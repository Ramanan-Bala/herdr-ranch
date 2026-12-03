// Ranch top bar: the current tab on the left, agent launchers and right-panel
// toggles on the right. Lives in the layout's "tabs" block, a window_drag area:
// every control stops mouse-down propagation. Starts from Herdr's tabs mod.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import {
  spaces, panes, agents, run, openOverlay, theme, window, shared, layout,
  settings, knownAgents, nextCommand, setShared,
} from "herdr";
import { SETTINGS_KEY, resolveSettings } from "./lib/settings.js";
import { KNOWN_KEY, KNOWN_EVERY_MS, KNOWN_ON_SETTINGS_MS, refreshKnownAgents } from "./lib/known-agents.js";
import { effectiveStatus, attentionQueue, closeNeedsConfirm, closeConfirmProps, windowTitle, badgeText } from "./lib/format.js";
// Newer Herdr functions (setWindowTitle, setBadge: 0.1.16) are read off the
// namespace so an older Herdr still loads the bar and simply goes without them.
import * as herdrApi from "herdr";
import { readPanels } from "./state.js";
import { VIEWER_KEY, viewerTab, isViewerTab, openViewerCommands, baseName } from "./lib/file-viewer.js";
import { fileIcon, iconPath } from "./lib/file-icons.js";
import { Marquee } from "./lib/marquee.js";
import { DIGEST_KEY, DISMISSED_KEY, inboxCounts } from "./lib/inbox.js";

// The right-panel stack ids this bar can toggle, in layout "panel-body".
const PANELS = ["session", "files", "changes", "settings", "inbox"];

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function cap(key) {
  return key ? key[0].toUpperCase() + key.slice(1) : key;
}

export default class RanchTopbar extends View {
  init(_props, cx) {
    // localStorage access itself can throw (privacy mode, corrupted store).
    let storedPanels = null;
    try { storedPanels = localStorage.getItem("panels"); } catch {}
    this.panels = readPanels(storedPanels, PANELS);
    // A file opened before this copy started is not reopened; the last terminal tab per space.
    this.viewerNonce = shared(VIEWER_KEY)?.nonce ?? null;
    this.lastTab = new Map();
    // knownAgents(), null until the first check lands; the cached answer shows at once.
    // It asks the login shell, so it runs at start and then every 15 min;
    // opening Settings or the Start-agent dialog re-checks sooner, and every
    // copy reads the one shared answer (lib/known-agents.js).
    this.agents = shared(KNOWN_KEY) ?? null;
    const loadAgents = (maxAge) => async (cx) => {
      try {
        const list = await refreshKnownAgents({ knownAgents, shared, setShared, maxAge });
        if (list) this.agents = list;
      } catch {
        // A failed check isn't cached; keep what we have and retry on the timer.
      }
      cx.notify();
    };
    cx.spawn(loadAgents(KNOWN_ON_SETTINGS_MS));
    cx.timer.every(60000, (cx) => cx.spawn(loadAgents(KNOWN_EVERY_MS)));
    // Hover marquee for a tab title too long for its slot (lib/marquee.js).
    this.marquee = new Marquee({ div });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        // keys.json uses "panel:files"; the command palette (mod.json "palette")
        // uses the argument-free spellings "panel-files", "attention-next".
        if (c === "attention:next" || c === "attention-next") this.attentionNext();
        else if (c === "launch") this.launch();
        else if (c === "newspace") this.newSpace();
        else if (c === "board") run("layout.switch", { name: shared("layout") === "ranch-board" ? "ranch" : "ranch-board" });
        else if (c === "ports") openOverlay({ mod: "ranch-port", kind: "dialog", width: 460, height: 380 });
        else if (c === "rules") this.openRules();
        else if (c === "compare") openOverlay({ mod: "ranch-compare", kind: "window", key: "ranch-compare", width: 720, height: 460 });
        else {
          const m = /^panel[:-](session|files|changes|settings|inbox)$/.exec(c);
          if (m) this.togglePanel(m[1]);
        }
        cx.notify();
      }
    });
  }

  // Jump to the next tab that needs the person: the entry after the active one
  // in the queue (wrapping), or the queue's first entry. Never a no-op when
  // there's a queue: the active tab may be settling, so falling back to q[0].
  attentionTarget(q, spaceList) {
    if (!q.length) return null;
    const activeTab = spaceList.find(p => p.active)?.tabs.find(c => c.active);
    const i = q.findIndex(e => e.tabId === activeTab?.id);
    return i === -1 ? q[0] : q[(i + 1) % q.length];
  }

  attentionNext() {
    const spaceList = spaces();
    const next = this.attentionTarget(attentionQueue(spaceList, shared("ranch.activity") ?? {}, Date.now()), spaceList);
    if (!next) return;
    if (next.spaceId !== spaceList.find(p => p.active)?.id) run("space.select", { id: next.spaceId });
    run("tab.select", { id: next.tabId });
  }

  // The Start agent dialog (ranch-launch), scoped to the active space.
  launch() {
    const activeSpace = spaces().find(p => p.active);
    openOverlay({
      mod: "ranch-launch", kind: "dialog", width: 560, height: 380,
      props: { space: activeSpace?.id },
    });
  }

  // The agent rules editor (ranch-rules) for the active space's folder, as a tab.
  openRules() {
    const active = spaces().find(p => p.active);
    run("tab.new", { space: active?.id, mod: "ranch-rules", name: "Agent rules", props: { machine: active?.machine ?? null } });
  }

  // The New space dialog (ranch-newspace), prefilled from the active space as
  // the sidebar's New space buttons do.
  newSpace() {
    const active = spaces().find(p => p.active);
    openOverlay({
      mod: "ranch-newspace", kind: "dialog", width: 560,
      props: { machine: active?.machine ?? null, folder: active?.folder ?? null },
    });
  }

  // The OS window title and the macOS Dock badge (Ranch settings › Window).
  // Each is sent only when its text changes; turning a setting off hands the
  // title back to Herdr and clears the badge once.
  syncWindow(title, badge) {
    const set = resolveSettings(shared(SETTINGS_KEY)).window;
    const wantTitle = set.title ? title : null;
    const wantBadge = set.badge ? badge : null;
    if (wantTitle !== this.sentTitle && typeof herdrApi.setWindowTitle === "function") {
      this.sentTitle = wantTitle;
      try { herdrApi.setWindowTitle(wantTitle); } catch {}
    }
    if (wantBadge !== this.sentBadge && typeof herdrApi.setBadge === "function") {
      this.sentBadge = wantBadge;
      try { herdrApi.setBadge(wantBadge); } catch {}
    }
  }

  // Another layout takes over: give Herdr its own title back and clear the badge.
  async close() {
    try { if (this.sentTitle) herdrApi.setWindowTitle?.(null); } catch {}
    try { if (this.sentBadge) herdrApi.setBadge?.(null); } catch {}
  }

  // Shared by the toggle buttons and the panel:* key commands.
  togglePanel(id) {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (panel && !panel.hidden && body?.active === id) run("layout.hide", { id: "panel" });
    else {
      run("layout.select", { stack: "panel-body", child: id });
      run("layout.show", { id: "panel" });
    }
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const stop = (_e, cx) => cx.stop_propagation();
    const iconButton = (id, icon, size, action, box = 22) => div().id(id).size(box).flex_none().flex().items_center().justify_center().rounded(5)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(svg(icon).size(size));
    // A tab in the strip: bottom-anchored and rounded on top. The bar's bottom
    // line is a layer painted under the tabs, so the active tab covers it and
    // opens into the terminal below. The inactive one keeps the same box
    // (edges in the bar colour) so nothing shifts.
    const TAB_H = 32;
    const tabShell = (id, active) => h_flex().id(id).self_end().h(TAB_H).pl(10).pr(5).gap(7).min_w(0).flex_none()
      .items_center().text_size(12.5).rounded_t(8).border_t(1).border_l(1).border_r(1)
      .when(active, el => el.bg(t.background).border_color(t.border))
      .when(!active, el => el.border_color(t.chrome).cursor_pointer().hover(s => s.bg(t.hover)));
    const tabClose = (id, action) => iconButton(id, "mods/ranch-topbar/close.svg", 12, action, 18).rounded(4);
    const button = (id, child, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(child);
    const space = spaces().find(p => p.active);
    const paneList = panes();
    // Someone opened a file (Files tree, a menu): show it in this space's viewer tab.
    const request = shared(VIEWER_KEY);
    if (request?.nonce !== undefined && request.nonce !== this.viewerNonce) {
      this.viewerNonce = request.nonce;
      for (const [name, args] of openViewerCommands(space, paneList, request)) run(name, args);
    }
    const viewer = viewerTab(space, paneList);
    const activeTab = space?.tabs.find(c => c.active);
    const viewing = Boolean(viewer && activeTab?.id === viewer.id);
    if (activeTab && !viewing) this.lastTab.set(space.id, activeTab.id);
    // The file tab sits beside the terminal tab: while it shows, the bar keeps
    // the last terminal tab on the left (inactive, click to go back).
    const tab = viewing
      ? space.tabs.find(c => c.id === this.lastTab.get(space.id) && !isViewerTab(c, paneList)) ?? space.tabs.find(c => !isViewerTab(c, paneList))
      : activeTab;
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    this.syncPanel(space, panel, body, PANELS);
    const show = resolveSettings(shared(SETTINGS_KEY)).topbar;

    // Group 1: agent launchers from Ranch settings, in order. "terminal" is a plain shell.
    const launch = (id, icon, tooltip, action) => {
      let el = div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
        .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop).child(icon);
      if (tooltip) el = el.tooltip(tooltip);
      return action ? el.on_click(action) : el.opacity(0.4);
    };
    const launchers = (resolveSettings(shared(SETTINGS_KEY)).agents ?? []).map(key => {
      if (key === "terminal") {
        return launch("launch-terminal", svg("mods/ranch-topbar/terminal.svg").size(14), "New terminal tab",
          () => run("tab.new", space ? { space: space.id } : {}));
      }
      const known = shared(KNOWN_KEY) ?? this.agents; // another copy may have re-checked
      const agent = known?.find(a => a.key === key);
      const name = agent?.name ?? cap(key);
      // Until knownAgents() answers, Herdr's shipped icon for the key stands in.
      const fallback = ["claude", "codex", "opencode", "antigravity"].includes(key) ? `icons/${key}.svg` : null;
      const icon = agent?.icon
        ? (agent.tint ? svg(agent.icon).size(14).text_color(t.muted) : image(agent.icon).size(14))
        : fallback ? image(fallback).size(14) : div().text_size(10).child(cap(key).slice(0, 2));
      if (!agent) {
        // Still checking, or a settings key no agent answers to: shown but inert.
        return launch(`launch-${key}`, icon, known == null ? null : `${name} isn't installed`, null);
      }
      if (agent.installed === false) {
        return launch(`launch-${key}`, icon, `${name} isn't installed`, null);
      }
      return launch(`launch-${key}`, icon, `New ${name} tab`, () => run("tab.new", space ? { space: space.id, argv: agent.run } : { argv: agent.run }));
    });

    // Attention pill: tabs that need the person right now (see attentionNext).
    // "⌘⌥J"-style suffix for tooltips, per platform.
    const keySuffix = (letter) => w?.platform === "macos" ? `(⌘⌥${letter})` : `(Ctrl+Alt+${letter})`;
    const queue = attentionQueue(spaces(), shared("ranch.activity") ?? {}, Date.now());
    const blockedCount = queue.filter(e => e.status === "blocked").length;
    const doneCount = queue.length - blockedCount;
    {
      const titleTab = activeTab;
      const titlePanes = titleTab ? paneList.filter(p => p.tab === titleTab.id) : [];
      const titleProgram = (titlePanes.find(p => p.program?.agent) ?? titlePanes.find(p => p.focused) ?? titlePanes[0])?.program?.name;
      this.syncWindow(windowTitle(titleTab, space, titleProgram), badgeText(blockedCount));
    }
    const attentionPill = show.attention && queue.length ? (() => {
      // The tooltip names the tab a click would actually go to.
      const entry = this.attentionTarget(queue, spaces());
      const entrySpace = spaces().find(p => p.id === entry.spaceId);
      const entryTab = entrySpace?.tabs.find(c => c.id === entry.tabId);
      const entryPanes = panes().filter(p => p.tab === entry.tabId);
      const entryProgram = (entryPanes.find(p => p.program?.agent) ?? entryPanes.find(p => p.focused) ?? entryPanes[0])?.program;
      const unnamed = entryTab && (/^tb\d+$/.test(entryTab.name) || (!entryTab.named && /^\d+$/.test(entryTab.name)));
      const name = unnamed ? entryProgram?.name ?? "Terminal" : entryTab?.name ?? "?";
      return div().id("attention-pill").h(24).px(8).gap(6).flex_none().flex().items_center().rounded(6)
        .bg(t.raised).border(1).border_color(t.border).text_size(11.5).text_color(t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", stop).on_click(() => this.attentionNext())
        .child(blockedCount
          ? div().id("attention-dot").size(6).rounded_full().bg(t.blocked).flex_none().loop("opacity", { from: 0.35, to: 1, period: 1200 })
          : div().id("attention-dot").size(6).rounded_full().bg(t.done).flex_none())
        .child(div().max_w(180).truncate().child(blockedCount
          ? doneCount ? `${blockedCount} needs you · ${doneCount} done` : `${blockedCount} needs you`
          : `${doneCount} done`));
    })() : null;

    // Group 2: right-panel toggles, icon only, one panel at a time; the open one hides it.
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      const el = div().id(`panel-${id}`).size(26).flex_none().flex().items_center().justify_center().rounded(6)
        .text_color(on ? t.foreground : t.dim)
        .when(on, el => el.bg(t.raised).border(1).border_color(t.border))
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", stop).on_click(() => this.togglePanel(id)).tooltip(label)
        .child(svg(icon).size(14));
      // The session panel publishes its unfinished task count per tab.
      if (id === "session" && tab) {
        const count = shared("ranch.taskCount")?.[tab.id];
        if (typeof count === "number" && count > 0) {
          return div().id(`panel-session-wrap`).relative().flex_none()
            .child(el)
            .child(div().id(`panel-session-badge`).absolute().top(0).right(0).size(12).rounded_full().flex()
              .items_center().justify_center().bg(t.working).text_size(9)
              .child(String(Math.min(count, 99))));
        }
      }
      // The Inbox counts agents waiting on you and finished ones to review.
      if (id === "inbox") {
        const n = inboxCounts(shared(DIGEST_KEY) ?? {}, {
          dismissed: shared(DISMISSED_KEY) ?? {}, quietMinutes: resolveSettings(shared(SETTINGS_KEY)).inbox.quietMinutes,
        });
        const count = n.needs + n.review;
        if (count > 0) {
          return div().id("panel-inbox-wrap").relative().flex_none()
            .child(el)
            .child(div().id("panel-inbox-badge").absolute().top(0).right(0).size(12).rounded_full().flex()
              .items_center().justify_center().bg(n.needs ? t.blocked : t.done).text_size(9).text_color(t.background)
              .child(String(Math.min(count, 99))));
        }
      }
      return el;
    };

    // The current tab, inline on the bar (no pill), in order: status, agent logo,
    // [space /] title, close. Repo, worktree and branch live
    // in the bottom status bar. Optional parts follow Ranch settings (topbar.*).
    const left = tab && (() => {
      // The pane this tab shows: the agent's pane, else the focused/first pane.
      const tabPanes = paneList.filter(p => p.tab === tab.id);
      const pane = tabPanes.find(p => p.program?.agent) ?? tabPanes.find(p => p.focused) ?? tabPanes[0];
      const program = pane?.program;
      const unnamed = /^tb\d+$/.test(tab.name) || (!tab.named && /^\d+$/.test(tab.name));
      const name = unnamed ? program?.name ?? "Terminal" : tab.name;
      const close = (_e, cx) => {
        cx.stop_propagation();
        const busy = closeNeedsConfirm({ tabId: tab.id, tab, agents: agents(), panes: panes(), activity: shared("ranch.activity")?.[tab.id], now: Date.now() });
        if (!busy) { run("tab.close", { id: tab.id }); return; }
        openOverlay({
          mod: "confirm", kind: "dialog", width: 400, height: 170,
          props: closeConfirmProps(tab.id, space?.tabs.length === 1),
        });
      };
      // Status glyph: spinner while working, filled dot when blocked, check when done,
      // otherwise a dim ring.
      // Herdr's status, else the activity Ranch's hooks recorded for this tab.
      const status = effectiveStatus(tab, shared("ranch.activity")?.[tab.id], Date.now()).status;
      const statusGlyph = status === "working" ? svg("mods/ranch-topbar/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
        : status === "blocked" ? div().size(7).rounded_full().bg(t.blocked).flex_none()
        : status === "done" ? svg("mods/ranch-topbar/check.svg").size(12).flex_none().text_color(t.done)
        : div().size(9).rounded_full().border(1).border_color(t.dim).flex_none();
      const mqKey = `tab-${tab.id}`;
      return tabShell(`tab-${tab.id}`, !viewing).max_w(560)
        .on_hover((isIn, cx) => {
          if (this.marquee.hover(mqKey, isIn, cx)) cx.notify();
        })
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          if (viewing) run("tab.select", { id: tab.id });
          else if (e.click_count === 2) run("tab.rename", { id: tab.id });
        })
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tab.id, space: space.id } } });
        })
        .when(show.status, el => el.child(statusGlyph))
        .when(show.logo && Boolean(program?.icon), el => el.child(program.tint
          ? svg(program.icon).size(15).flex_none().text_color(t.muted)
          : image(program.icon).size(15).flex_none()))
        .when(show.space, el => el
          .child(div().max_w(160).truncate().text_color(t.muted).child(space.name))
          .child(div().text_color(t.dim).flex_none().child("/")))
        .child(this.marquee.render(mqKey, name, el => el.max_w(320).min_w(0),
          el => el.text_color(viewing ? t.muted : t.foreground).when(!viewing, e => e.font_semibold())))
        .child(tabClose(`close-${tab.id}`, close));
    })();

    // The open file (one at a time), as the next tab in the strip.
    const fileTab = viewer && (() => {
      const want = shared(VIEWER_KEY);
      const name = want?.abs ? baseName(want.abs) : viewer.name;
      // A diff from the Changes panel shows the compare glyph instead of the file type.
      const icon = want?.diff ? { icon: "git-compare", color: "blocked" } : fileIcon(name);
      return tabShell("file-tab", viewing)
        .on_mouse_down("left", stop)
        .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); run("tab.close", { id: viewer.id }); })
        .on_click(() => run("tab.select", { id: viewer.id }))
        .child(svg(iconPath(icon.icon)).size(14).flex_none().text_color(t[icon.color] ?? t.muted))
        .child(div().max_w(220).truncate().text_color(viewing ? t.foreground : t.muted).when(viewing, el => el.font_semibold()).child(name))
        .child(tabClose("file-tab-close", (_e, cx) => { cx.stop_propagation(); run("tab.close", { id: viewer.id }); }));
    })();

    return h_flex().id("root").relative().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome)
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .children([
        // The bar's bottom line, first so the tabs paint over it.
        div().id("bar-line").absolute().left(0).right(0).bottom(0).h(1).bg(t.border),
        ...(left ? [left] : []),
        ...(fileTab ? [fileTab] : []),
        // New tab sits beside the strip, centred on the tabs (not the bar): they're bottom-anchored.
        iconButton("tab-new", "mods/ranch-topbar/plus.svg", 14, () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }), 24)
          .self_end().mb((TAB_H - 24) / 2).ml(2),
        h_flex().id("spacer").flex_1().min_w(0),
        ...(attentionPill ? [attentionPill] : []),
        ...(show.launch ? [launch("launch-sparkle", svg("mods/ranch-topbar/sparkle.svg").size(14),
          `Start agent with a task ${keySuffix("N")}`, () => this.launch())] : []),
        ...launchers,
        div().id("panel-divider").w(1).h(18).flex_none().mx(6).bg(t.border),
        panelButton("session", `Session details ${keySuffix("1")}`, "mods/ranch-topbar/session.svg"),
        panelButton("files", `Files ${keySuffix("2")}`, "mods/ranch-files/file.svg"),
        panelButton("changes", `Changes ${keySuffix("3")}`, "mods/ranch-changes/changes.svg"),
        panelButton("inbox", `Inbox ${keySuffix("5")}`, "mods/ranch-inbox/inbox.svg"),
        panelButton("settings", `Ranch settings ${keySuffix("4")}`, "mods/ranch-topbar/settings.svg"),
        ...w?.buttons ? [
          button("minimize", w.platform === "windows" ? svg("mods/ranch-topbar/win-min.svg").size(16) : "−", () => run("window.minimize")),
          button("maximize", w.platform === "windows" ? svg(`mods/ranch-topbar/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")),
          button("close-window", w.platform === "windows" ? svg("mods/ranch-topbar/win-close.svg").size(16) : svg("mods/ranch-topbar/close.svg").size(13), () => run("window.close")),
        ] : [],
      ]);
  }
}
