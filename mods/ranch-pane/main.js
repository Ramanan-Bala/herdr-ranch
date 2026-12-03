// Ranch pane header: one copy per pane of a split tab (the layout's
// main.content.pane.header). Shows the pane's agent and what it's on: status,
// program, session title or pane name, current task, task progress and
// branch, with Reply for a blocked agent and zoom on the right.
// Settings › Look › "Pane headers": on hover (drawn over the terminal) or always.
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { props, panes, shared, theme, run, openOverlay } from "herdr";
import { DIGEST_KEY, digestName } from "./lib/inbox.js";
import { replyOverlay } from "./lib/agent-io.js";

const ICON = (n) => `mods/ranch-pane/${n}.svg`;

export default class RanchPane extends View {
  init() {
    this.hovered = false;
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const pane = panes().find((x) => x.pane === p.pane) ?? null;
    const terminal = p.terminal ?? pane?.terminal ?? null;
    const d = terminal ? (shared(DIGEST_KEY) ?? {})[terminal] ?? null : null;
    const status = d?.status ?? pane?.status ?? null;
    const program = pane?.program ?? null;
    const name = pane?.name || (d ? digestName(d) : null) || pane?.title || program?.name || "Terminal";
    const branch = d?.branch ?? pane?.branch ?? null;
    const focused = Boolean(pane?.focused);
    const stop = (_e, cx) => cx.stop_propagation();
    const btn = (id, icon, label, go) => div().id(id).flex_none().size(18).rounded(4).flex().items_center().justify_center()
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(label)
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); go(); })
      .child(svg(ICON(icon)).size(11));
    const glyph = status === "working" ? svg(ICON("spinner")).size(11).flex_none().text_color(t.working).spin(900)
      : status === "blocked" ? div().flex_none().size(7).rounded_full().bg(t.blocked).loop("opacity", { from: 0.4, to: 1, period: 1200 })
      : status === "done" ? svg(ICON("check")).size(11).flex_none().text_color(t.done)
      : null;
    const logo = program?.icon
      ? (program.tint ? svg(program.icon).size(12).flex_none().text_color(t.muted) : image(program.icon).size(12).flex_none())
      : null;
    return h_flex().id("ranch-pane").size_full().px(8).gap(6).items_center().bg(t.surface).text_size(11.5)
      .border_b(1).border_color(t.border)
      .on_hover((isIn, cx) => { this.hovered = isIn; cx.notify(); })
      // A click on the header focuses its pane, as a click on the terminal would.
      .on_click(() => { if (p.pane) run("pane.focus", { pane: p.pane }); })
      .when(Boolean(glyph), (e) => e.child(glyph))
      .when(Boolean(logo), (e) => e.child(logo))
      .child(div().flex_shrink().min_w(0).truncate().text_color(focused ? t.foreground : t.muted)
        .when(focused, (e) => e.font_semibold()).child(name))
      .when(Boolean(d?.current), (e) => e.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${d.current}`)))
      .when(!d?.current, (e) => e.child(div().flex_1()))
      .when(Boolean(d?.total), (e) => e.child(div().flex_none().text_color(t.dim).child(`${d.done}/${d.total}`)))
      .when(Boolean(branch), (e) => e
        .child(svg(ICON("git-branch")).size(10).flex_none().text_color(t.dim))
        .child(div().flex_none().max_w(140).truncate().text_color(t.dim).child(branch)))
      .when(status === "blocked" && Boolean(terminal), (e) => e.child(btn("pane-reply", "reply", "Reply", () => openOverlay(replyOverlay(terminal)))))
      .when(this.hovered && Boolean(p.pane), (e) => e
        .child(btn("pane-zoom", "maximize", pane?.zoomed ? "Unzoom" : "Zoom", () => run("pane.zoom", { pane: p.pane }))));
  }
}
