// Ranch notifications (the layout root's "toast": "ranch-toast"): Herdr's own
// notifications and every notify(), drawn in Ranch's style. An agent's toast
// shows its icon, its session and current task, how many others wait, and
// Go to / Reply. Hovering keeps it open; it closes itself after its timeout.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, theme, run, shared, agents, openOverlay } from "herdr";
import { DIGEST_KEY, digestName } from "./lib/inbox.js";
import { replyOverlay } from "./lib/agent-io.js";
import { toastTerminal, toastTimeout, toastContext } from "./lib/toast.js";

const ICON = (n) => `mods/ranch-toast/${n}.svg`;

export default class RanchToast extends View {
  init(_props, cx) {
    this.hovered = false;
    const p = props() ?? {};
    this.terminal = toastTerminal(p.action);
    const agent = this.terminal ? agents().find((a) => a.address === this.terminal) : null;
    this.until = Date.now() + toastTimeout(p, agent?.status === "blocked");
    cx.timer.every(500, () => {
      if (this.hovered) this.until = Math.max(this.until, Date.now() + 2500);
      else if (Date.now() >= this.until) this.close();
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    closeOverlay(props()?.overlay);
  }

  go() {
    const a = props()?.action;
    if (a?.name) run(a.name, a.args ?? {});
    this.close();
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const digest = shared(DIGEST_KEY) ?? {};
    const agent = this.terminal ? agents().find((a) => a.address === this.terminal) ?? null : null;
    const d = this.terminal ? digest[this.terminal] ?? null : null;
    const blocked = agent?.status === "blocked";
    const level = p.level ?? "info";
    const accent = blocked ? t.blocked : level === "error" ? t.blocked : level === "warning" ? t.ansi3
      : level === "success" || agent?.status === "done" ? t.done : t.accent;
    const program = agent?.program ?? null;
    const icon = program?.icon
      ? (program.tint ? svg(program.icon).size(18).text_color(t.muted) : image(program.icon).size(18))
      : typeof p.icon === "string" && p.icon
        ? image(p.icon).size(18)
        : svg(ICON(level === "success" ? "check" : level === "info" ? "info" : "alert")).size(16).text_color(accent);
    const context = this.terminal ? toastContext(d, digest) : "";
    const title = p.title ?? (d ? digestName(d) : "Herdr");
    const stop = (_e, cx) => cx.stop_propagation();
    const btn = (id, label, go, primary = false) => div().id(id).flex_none().h(22).px(8).flex().items_center().rounded(5)
      .text_size(11.5).cursor_pointer()
      .when(primary, (e) => e.bg(t.solid).text_color(t.solid_foreground))
      .when(!primary, (e) => e.border_1().border_color(t.border).text_color(t.foreground))
      .hover((s) => s.opacity(0.85))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); go(); })
      .child(label);
    return h_flex().id("ranch-toast").size_full().p(12).gap(10).items_start().bg(t.popover).text_color(t.foreground)
      .border_l(3).border_color(accent)
      .cursor_pointer()
      .on_hover((isIn, cx) => { this.hovered = isIn; cx.notify(); })
      .on_click(() => this.go())
      .child(div().flex_none().pt(1).child(icon))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(12.5).font_semibold().child(title))
        .when(Boolean(p.body), (e) => e.child(div().text_size(11.5).text_color(t.muted).truncate().child(p.body)))
        .when(Boolean(context), (e) => e.child(div().truncate().text_size(11).text_color(t.dim).child(context)))
        .when(Boolean(p.action?.name) || blocked, (e) => e.child(h_flex().pt(4).gap(6)
          .when(blocked && Boolean(this.terminal), (x) => x.child(btn("toast-reply", "Reply", () => {
            openOverlay(replyOverlay(this.terminal));
            this.close();
          }, true)))
          .when(Boolean(p.action?.name), (x) => x.child(btn("toast-go", "Go to", () => this.go()))))))
      .child(div().id("toast-close").flex_none().size(18).rounded(4).flex().items_center().justify_center()
        .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); this.close(); })
        .child(svg(ICON("x")).size(11)));
  }
}
