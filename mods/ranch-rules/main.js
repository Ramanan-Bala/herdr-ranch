// Agent rules: edit the instruction files agents read (AGENTS.md, CLAUDE.md,
// their local and per-user versions) for the active space's repository, in a
// tab. Ranch's task-reporting block stays as Ranch wrote it (shown, not
// editable); RANCH.md is read-only. Saving writes only if the file didn't
// change on disk since it was opened (writeTextFile's snapshot check).
//   run("tab.new", { mod: "ranch-rules", name: "Agent rules", props: { machine } })
import { View, div } from "gpui-kit";
import { v_flex, h_flex, EditorState, Editor } from "gpui-base";
import { props, theme, settings, spaces, panes, exec, home, readTextFile, writeTextFile } from "herdr";
import { ruleFiles, splitRanchBlock, joinRanchBlock } from "./lib/rules.js";
import { homeCache } from "./lib/home.js";

export default class RanchRules extends View {
  init(_props, cx) {
    const p = props() ?? {};
    const active = spaces().find((s) => s.active);
    this.machine = "machine" in p ? p.machine ?? null : active?.machine ?? null;
    this.homeFor = homeCache(exec, home);
    this.files = [];
    this.pick = null;
    this.doc = null; // { file, original, block, exists }
    this.note = "";
    this.editor = null;
    this.locate(cx, active);
  }

  locate(cx, space) {
    cx.spawn(async (cx) => {
      let top = null;
      try {
        const tabs = new Set((space?.tabs ?? []).map((t) => t.id));
        const cwd = panes().find((pn) => tabs.has(pn.tab) && pn.cwd)?.cwd ?? space?.folder ?? null;
        if (cwd) {
          const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: this.machine });
          if (r.code === 0) top = r.stdout.trim();
        }
      } catch {}
      const userHome = await this.homeFor(this.machine).catch(() => null);
      this.top = top;
      this.files = ruleFiles(top, userHome);
      cx.notify();
      if (this.files.length) this.open(this.files[0], cx);
    });
  }

  open(file, cx) {
    if (this.dirty() && this.pick !== file.id) {
      this.note = "Save or revert first.";
      cx.notify();
      return;
    }
    this.pick = file.id;
    this.note = "";
    cx.spawn(async (cx) => {
      let text = null;
      try { text = await readTextFile(file.path, { on: this.machine }); } catch (e) { this.note = String(e?.message ?? e); }
      const { own, block } = splitRanchBlock(text ?? "");
      this.doc = { file, original: text, own, block, exists: text != null };
      this.editor?.release?.();
      const t = theme();
      this.editor = EditorState.new({
        language: "markdown", value: file.readonly ? text ?? "" : own, readonly: Boolean(file.readonly),
        font_family: settings()?.font_family,
        syntax: { heading: t.accent, strong: t.foreground, emphasis: t.muted, code: t.ansi2, quote: t.dim, list: t.ansi5, link: t.ansi4 },
      });
      this.editor.set_soft_wrap?.(true);
      cx.notify();
    });
  }

  dirty() {
    if (!this.doc || !this.editor || this.doc.file.readonly) return false;
    return (this.editor.value?.() ?? this.doc.own) !== this.doc.own;
  }

  save(cx) {
    if (!this.dirty()) return;
    const own = this.editor.value();
    const text = joinRanchBlock(own, this.doc.block);
    if (this.machine != null) {
      this.note = "Saving on another machine isn't supported yet: copy the text into the file there.";
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(this.doc.file.path, text, this.doc.original);
        this.doc = { ...this.doc, original: text, own, exists: true };
        this.note = "Saved. Agents read it at their next session start.";
      } catch (e) {
        this.note = /stale|changed|match/i.test(String(e?.message ?? e))
          ? "The file changed on disk since you opened it: reopen it to see the new text."
          : `Couldn't save: ${String(e?.message ?? e).split("\n")[0]}`;
      }
      cx.notify();
    });
  }

  revert(cx) {
    if (!this.doc) return;
    this.editor?.set_value?.(this.doc.own);
    this.note = "";
    cx.notify();
  }

  render() {
    const t = theme();
    const doc = this.doc;
    const btn = (id, label, go, primary, disabled) => div().id(id).flex_none().h(24).px(10).flex().items_center().rounded(6).text_size(12)
      .when(primary, (e) => e.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (e) => e.border_1().border_color(t.border).text_color(t.foreground))
      .when(disabled, (e) => e.opacity(0.45))
      .when(!disabled, (e) => e.cursor_pointer().hover((h) => h.opacity(0.85)).on_click((_e, cx) => go(cx)))
      .child(label);
    const groups = [["repo", "This project"], ["local", "This checkout"], ["user", "Every project"]];
    const side = v_flex().id("rules-files").w(240).flex_none().h_full().overflow_y_scrollbar().border_r(1).border_color(t.border)
      .bg(t.surface).p(8).gap(2)
      .child(div().px(6).pb(6).text_size(13).font_semibold().child("Agent rules"))
      .when(!this.files.length, (e) => e.child(div().px(6).text_size(11.5).text_color(t.dim).child("Looking for the project…")));
    for (const [scope, title] of groups) {
      const list = this.files.filter((f) => f.scope === scope);
      if (!list.length) continue;
      side.child(div().px(6).pt(8).pb(2).text_size(10.5).font_semibold().text_color(t.dim).child(title.toUpperCase()));
      for (const f of list) {
        side.child(v_flex().id(`rf-${f.id}`).px(6).py(4).rounded(5).cursor_pointer()
          .when(this.pick === f.id, (e) => e.bg(t.selected))
          .when(this.pick !== f.id, (e) => e.hover((h) => h.bg(t.hover)))
          .on_click((_e, cx) => this.open(f, cx))
          .child(div().truncate().text_size(12).child(f.label))
          .child(div().truncate().text_size(10.5).text_color(t.dim).child(f.hint)));
      }
    }
    const main = v_flex().id("rules-main").flex_1().min_w(0).h_full().bg(t.background);
    if (doc && this.editor) {
      main.child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted)
          .child(`${doc.file.path}${doc.exists ? "" : " (new file)"}${doc.file.readonly ? " · read-only" : ""}`))
        .when(!doc.file.readonly, (e) => e
          .child(btn("rules-revert", "Revert", (cx) => this.revert(cx), false, !this.dirty()))
          .child(btn("rules-save", "Save", (cx) => this.save(cx), true, !this.dirty()))))
        .child(div().flex_1().min_h(0).child(Editor.new(this.editor).size_full()));
      if (doc.block) {
        main.child(v_flex().id("rules-block").flex_none().max_h(140).overflow_y_scrollbar().border_t(1).border_color(t.border)
          .bg(t.surface).px(12).py(8).gap(2).text_size(11)
          .child(div().text_color(t.dim).child("Ranch's task-reporting block (kept as is; ranch-tasks install writes it):"))
          .children(doc.block.split("\n").slice(0, 40).map((l, i) => div().id(`rb-${i}`).text_color(t.muted).child(l || " "))));
      }
    } else {
      main.child(div().p(16).text_size(12).text_color(t.dim).child("Pick a file."));
    }
    if (this.note) main.child(div().flex_none().px(12).py(6).border_t(1).border_color(t.border).text_size(11.5).text_color(t.muted).child(this.note));
    return h_flex().id("ranch-rules").size_full().text_color(t.foreground).child(side).child(main);
  }
}
