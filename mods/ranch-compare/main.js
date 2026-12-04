// Compare agents (best of N from the Start-agent dialog): one column per agent
// with its status, its task progress, how far its worktree moved from the
// shared starting commit (files, lines, new files, commits), the files it
// touched, and Open / Remove worktree. Read-only until you click.
//   openOverlay({ mod: "ranch-compare", kind: "window", key: "ranch-compare",
//     width: 720, height: 460, props: { group: "<id>" } })
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, shared, setShared, exec, spaces, panes, run, openOverlay } from "herdr";
import { COMPARE_KEY } from "./lib/launch.js";
import { pickGroup, spaceForPath, memberSummary } from "./lib/compare.js";
import { parseNumstat, numstatTotals } from "./lib/git.js";
import { DIGEST_KEY, digestName } from "./lib/inbox.js";

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=off"];

export default class RanchCompare extends View {
  init(_props, cx) {
    this.groupId = props()?.group ?? null;
    this.stats = new Map(); // path -> { files, add, del, untracked, commits, list, at } | { error }
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
  }

  refresh(cx) {
    const { group } = pickGroup(shared(COMPARE_KEY), this.groupId);
    if (!group || this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      for (const m of group.members) {
        const opts = { cwd: m.path, on: group.machine ?? null, timeout: 20000 };
        try {
          const [num, others, count] = await Promise.all([
            exec("git", [...READ, "diff", "--numstat", group.base], opts),
            exec("git", [...READ, "ls-files", "--others", "--exclude-standard"], opts),
            exec("git", [...READ, "rev-list", "--count", `${group.base}..HEAD`], opts),
          ]);
          if (num.code !== 0) throw new Error((num.stderr || "git diff failed").trim().split("\n")[0]);
          const list = parseNumstat(num.stdout);
          const tot = numstatTotals(list);
          this.stats.set(m.path, {
            ...tot, list,
            untracked: others.code === 0 ? others.stdout.split("\n").filter(Boolean).length : 0,
            commits: count.code === 0 ? Number(count.stdout.trim()) || 0 : 0,
          });
        } catch (e) {
          this.stats.set(m.path, { error: /cannot change|No such file|not a git/i.test(String(e?.message ?? e)) ? "Worktree removed" : String(e?.message ?? e).split("\n")[0] });
        }
      }
      this.busy = false;
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const { list, group } = pickGroup(shared(COMPARE_KEY), this.groupId);
    const digest = shared(DIGEST_KEY) ?? {};
    const spaceList = spaces(), paneList = panes();
    const stop = (_e, cx) => cx.stop_propagation();
    const btn = (id, label, go) => div().id(id).flex_none().h(22).px(8).flex().items_center().rounded(5).text_size(11.5)
      .border_1().border_color(t.border).text_color(t.foreground).cursor_pointer().hover((h) => h.bg(t.hover))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); go(cx); }).child(label);
    const root = v_flex().id("ranch-compare").size_full().p(14).gap(10).bg(t.popover).text_color(t.foreground).text_size(12);
    const head = h_flex().gap(8).items_center()
      .child(div().text_size(13.5).font_semibold().child("Compare agents"))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(group ? `“${group.prompt}”` : ""))
      .child(div().id("compare-close").flex_none().size(20).rounded(4).flex().items_center().justify_center()
        .text_color(t.dim).hover((h) => h.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); closeOverlay(props().overlay); })
        .child(svg("mods/ranch-compare/x.svg").size(12)));
    root.child(head);
    if (!group) return root.child(div().text_color(t.dim).child("No comparisons yet. In Start agent, turn on Several agents."));
    if (list.length > 1) {
      root.child(h_flex().gap(4).flex_wrap().children(list.map((g) => div().id(`grp-${g.id}`).h(20).px(7).flex().items_center()
        .rounded(5).text_size(11).cursor_pointer()
        .when(g.id === group.id, (e) => e.bg(t.selected).text_color(t.foreground))
        .when(g.id !== group.id, (e) => e.text_color(t.muted).hover((h) => h.bg(t.hover)))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); this.groupId = g.id; this.stats.clear(); this.refresh(cx); cx.notify(); })
        .child(g.prompt.slice(0, 28) || g.id))));
    }
    root.child(h_flex().id("compare-cols").flex_1().min_h(0).gap(10).items_start()
      .children(group.members.map((m) => {
        const sp = spaceForPath(spaceList, paneList, m.path, group.machine ?? null);
        const pane = sp ? paneList.find((p) => p.terminal && typeof p.cwd === "string" && p.cwd.startsWith(m.path) && p.program?.agent) : null;
        const d = pane ? digest[pane.terminal] ?? null : null;
        const st = this.stats.get(m.path);
        const status = d?.status ?? pane?.status ?? null;
        const color = status === "blocked" ? t.blocked : status === "working" ? t.working : status === "done" ? t.done : t.dim;
        return v_flex().id(`col-${m.key}`).flex_1().min_w(0).h_full().gap(6).p(10).rounded(8).border_1().border_color(t.border).bg(t.background)
          .child(h_flex().gap(6).items_center()
            .child(div().flex_none().size(7).rounded_full().bg(color))
            .child(div().flex_1().min_w(0).truncate().font_semibold().child(m.name)))
          .child(div().truncate().text_size(11).text_color(t.dim).child(m.branch))
          .when(Boolean(d), (e) => e.child(div().truncate().text_size(11).text_color(t.muted)
            .child([digestName(d), d.total ? `${d.done}/${d.total} tasks` : null].filter(Boolean).join(" · "))))
          .child(div().text_size(11.5).text_color(st?.error ? t.blocked : t.foreground).child(memberSummary(st)))
          .child(v_flex().id(`files-${m.key}`).flex_1().min_h(0).overflow_y_scrollbar().gap(1).text_size(11)
            .children((st?.list ?? []).slice(0, 40).map((f, i) => h_flex().id(`cf-${m.key}-${i}`).gap(4)
              .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(f.path))
              .child(div().flex_none().text_color(t.done).child(f.add == null ? "bin" : `+${f.add}`))
              .child(div().flex_none().text_color(t.blocked).child(f.del == null ? "" : `−${f.del}`)))))
          .child(h_flex().gap(4).flex_wrap()
            .when(Boolean(sp), (e) => e
              .child(btn(`open-${m.key}`, "Open", () => run("space.select", { id: sp.id })))
              .child(btn(`rm-${m.key}`, "Remove…", () => openOverlay({ mod: "worktree", kind: "dialog", props: { space: sp.id, action: "remove" } }))))
            .when(!sp && !st?.error, (e) => e.child(btn(`reopen-${m.key}`, "Open space", () => run("space.new", { folder: m.path, machine: group.machine ?? "" })))));
      })));
    root.child(h_flex().gap(8).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child("From the same commit. Pick the one you like, then remove the other worktrees."))
      .child(btn("compare-forget", "Forget this comparison", (cx) => {
        setShared(COMPARE_KEY, (shared(COMPARE_KEY) ?? []).filter((g) => g?.id !== group.id));
        this.groupId = null;
        cx.notify();
      })));
    return root;
  }
}
