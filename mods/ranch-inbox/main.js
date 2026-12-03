// Ranch Inbox (right panel, ⌘⌥5 / Ctrl+Alt+5): every agent that wants
// something from you, in one list.
//  - Needs you: blocked agents, longest waiting first. Reply answers in place.
//  - To review: agents that finished. Open one to see its tasks, the files it
//    changed and its last lines; then Changes, Ask a reviewer, or Dismiss.
//  - Quiet: working agents with nothing reported for a while (settings).
//  - Recent: sessions whose terminal ended, with Resume where the agent can.
// It reads the digest the sidebar's activity feed publishes (lib/inbox.js).
// Nothing is sent to an agent or started without a click.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  theme, shared, setShared, run, exec, hc, spaces, layout, openOverlay, nextCommand, settings,
  window as appWindow,
} from "herdr";
import {
  DIGEST_KEY, RECENT_KEY, DISMISSED_KEY, inboxLists, digestName, pruneDismissed, resumeArgv,
} from "./lib/inbox.js";
import { replyOverlay, goToAgentCommands, readArgs, readText, screenLines, startReviewer } from "./lib/agent-io.js";
import { parseNumstat, numstatTotals } from "./lib/git.js";
import { formatDuration, relativeTime } from "./lib/format.js";
import { SETTINGS_KEY, resolveSettings } from "./lib/settings.js";
import { KNOWN_KEY } from "./lib/known-agents.js";
import { blockShown, PanelVisibility, windowShown } from "./lib/panels.js";
import { EdgeGrip } from "./lib/edge-grip.js";

const ICON = (n) => `mods/ranch-inbox/${n}.svg`;
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const DETAIL_TTL = 15000;

export default class RanchInbox extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.open = new Set(); // expanded review rows (addresses)
    this.details = new Map(); // address -> { at, files, totals, untracked, lines, error }
    this.notes = new Map(); // address -> one-line result of the last action
    this.busy = new Set();
    this.vis = new PanelVisibility(() => windowShown(appWindow()) && blockShown(layout(), { id: "inbox", mod: "ranch-inbox" }));
    // Relative times ("3m") move on; redraw only while shown.
    cx.timer.every(15000, (cx) => { if (this.vis.check()) cx.notify(); });
    cx.spawn(async (cx) => {
      for (;;) if ((await nextCommand()) === "focus") { this.handle.focus(); cx.notify(); }
    });
  }

  goTo(d) {
    for (const [name, args] of goToAgentCommands(d)) run(name, args);
  }

  /** Shows the agent and opens Changes beside it. */
  openChanges(d) {
    this.goTo(d);
    run("layout.select", { stack: "panel-body", child: "changes" });
    run("layout.show", { id: "panel" });
  }

  dismiss(d) {
    const digest = shared(DIGEST_KEY) ?? {};
    const next = { ...pruneDismissed(shared(DISMISSED_KEY), digest), [d.address]: d.since ?? null };
    setShared(DISMISSED_KEY, next);
    this.open.delete(d.address);
  }

  toggle(d, cx) {
    if (this.open.has(d.address)) this.open.delete(d.address);
    else {
      this.open.add(d.address);
      this.loadDetail(d, cx);
    }
    cx.notify();
  }

  /** Files changed (git, in the agent's folder) and the agent's last lines. */
  loadDetail(d, cx, force = false) {
    const have = this.details.get(d.address);
    if (!force && have && Date.now() - have.at < DETAIL_TTL) return;
    if (this.busy.has(`detail-${d.address}`)) return;
    this.busy.add(`detail-${d.address}`);
    cx.spawn(async (cx) => {
      const out = { at: Date.now(), files: [], totals: null, untracked: 0, lines: [], error: "" };
      try {
        if (d.cwd) {
          const opts = { cwd: d.cwd, on: d.machine ?? null, timeout: 15000 };
          const [num, others] = await Promise.all([
            exec("git", [...READ, "diff", "--numstat", "HEAD"], opts),
            exec("git", [...READ, "ls-files", "--others", "--exclude-standard"], opts),
          ]);
          if (num.code === 0) {
            out.files = parseNumstat(num.stdout);
            out.totals = numstatTotals(out.files);
          }
          if (others.code === 0) out.untracked = others.stdout.split("\n").filter(Boolean).length;
        }
        const r = await hc(readArgs(d.address, 20));
        if (r.code === 0) out.lines = screenLines(readText(r.stdout), 8);
      } catch (e) {
        out.error = String(e?.message ?? e).split("\n")[0];
      }
      this.details.set(d.address, out);
      this.busy.delete(`detail-${d.address}`);
      cx.notify();
    });
  }

  review(d, cx) {
    const key = `review-${d.address}`;
    if (this.busy.has(key)) return;
    this.busy.add(key);
    this.notes.set(d.address, "Starting a reviewer…");
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await startReviewer({ exec, hc, known: shared(KNOWN_KEY), agent: d });
      this.notes.set(d.address, r.ok
        ? `${r.reviewer} is reviewing${r.terminal ? ` (${r.terminal})` : ""}; its report goes to this agent.`
        : r.error);
      this.busy.delete(key);
      cx.notify();
    });
  }

  /** Resume in the space already open on that folder and machine, else a new space there. */
  resume(rec) {
    const argv = resumeArgv(rec.app, rec.sessionId);
    if (!argv) return;
    const machine = rec.machine ?? null;
    const sp = spaces().find((s) => (s.machine ?? null) === machine && rec.folder && s.folder === rec.folder);
    if (sp) run("tab.new", { space: sp.id, argv, folder: rec.folder });
    else run("space.new", { folder: rec.folder ?? undefined, machine: machine ?? "", argv });
  }

  forget(rec) {
    setShared(RECENT_KEY, (shared(RECENT_KEY) ?? []).filter((r) => r?.key !== rec.key));
  }

  // ---- building blocks ----

  section(id, title, count, rows, { action = null } = {}) {
    const t = theme();
    return v_flex().id(`sec-${id}`).flex_none().pt(10).pb(6)
      .child(h_flex().flex_none().h(24).px(6).gap(6).items_center()
        .child(div().text_size(11.5).font_semibold().text_color(t.muted).child(title))
        .when(count > 0, (e) => e.child(div().text_size(11).text_color(t.dim).child(String(count))))
        .child(div().flex_1())
        .when(Boolean(action), (e) => e.child(action)))
      .children(rows);
  }

  empty(text) {
    return div().flex_none().px(6).py(4).text_size(11.5).text_color(theme().dim).child(text);
  }

  iconBtn(id, icon, label, go) {
    const t = theme();
    return div().id(id).flex_none().size(20).rounded(4).flex().items_center().justify_center()
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); go(cx); })
      .child(svg(ICON(icon)).size(12));
  }

  textBtn(id, label, go, { primary = false, disabled = false } = {}) {
    const t = theme();
    return div().id(id).flex_none().h(22).px(8).flex().items_center().rounded(5).text_size(11.5)
      .when(primary, (e) => e.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (e) => e.border_1().border_color(t.border).text_color(t.foreground))
      .when(disabled, (e) => e.opacity(0.45))
      .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => go(cx)))
      .child(label);
  }

  dot(status) {
    const t = theme();
    const color = status === "blocked" ? t.blocked : status === "done" ? t.done : status === "working" ? t.working : t.dim;
    return div().flex_none().size(7).rounded_full().bg(color)
      .when(status === "blocked", (e) => e.loop("opacity", { from: 0.4, to: 1, period: 1200 }));
  }

  /** One agent line: status, name, where, a time, and actions on the right. */
  agentRow(id, d, { meta, actions, onClick = null, expanded = null }) {
    const t = theme();
    return h_flex().id(id).flex_none().min_h(30).px(6).gap(8).items_center().rounded(5)
      .hover((s) => s.bg(t.hover))
      .when(Boolean(onClick), (e) => e.cursor_pointer().on_click((_e, cx) => onClick(cx)))
      .when(expanded !== null, (e) => e.child(svg(ICON(expanded ? "chevron-down" : "chevron-right")).size(11).flex_none().text_color(t.dim)))
      .child(this.dot(d.status))
      .child(v_flex().flex_1().min_w(0).py(4)
        .child(div().truncate().text_size(12).text_color(t.foreground).child(digestName(d)))
        .child(div().truncate().text_size(11).text_color(t.dim).child(meta)))
      .child(h_flex().flex_none().gap(2).items_center().children(actions));
  }

  where(d) {
    return [d.program, d.spaceName, d.branch].filter(Boolean).join(" · ");
  }

  needsRow(d, now) {
    const waited = d.since ? formatDuration(now - d.since) : "";
    return this.agentRow(`needs-${d.address}`, d, {
      meta: [this.where(d), waited && `waiting ${waited}`].filter(Boolean).join(" · "),
      onClick: () => openOverlay(replyOverlay(d.address)),
      actions: [
        this.iconBtn(`needs-reply-${d.address}`, "reply", "Reply", () => openOverlay(replyOverlay(d.address))),
        this.iconBtn(`needs-go-${d.address}`, "arrow-right", "Go to the agent", () => this.goTo(d)),
      ],
    });
  }

  reviewRow(d, now) {
    const t = theme();
    const isOpen = this.open.has(d.address);
    const tasks = d.total ? `${d.done}/${d.total} tasks` : null;
    const ago = d.since ? relativeTime(now - d.since) : null;
    const row = this.agentRow(`review-${d.address}`, d, {
      meta: [this.where(d), tasks, ago].filter(Boolean).join(" · "),
      expanded: isOpen,
      onClick: (cx) => this.toggle(d, cx),
      actions: [
        this.iconBtn(`review-go-${d.address}`, "arrow-right", "Go to the agent", () => this.goTo(d)),
        this.iconBtn(`review-x-${d.address}`, "x", "Dismiss", (cx) => { this.dismiss(d); cx.notify(); }),
      ],
    });
    if (!isOpen) return row;
    const det = this.details.get(d.address);
    const font = settings()?.font_family ?? null;
    const files = det?.files ?? [];
    const sum = det?.totals;
    const note = this.notes.get(d.address);
    return v_flex().id(`review-wrap-${d.address}`).flex_none()
      .child(row)
      .child(v_flex().id(`review-detail-${d.address}`).flex_none().ml(25).mr(6).mb(6).gap(6).text_size(11.5)
        .when(Boolean(d.prompt), (e) => e.child(div().text_color(t.muted).child(`“${d.prompt}”`)))
        .child(div().text_color(t.dim).child(!det ? "Loading…"
          : !d.cwd ? "Folder unknown"
          : sum && sum.files
            ? `${sum.files} file${sum.files === 1 ? "" : "s"} changed · +${sum.add} −${sum.del}${det.untracked ? ` · ${det.untracked} new` : ""}`
            : det.untracked ? `${det.untracked} new file${det.untracked === 1 ? "" : "s"}` : "No uncommitted changes"))
        .children(files.slice(0, 6).map((f, i) => h_flex().id(`review-f-${d.address}-${i}`).gap(6)
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(f.path))
          .child(div().flex_none().text_color(t.done).child(f.add == null ? "bin" : `+${f.add}`))
          .child(div().flex_none().text_color(t.blocked).child(f.del == null ? "" : `−${f.del}`))))
        .when(files.length > 6, (e) => e.child(div().text_color(t.dim).child(`and ${files.length - 6} more`)))
        .when(Boolean(det?.lines?.length), (e) => e.child(v_flex().id(`review-lines-${d.address}`).rounded(6).border_1()
          .border_color(t.border).bg(t.background).p(6).text_size(11)
          .when(Boolean(font), (x) => x.font_family(font))
          .children(det.lines.map((l, i) => div().id(`review-l-${d.address}-${i}`).truncate().text_color(t.muted).child(l || " ")))))
        .child(h_flex().gap(6).flex_wrap()
          .child(this.textBtn(`review-changes-${d.address}`, "Open Changes", () => this.openChanges(d), { primary: true }))
          .child(this.textBtn(`review-ask-${d.address}`, "Ask a reviewer", (cx) => this.review(d, cx), { disabled: this.busy.has(`review-${d.address}`) }))
          .child(this.textBtn(`review-refresh-${d.address}`, "Refresh", (cx) => this.loadDetail(d, cx, true))))
        .when(Boolean(note), (e) => e.child(div().text_color(t.dim).child(note))));
  }

  quietRow(d) {
    return this.agentRow(`quiet-${d.address}`, d, {
      meta: [this.where(d), `quiet ${formatDuration(d.quiet)}`, d.current].filter(Boolean).join(" · "),
      onClick: () => openOverlay(replyOverlay(d.address)),
      actions: [
        this.iconBtn(`quiet-look-${d.address}`, "reply", "Look at its screen", () => openOverlay(replyOverlay(d.address))),
        this.iconBtn(`quiet-go-${d.address}`, "arrow-right", "Go to the agent", () => this.goTo(d)),
      ],
    });
  }

  recentRow(rec, now) {
    const t = theme();
    const canResume = Boolean(resumeArgv(rec.app, rec.sessionId)) && Boolean(rec.folder);
    const meta = [rec.program ?? rec.app, rec.spaceName ?? rec.folder, rec.total ? `${rec.done}/${rec.total} tasks` : null,
      rec.ended ? relativeTime(now - rec.ended) : null].filter(Boolean).join(" · ");
    return h_flex().id(`recent-${rec.key}`).flex_none().min_h(30).px(6).gap(8).items_center().rounded(5)
      .hover((s) => s.bg(t.hover))
      .child(div().flex_none().size(7).rounded_full().border_1().border_color(t.dim))
      .child(v_flex().flex_1().min_w(0).py(4)
        .child(div().truncate().text_size(12).text_color(t.muted).child(rec.title ?? "Session"))
        .child(div().truncate().text_size(11).text_color(t.dim).child(meta)))
      .child(h_flex().flex_none().gap(2).items_center()
        .when(canResume, (e) => e.child(this.iconBtn(`recent-resume-${rec.key}`, "rotate-ccw", "Resume this session", () => this.resume(rec))))
        .child(this.iconBtn(`recent-forget-${rec.key}`, "x", "Forget", () => this.forget(rec))));
  }

  render(cx) {
    this.grip ??= new EdgeGrip({
      id: "panel", side: "left", min: 280, max: 640, div, theme, run,
      width: () => this.grip.measured ?? 360,
    });
    return this.grip.wrap(this.renderBody(cx), theme().surface);
  }

  renderBody() {
    const t = theme();
    const now = Date.now();
    const digest = shared(DIGEST_KEY) ?? {};
    const quietMinutes = resolveSettings(shared(SETTINGS_KEY)).inbox.quietMinutes;
    const { needs, review, quiet } = inboxLists(digest, { dismissed: shared(DISMISSED_KEY) ?? {}, quietMinutes, now });
    const recent = (shared(RECENT_KEY) ?? []).filter((r) => r && r.key).slice(0, 20);
    return v_flex().id("ranch-inbox").size_full().min_h(0).overflow_y_scrollbar().bg(t.surface)
      .text_color(t.foreground).text_size(12.5).px(8).pt(12).pb(16).track_focus(this.handle)
      .on_key_down((e) => { if (e.key === "escape") run("pane.go", { direction: "left" }); })
      .child(h_flex().flex_none().px(6).pb(2).gap(8).items_center()
        .child(svg(ICON("inbox")).size(14).text_color(t.muted))
        .child(div().text_size(13).font_semibold().child("Inbox")))
      .child(this.section("needs", "Needs you", needs.length,
        needs.length ? needs.map((d) => this.needsRow(d, now)) : [this.empty("No agent is waiting for you.")]))
      .child(this.section("review", "To review", review.length,
        review.length ? review.map((d) => this.reviewRow(d, now)) : [this.empty("Finished agents show here until you dismiss them.")]))
      .when(quiet.length > 0, (e) => e.child(this.section("quiet", "Quiet", quiet.length, quiet.map((d) => this.quietRow(d)))))
      .child(this.section("recent", "Recent sessions", recent.length,
        recent.length ? recent.map((r) => this.recentRow(r, now)) : [this.empty("Sessions show here after their terminal closes.")],
        { action: recent.length ? this.textBtn("recent-clear", "Clear", () => setShared(RECENT_KEY, [])) : null }));
  }
}
