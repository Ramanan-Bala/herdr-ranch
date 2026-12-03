// Start-agent dialog: type a task, pick an agent, Enter. Starts the agent in a
// new tab (or, when "New worktree" is on and the space is in a git repo, a fresh
// worktree as a new space). Also: "Several agents" runs the same task on up to
// three agents, one worktree each, to compare (ranch-compare); "From issue"
// fills the task and branch from a GitHub issue; a nearly used limit window
// (ranch-usage) is called out with an agent that has room; "In background"
// keeps you where you are; "Attach" adds file paths to the task. Opened by ranch-topbar with
// openOverlay({ mod: "ranch-launch", kind: "dialog", width: 560, height: 380,
//   props: { space: "<space id>" } }); props().space missing: the active space.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  run,
  props,
  closeOverlay,
  openOverlay,
  theme,
  spaces,
  panes,
  exec,
  home,
  shared,
  setShared,
  knownAgents,
} from "herdr";
import * as herdrApi from "herdr";
import { SETTINGS_KEY, resolveSettings } from "./lib/settings.js";
import { KNOWN_KEY, KNOWN_ON_LAUNCH_MS, refreshKnownAgents } from "./lib/known-agents.js";
import {
  branchFromPrompt, worktreePath, launchOrder, launchDecision, bestOfBranches, pushCompare, COMPARE_KEY, BEST_OF_MAX,
  usageWarning, roomiestAgent, parseIssues, issueBranch, issuePrompt,
} from "./lib/launch.js";
import { runGh } from "./lib/git.js";
import { formatDuration } from "./lib/format.js";

const USAGE_KEY = "ranch-usage.state";
import { homeCache } from "./lib/home.js";

// Where a space is now: its first terminal's live folder, else where it was
// made — the worktree mod's place().
function place(s, all = panes()) {
  if (!s) return null;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

export default class RanchLaunch extends View {
  init(_props, cx) {
    const space = this.space();
    this.spaceId = props()?.space ?? space?.id ?? null;
    this.machine = space?.machine ?? null;

    this.text = "";
    this.input = InputState.new({ value: "", placeholder: "What should it do? (optional)" });
    this.input.on("change", (_e, cx) => {
      this.text = this.input.value();
      // The branch name follows the prompt until the person edits it.
      if (!this.branchEdited) {
        // set_value fires the branch input's own "change": don't count it as an edit.
        this.syncingBranch = true;
        this.branch.set_value(branchFromPrompt(this.text, Date.now()));
        this.syncingBranch = false;
      }
      this.error = "";
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.start(cx));
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();

    // Agents to offer: the shared knownAgents() answer (lib/known-agents.js).
    // None yet means ask now; an answer older than 5 min is re-checked in the
    // background so a just-installed agent shows up.
    this.known = shared(KNOWN_KEY) ?? null;
    cx.spawn(async (cx) => {
      try {
        const list = await refreshKnownAgents({
          knownAgents, shared, setShared, maxAge: this.known?.length ? KNOWN_ON_LAUNCH_MS : 0,
        });
        if (list) this.known = list;
      } catch {
        // A failed check isn't cached; the dialog still works without chips.
      }
      cx.notify();
    });
    // Default selection: the agent used last time, if it is still offered.
    this.picked = localStorage.getItem("lastAgent");
    // Several agents (best of N): the keys picked, in click order.
    this.multi = localStorage.getItem("multi") === "1";
    this.pickedSet = [];
    // Start without leaving the current tab (tab.new / space.new focus: false).
    this.background = localStorage.getItem("background") === "1";
    // The issue picker: null (closed) | { state: loading|ready|error, list, error }.
    this.issues = null;

    // Worktree state: is the space's folder in a git repo, and is that on?
    // probe: pending (looking) | repo | none | error, decided by launchDecision.
    this.probe = "pending";
    this.probeGen = 0;
    this.homeOk = undefined; // false once the remote home lookup failed
    this.worktree = localStorage.getItem("worktree") === "1";
    this.branchEdited = false;
    this.branch = InputState.new({ value: branchFromPrompt("", Date.now()) });
    this.branch.on("change", (_e, cx) => {
      if (this.syncingBranch) return;
      this.branchEdited = true;
      this.error = "";
      cx.notify();
    });
    this.busy = false;
    this.error = "";

    // The home lookup for the target machine, cached per view (lib/home.js):
    // sh first, cmd.exe on a Windows remote, failures remembered for a while.
    this.homeFor = homeCache(exec, () => home());
    this.probeRepo(cx, space);
  }

  /**
   * Finds the target folder's git toplevel. The generation token ignores a
   * completion from an older run; calling this again (target moved) bumps it
   * and resets the state, so a stale probe can't decide a new launch.
   */
  probeRepo(cx, space) {
    const gen = ++this.probeGen;
    this.probe = "pending";
    this.homeOk = undefined;
    cx.notify();
    cx.spawn(async (cx) => {
      const folder = place(space);
      if (!folder) { this.probe = "none"; cx.notify(); return; }
      try {
        const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on: this.machine });
        if (gen !== this.probeGen) return; // stale probe
        this.repoTop = r.code === 0 ? r.stdout.trim() : null;
        this.probe = this.repoTop ? "repo" : "none";
        if (this.probe === "repo") {
          try { this.homeOk = (await this.homeFor(this.machine)) != null; }
          catch { this.homeOk = false; }
        }
      } catch {
        this.repoTop = null;
        this.probe = "error";
      }
      cx.notify();
    });
  }

  /** The space this dialog targets: props().space, else the active one. */
  space() {
    const p = props() ?? {};
    return spaces().find((s) => s.id === p.space) ?? spaces().find((s) => s.active);
  }

  /** The agents to offer as chips, in Ranch settings order (lib/launch.js). */
  offered() {
    const known = shared(KNOWN_KEY) ?? this.known ?? [];
    const byKey = new Map(known.map((a) => [a.key, a]));
    const keys = launchOrder(resolveSettings(shared(SETTINGS_KEY)).agents, known);
    return keys.map((k) => byKey.get(k)).filter(Boolean);
  }

  chosen(offered) {
    const list = offered ?? this.offered();
    return list.find((a) => a.key === this.picked) ?? list[0] ?? null;
  }

  /** The agents this launch starts: the picked set with "Several agents", else the one chosen. */
  chosenAll(offered) {
    const list = offered ?? this.offered();
    if (this.multi) {
      const set = this.pickedSet.map((k) => list.find((a) => a.key === k)).filter(Boolean);
      if (set.length) return set;
    }
    const one = this.chosen(list);
    return one ? [one] : [];
  }

  clickChip(agent, cx) {
    if (this.multi) {
      const i = this.pickedSet.indexOf(agent.key);
      if (i >= 0) this.pickedSet.splice(i, 1);
      else if (this.pickedSet.length < BEST_OF_MAX) this.pickedSet.push(agent.key);
    } else this.picked = agent.key;
    this.error = "";
    cx.notify();
  }

  toggleMulti(cx) {
    this.multi = !this.multi;
    localStorage.setItem("multi", this.multi ? "1" : "0");
    if (this.multi && !this.pickedSet.length && this.chosen()) this.pickedSet = [this.chosen().key];
    // Several agents need their own checkouts.
    if (this.multi && !this.worktree) this.toggleWorktree(cx);
    cx.notify();
  }

  toggleBackground(cx) {
    this.background = !this.background;
    localStorage.setItem("background", this.background ? "1" : "0");
    cx.notify();
  }

  /** Lists the repository's open issues (gh), for "From issue". */
  openIssues(cx) {
    if (this.issues?.state === "loading") return;
    this.issues = { state: "loading", list: [], error: "" };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const gh = (cmd, args) => exec(cmd, args, { cwd: this.repoTop, on: this.machine, timeout: 30000 });
        const r = await runGh(gh, ["issue", "list", "--state", "open", "--limit", "30", "--json", "number,title,body,url,labels"]);
        if (r.missing) throw new Error("GitHub CLI (gh) not found.");
        if (r.code !== 0) throw new Error((r.stderr || "gh issue list failed").trim().split("\n")[0]);
        this.issues = { state: "ready", list: parseIssues(r.stdout), error: "" };
      } catch (e) {
        this.issues = { state: "error", list: [], error: String(e?.message ?? e) };
      }
      cx.notify();
    });
  }

  pickIssue(issue, cx) {
    const text = issuePrompt(issue);
    this.input.set_value(text);
    this.text = text;
    this.syncingBranch = true;
    this.branch.set_value(issueBranch(issue.number, issue.title));
    this.syncingBranch = false;
    this.branchEdited = true;
    if (!this.worktree) this.toggleWorktree(cx);
    this.issues = null;
    this.input.focus();
    cx.notify();
  }

  /** Adds picked file paths to the task (this computer only). */
  attach(cx) {
    if (typeof herdrApi.pickFiles !== "function") return;
    cx.spawn(async (cx) => {
      try {
        const files = await herdrApi.pickFiles({ prompt: "Attach", multiple: true });
        if (files?.length) {
          const quoted = files.map((f) => (/\s/.test(f) ? `"${f}"` : f)).join(" ");
          const text = [this.input.value().trim(), quoted].filter(Boolean).join(" ");
          this.input.set_value(text);
          this.text = text;
        }
      } catch {}
      this.input.focus();
      cx.notify();
    });
  }

  toggleWorktree(cx) {
    this.worktree = !this.worktree;
    localStorage.setItem("worktree", this.worktree ? "1" : "0");
    cx.notify();
  }

  cycle(cx, dir) {
    const list = this.offered();
    if (list.length < 2) return;
    const i = Math.max(0, list.findIndex((a) => a.key === this.picked));
    this.picked = list[(i + dir + list.length) % list.length].key;
    cx.notify();
  }

  key(e, cx) {
    if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); }
    else if (e.key === "down") { this.cycle(cx, 1); cx.stop_propagation(); }
    else if (e.key === "up") { this.cycle(cx, -1); cx.stop_propagation(); }
  }

  start(cx) {
    if (this.busy) return;
    const all = this.chosenAll();
    const agent = all[0];
    if (!agent) { this.error = "No agent to start."; cx.notify(); return; }
    if (all.length > 1) { this.startMany(cx, all); return; }
    const text = this.text.trim();
    localStorage.setItem("lastAgent", agent.key);
    const focus = this.background ? { focus: false } : {};

    const decision = launchDecision({ worktree: this.worktree, probe: this.probe, homeOk: this.homeOk });
    if (decision === "wait") {
      // Worktree mode on but the repo probe hasn't finished: never guess.
      this.error = "Checking repository…";
      cx.notify();
      return;
    }
    if (decision.startsWith("error:")) {
      this.error = {
        "error:no-repo": "This folder isn't in a git repository — turn off New worktree to start here.",
        "error:probe": "Couldn't check for a git repository.",
        "error:home": "Couldn't get the machine's home directory.",
      }[decision] ?? "Cannot start in a worktree.";
      cx.notify();
      return;
    }
    if (decision === "plain") {
      closeOverlay(props().overlay);
      run("tab.new", { space: this.spaceId, argv: agent.run, ...(text ? { task: text } : {}), ...focus });
      return;
    }

    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const branch = this.branch.value().trim();
        if (!branch) throw new Error("Name the new branch.");
        const userHome = await this.homeFor(this.machine);
        if (!userHome) throw new Error("Couldn't get the machine's home directory.");
        const path = worktreePath(userHome, this.repoTop, branch);
        const git = (args) =>
          exec("git", args, { cwd: this.repoTop, on: this.machine, timeout: 600000 });
        let r = await git(["worktree", "add", "-b", branch, path]);
        // The branch already exists: check it out into the new worktree instead.
        if (r.code !== 0 && /already exists/.test(r.stderr ?? "")) {
          r = await git(["worktree", "add", path, branch]);
        }
        if (r.code !== 0) {
          this.error = (r.stderr ?? "").trim().split("\n")[0] || "git worktree add failed.";
        } else {
          closeOverlay(props().overlay);
          run("space.new", { folder: path, argv: agent.run, machine: this.machine ?? "", ...(text ? { task: text } : {}), ...focus });
        }
      } catch (e) {
        this.error = String(e).replace(/^Error: /, "").split("\n")[0];
      }
      this.busy = false;
      cx.notify();
    });
  }

  /**
   * Best of N: the same task on each agent, one new worktree and space each
   * (branches "<branch>-<agent>"), remembered as a group for ranch-compare.
   */
  startMany(cx, all) {
    const text = this.text.trim();
    if (!text) { this.error = "Give the agents a task to compare."; cx.notify(); return; }
    const decision = launchDecision({ worktree: true, probe: this.probe, homeOk: this.homeOk });
    if (decision === "wait") { this.error = "Checking repository…"; cx.notify(); return; }
    if (decision !== "worktree") {
      this.error = decision === "error:no-repo" ? "Several agents need a git repository (one worktree each)." : "Can't create worktrees here.";
      cx.notify();
      return;
    }
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const branch = this.branch.value().trim();
        if (!branch) throw new Error("Name the branch.");
        const userHome = await this.homeFor(this.machine);
        if (!userHome) throw new Error("Couldn't get the machine's home directory.");
        const git = (args) => exec("git", args, { cwd: this.repoTop, on: this.machine, timeout: 600000 });
        const head = await git(["rev-parse", "HEAD"]);
        if (head.code !== 0) throw new Error("This repository has no commit to start from.");
        const base = head.stdout.trim();
        const branches = bestOfBranches(branch, all.map((a) => a.key));
        const members = [];
        for (const [i, agent] of all.entries()) {
          const path = worktreePath(userHome, this.repoTop, branches[i]);
          const r = await git(["worktree", "add", "-b", branches[i], path, base]);
          if (r.code !== 0) throw new Error(`${agent.name}: ${(r.stderr ?? "").trim().split("\n")[0] || "git worktree add failed"}`);
          members.push({ key: agent.key, name: agent.name, branch: branches[i], path });
        }
        const group = {
          id: `${Date.now().toString(36)}`, base, repoTop: this.repoTop, machine: this.machine ?? null,
          prompt: text.slice(0, 300), at: Date.now(), members,
        };
        setShared(COMPARE_KEY, pushCompare(shared(COMPARE_KEY), group));
        closeOverlay(props().overlay);
        for (const [i, m] of members.entries()) {
          const agent = all[i];
          // The first one comes forward (unless in background); the rest wait in their spaces.
          const focus = this.background || i > 0 ? { focus: false } : {};
          run("space.new", { folder: m.path, argv: agent.run, machine: this.machine ?? "", task: text, ...focus });
        }
        openOverlay({ mod: "ranch-compare", kind: "window", key: "ranch-compare", width: 720, height: 460, props: { group: group.id } });
      } catch (e) {
        this.error = String(e?.message ?? e).replace(/^Error: /, "").split("\n")[0];
      }
      this.busy = false;
      cx.notify();
    });
  }

  chip(t, agent, on) {
    const icon = agent.icon
      ? agent.tint
        ? svg(agent.icon).size(14).flex_none().text_color(t.muted)
        : image(agent.icon).size(14).flex_none()
      : div().text_size(10).flex_none().child(agent.key.slice(0, 2));
    return h_flex()
      .id(`agent-${agent.key}`)
      .h(28)
      .px(10)
      .gap(6)
      .items_center()
      .rounded(7)
      .border_1()
      .when(on, (el) => el.bg(t.selected).border_color(t.border).text_color(t.foreground))
      .when(!on, (el) => el.border_color(t.popover).text_color(t.muted).hover((h) => h.bg(t.hover)))
      .cursor_pointer()
      .on_click((_e, cx) => this.clickChip(agent, cx))
      .child(icon)
      .child(div().text_size(11.5).truncate().child(agent.name));
  }

  /** Small toggles and actions under the agent chips. */
  optionsRow(t, inRepo) {
    const toggle = (id, label, on, act) => h_flex().id(id).h(22).px(8).gap(6).items_center().rounded(5).cursor_pointer()
      .text_size(11.5).border_1()
      .when(on, (e) => e.bg(t.selected).border_color(t.border).text_color(t.foreground))
      .when(!on, (e) => e.border_color(t.popover).text_color(t.muted).hover((h) => h.bg(t.hover)))
      .on_click((_e, cx) => act(cx))
      .child(label);
    const local = this.machine == null && typeof herdrApi.pickFiles === "function";
    return h_flex().gap(4).flex_wrap().items_center()
      .when(inRepo, (e) => e.child(toggle("opt-multi", this.multi ? `Several agents (${this.pickedSet.length}/${BEST_OF_MAX})` : "Several agents", this.multi, (cx) => this.toggleMulti(cx))))
      .child(toggle("opt-bg", "In background", this.background, (cx) => this.toggleBackground(cx)))
      .when(inRepo, (e) => e.child(toggle("opt-issue", "From issue…", Boolean(this.issues), (cx) => {
        if (this.issues) { this.issues = null; cx.notify(); } else this.openIssues(cx);
      })))
      .when(local, (e) => e.child(toggle("opt-attach", "Attach files…", false, (cx) => this.attach(cx))));
  }

  /** A warning when a chosen agent's limit window is nearly used, with one that has room. */
  usageLine(offered) {
    const t = theme();
    const states = shared(USAGE_KEY) ?? {};
    const nowSec = Math.floor(Date.now() / 1000);
    for (const agent of this.chosenAll(offered)) {
      const w = usageWarning(states, agent.key, nowSec);
      if (!w) continue;
      const resets = w.resetsAt ? ` (resets in ${formatDuration((w.resetsAt - nowSec) * 1000)})` : "";
      const alt = this.multi ? null : roomiestAgent(states, offered.map((a) => a.key), nowSec, agent.key);
      const altAgent = alt ? offered.find((a) => a.key === alt) : null;
      return h_flex().id("usage-warn").gap(6).items_center().text_size(11.5)
        .child(div().flex_none().size(6).rounded_full().bg(t.ansi3))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted)
          .child(`${agent.name}: ${w.window} limit ${w.percent}% used${resets}.`))
        .when(Boolean(altAgent), (e) => e.child(div().id("usage-switch").flex_none().text_color(t.accent).cursor_pointer()
          .on_click((_e, cx) => { this.picked = altAgent.key; cx.notify(); })
          .child(`Use ${altAgent.name}`)));
    }
    return null;
  }

  /** The open issues to start from (From issue…). */
  issueList(t) {
    const st = this.issues;
    return v_flex().id("issue-list").max_h(150).overflow_y_scrollbar().rounded(8).border_1().border_color(t.border)
      .bg(t.background).p(4).text_size(11.5)
      .when(st.state === "loading", (e) => e.child(div().p(6).text_color(t.dim).child("Loading open issues…")))
      .when(st.state === "error", (e) => e.child(div().p(6).text_color(t.blocked).child(st.error)))
      .when(st.state === "ready" && !st.list.length, (e) => e.child(div().p(6).text_color(t.dim).child("No open issues.")))
      .children(st.list.map((i) => h_flex().id(`issue-${i.number}`).h(26).px(6).gap(8).items_center().rounded(5)
        .cursor_pointer().hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => this.pickIssue(i, cx))
        .child(div().flex_none().text_color(t.dim).child(`#${i.number}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(i.title))
        .when(i.labels.length > 0, (e) => e.child(div().flex_none().max_w(120).truncate().text_color(t.dim).child(i.labels.slice(0, 2).join(", "))))));
  }

  render() {
    const t = theme();
    const offered = this.offered();
    const inRepo = this.probe === "repo";
    return v_flex()
      .id("ranch-launch")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(18)
      .gap(12)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(div().flex_1().min_w(0).text_size(13.5).font_semibold().child("Start an agent"))
          .child(div().flex_none().truncate().text_size(11.5).text_color(t.dim)
            .child(this.space() ? `in ${this.space().name}` : "")),
      )
      .child(
        Input.new(this.input)
          .h(38)
          .px(10)
          .rounded(8)
          .border_1()
          .border_color(this.inputFocused ? t.accent : t.input)
          .bg(t.background)
          .text_size(12.8)
          .text_color(t.foreground),
      )
      .when(offered.length > 0, (el) =>
        el.child(h_flex().gap(6).flex_wrap().children(offered.map((a) => this.chip(t, a,
          this.multi ? this.pickedSet.includes(a.key) : a.key === this.chosen(offered)?.key)))))
      .child(this.optionsRow(t, inRepo))
      .when(Boolean(this.usageLine(offered)), (el) => el.child(this.usageLine(offered)))
      .when(Boolean(this.issues), (el) => el.child(this.issueList(t)))
      .when(inRepo, (el) =>
        el.child(
          h_flex()
            .items_center()
            .gap(10)
            .child(
              h_flex()
                .id("launch-worktree")
                .gap(8)
                .items_center()
                .cursor_pointer()
                .on_click((_e, cx) => this.toggleWorktree(cx))
                .child(
                  div()
                    .size(16)
                    .flex_none()
                    .rounded(4)
                    .border(1)
                    .border_color(this.worktree ? t.accent : t.border)
                    .when(this.worktree, (el) => el.bg(t.accent).flex().items_center().justify_center()
                      .child(svg("mods/ranch-launch/check.svg").size(11).text_color(t.background))),
                )
                .child(div().flex_none().text_size(12).text_color(this.worktree ? t.foreground : t.muted).child("New worktree")),
            )
            .when(this.worktree, (el) =>
              el.child(
                Input.new(this.branch)
                  .h(30)
                  .px(8)
                  .flex_1()
                  .min_w(0)
                  .rounded(6)
                  .border_1()
                  .border_color(t.input)
                  .bg(t.background)
                  .text_size(11.5)
                  .text_color(t.foreground),
              ),
            ),
        ))
      .when(Boolean(this.error), (el) =>
        el.child(div().truncate().text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(
        h_flex()
          .items_center()
          .gap(10)
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
            .child("↵ start · ↑↓ agent · esc close"))
          .child(
            h_flex()
              .id("launch-start")
              .h(30)
              .px(14)
              .items_center()
              .rounded(8)
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .text_size(12.5)
              .font_medium()
              .when(!this.busy, (el) => el.cursor_pointer().hover((h) => h.opacity(0.88)).on_click((_e, cx) => this.start(cx)))
              .when(this.busy, (el) => el.opacity(0.6))
              .child(this.busy ? "Creating worktree…" : this.chosenAll(offered).length > 1 ? `Start ${this.chosenAll(offered).length} agents` : "Start"),
          ),
      );
  }
}
