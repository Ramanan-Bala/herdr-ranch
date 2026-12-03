// Undo an agent's turn: puts the worktree back to a turn checkpoint (taken
// when you sent the agent a prompt; adapters/checkpoint.js). Lists every file
// the undo would change before anything happens; nothing changes until Undo.
//   openOverlay({ mod: "ranch-undo", kind: "dialog", width: 560, height: 480,
//     props: { terminal: "t7", cwd: "/repo", machine: null } })
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, exec } from "herdr";
import {
  listCheckpointArgs, parseCheckpoints, undoPlan, undoCommands, unchangedPaths,
} from "./lib/checkpoints.js";
import { relativeTime } from "./lib/format.js";

const GIT = ["--no-optional-locks", "-c", "core.quotepath=off"];

export default class RanchUndo extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.terminal = p.terminal ?? null;
    this.cwd = p.cwd ?? null;
    this.on = p.machine ?? null;
    this.list = null; // checkpoints, newest first
    this.pick = 0;
    this.plan = null;
    this.error = "";
    this.state = "loading"; // loading | ready | working | done
    this.load(cx);
  }

  git(args) {
    return exec("git", [...GIT, ...args], { cwd: this.top ?? this.cwd, on: this.on, timeout: 30000 });
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: this.cwd, on: this.on });
        if (top.code !== 0) throw new Error("Not a git repository.");
        this.top = top.stdout.trim();
        const args = listCheckpointArgs(this.terminal);
        const r = args ? await this.git(args) : { code: 1, stdout: "" };
        this.list = r.code === 0 ? parseCheckpoints(r.stdout) : [];
        if (!this.list.length) this.state = "ready";
        else await this.planFor(0);
      } catch (e) {
        this.error = String(e?.message ?? e).split("\n")[0];
        this.state = "ready";
      }
      cx.notify();
    });
  }

  async planFor(i) {
    this.pick = i;
    this.plan = null;
    const ref = this.list[i].ref;
    const [diff, others, tree, tracked] = await Promise.all([
      this.git(["diff", "--name-status", "--no-renames", ref]),
      this.git(["ls-files", "--others", "--exclude-standard"]),
      this.git(["ls-tree", "-r", "--name-only", ref]),
      this.git(["ls-files"]),
    ]);
    if (diff.code !== 0) throw new Error((diff.stderr || "git diff failed").split("\n")[0]);
    const plan = undoPlan(diff.stdout, others.stdout, tree.stdout, tracked.code === 0 ? tracked.stdout : null);
    // Untracked files that still match the checkpoint have nothing to undo.
    const loose = new Set(others.stdout.split("\n").filter(Boolean));
    const check = plan.restore.filter((p) => loose.has(p)).slice(0, 400);
    if (check.length) {
      const [hash, ls] = await Promise.all([
        this.git(["hash-object", "--", ...check]),
        this.git(["ls-tree", ref, "--", ...check]),
      ]);
      if (hash.code === 0 && ls.code === 0) {
        const same = unchangedPaths(check, hash.stdout, ls.stdout);
        plan.restore = plan.restore.filter((p) => !same.has(p));
      }
    }
    this.plan = plan;
    this.state = "ready";
  }

  choose(i, cx) {
    if (this.state === "working" || i === this.pick) return;
    this.state = "loading";
    cx.notify();
    cx.spawn(async (cx) => {
      try { await this.planFor(i); } catch (e) { this.error = String(e?.message ?? e); this.state = "ready"; }
      cx.notify();
    });
  }

  undo(cx) {
    if (!this.plan || this.state !== "ready") return;
    this.state = "working";
    cx.notify();
    const ref = this.list[this.pick].ref;
    cx.spawn(async (cx) => {
      try {
        for (const args of undoCommands(ref, this.plan)) {
          const r = await this.git(args);
          if (r.code !== 0) throw new Error((r.stderr || r.stdout || "git failed").trim().split("\n")[0]);
        }
        this.state = "done";
      } catch (e) {
        this.error = String(e?.message ?? e).replace(/^Error: /, "");
        this.state = "ready";
      }
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const now = Date.now();
    const plan = this.plan;
    const count = plan ? plan.restore.length + plan.remove.length + plan.clean.length : 0;
    const rows = plan ? [
      ...plan.restore.map((p) => ["Restore", p, t.foreground]),
      ...plan.remove.map((p) => ["Remove", p, t.blocked]),
      ...plan.clean.map((p) => ["Delete", p, t.blocked]),
    ] : [];
    const btn = (id, label, go, primary, disabled) => div().id(id).flex_none().h(28).px(12).flex().items_center().rounded(6)
      .text_size(12)
      .when(primary, (e) => e.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (e) => e.border_1().border_color(t.border).text_color(t.foreground))
      .when(disabled, (e) => e.opacity(0.45))
      .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => go(cx)))
      .child(label);
    return v_flex().id("ranch-undo").size_full().p(16).gap(10).bg(t.popover).text_color(t.foreground).text_size(12)
      .child(h_flex().gap(8).items_center()
        .child(svg("mods/ranch-undo/rotate-ccw.svg").size(14).text_color(t.muted))
        .child(div().text_size(13.5).font_semibold().child("Undo the agent's last turn")))
      .child(div().text_size(11.5).text_color(t.muted).child(
        "Files go back to how they were when you sent the prompt. Changes made since by anyone, you included, are lost. Commits and branches are not touched."))
      .when(Boolean(this.list?.length), (e) => e.child(h_flex().gap(4).flex_wrap()
        .children(this.list.slice(0, 6).map((c, i) => div().id(`ck-${i}`).h(22).px(8).flex().items_center().rounded(5)
          .text_size(11).cursor_pointer()
          .when(i === this.pick, (x) => x.bg(t.selected).text_color(t.foreground))
          .when(i !== this.pick, (x) => x.text_color(t.muted).hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => this.choose(i, cx))
          .child(i === 0 ? `Last turn · ${relativeTime(now - c.at)}` : relativeTime(now - c.at))))))
      .child(v_flex().id("undo-files").flex_1().min_h(0).overflow_y_scrollbar().rounded(8).border_1().border_color(t.border)
        .bg(t.background).p(8).gap(2).text_size(11.5)
        .when(this.state === "loading", (e) => e.child(div().text_color(t.dim).child("Comparing with the checkpoint…")))
        .when(this.state !== "loading" && this.list && !this.list.length, (e) => e.child(div().text_color(t.dim)
          .child("No checkpoints for this agent yet. Ranch takes one each time you send it a prompt (task reporting must be set up).")))
        .when(this.state !== "loading" && Boolean(plan) && !count && this.state !== "done", (e) => e.child(div().text_color(t.dim)
          .child("Nothing changed since this checkpoint.")))
        .children(this.state === "loading" ? [] : rows.slice(0, 300).map(([what, path, color], i) => h_flex().id(`f-${i}`).gap(8)
          .child(div().flex_none().w(56).text_color(color).child(what))
          .child(div().flex_1().min_w(0).truncate().child(path))))
        .when(rows.length > 300, (e) => e.child(div().text_color(t.dim).child(`and ${rows.length - 300} more`))))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(this.error ? t.blocked : t.dim)
          .child(this.error || (this.state === "done" ? `Undone: ${count} file${count === 1 ? "" : "s"} put back.` : count ? `${count} file${count === 1 ? "" : "s"} will change.` : "")))
        .child(btn("undo-cancel", this.state === "done" ? "Close" : "Cancel", () => closeOverlay(props().overlay), false, false))
        .when(this.state !== "done", (e) => e.child(btn("undo-go", this.state === "working" ? "Undoing…" : "Undo", (cx) => this.undo(cx), true,
          !count || this.state !== "ready"))));
  }
}
