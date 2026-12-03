// Ranch agent board (layouts/ranch-board.json): every agent as a card in
// Needs you / Working / Done / Idle, from the digest the sidebar's activity
// feed publishes. A click shows the agent in the tab block beside the board;
// Needs-you cards answer with Reply, Done cards open the Inbox to review.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, shared, run, openOverlay, agents } from "herdr";
import { DIGEST_KEY, digestName } from "./lib/inbox.js";
import { COLUMNS, boardColumns } from "./lib/board.js";
import { replyOverlay, goToAgentCommands } from "./lib/agent-io.js";
import { formatDuration } from "./lib/format.js";

/** Progress as at most 20 segments: true for the done share. */
function segments(done, total) {
  const n = Math.min(20, Math.max(1, total));
  const filled = Math.round((done / Math.max(1, total)) * n);
  return Array.from({ length: n }, (_, i) => i < filled);
}

export default class RanchBoard extends View {
  init(_props, cx) {
    // Times on the cards move on.
    cx.timer.every(30000, (cx) => cx.notify());
  }

  goTo(d) {
    for (const [name, args] of goToAgentCommands(d)) run(name, args);
  }

  card(t, d, now) {
    const program = agents().find((a) => a.address === d.address)?.program ?? null;
    const icon = program?.icon
      ? (program.tint ? svg(program.icon).size(14).flex_none().text_color(t.muted) : image(program.icon).size(14).flex_none())
      : null;
    const age = d.since ? formatDuration(now - d.since) : null;
    const btn = (id, label, go) => div().id(id).flex_none().h(20).px(7).flex().items_center().rounded(5).text_size(11)
      .border_1().border_color(t.border).text_color(t.foreground).cursor_pointer().hover((h) => h.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); go(); }).child(label);
    return v_flex().id(`bc-${d.address}`).flex_none().gap(4).p(10).rounded(8).border_1().border_color(t.border).bg(t.surface)
      .cursor_pointer().hover((h) => h.border_color(t.accent))
      .on_click(() => this.goTo(d))
      .child(h_flex().gap(6).items_center()
        .when(Boolean(icon), (e) => e.child(icon))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().child(digestName(d)))
        .when(Boolean(age), (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(age))))
      .child(div().truncate().text_size(11).text_color(t.dim).child([d.spaceName, d.branch].filter(Boolean).join(" · ") || d.address))
      .when(Boolean(d.current), (e) => e.child(div().truncate().text_size(11.5).text_color(t.muted).child(d.current)))
      .when(Boolean(d.total), (e) => e.child(h_flex().gap(6).items_center()
        // One segment per task (at most 20): filled for done ones.
        .child(h_flex().flex_1().gap(2).children(segments(d.done, d.total).map((on, i) =>
          div().id(`seg-${d.address}-${i}`).flex_1().h(4).rounded(2).bg(on ? (d.done === d.total ? t.done : t.working) : t.raised))))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(`${d.done}/${d.total}`))))
      .when(d.status === "blocked", (e) => e.child(h_flex().gap(4).child(btn(`bc-reply-${d.address}`, "Reply", () => openOverlay(replyOverlay(d.address))))))
      .when(d.status === "done", (e) => e.child(h_flex().gap(4).child(btn(`bc-review-${d.address}`, "Review", () => {
        this.goTo(d);
        run("layout.select", { stack: "panel-body", child: "inbox" });
        run("layout.show", { id: "panel" });
      }))));
  }

  render() {
    const t = theme();
    const now = Date.now();
    const cols = boardColumns(shared(DIGEST_KEY) ?? {});
    const dot = { blocked: t.blocked, working: t.working, done: t.done, idle: t.dim };
    return h_flex().id("ranch-board").size_full().p(10).gap(10).items_start().bg(t.background).text_color(t.foreground)
      .children(COLUMNS.map((c) => v_flex().id(`col-${c.id}`).flex_1().min_w(0).h_full().gap(8)
        .child(h_flex().flex_none().h(24).px(4).gap(6).items_center()
          .child(div().flex_none().size(7).rounded_full().bg(dot[c.id]))
          .child(div().text_size(12).font_semibold().text_color(t.muted).child(c.title))
          .child(div().text_size(11).text_color(t.dim).child(String(cols[c.id].length))))
        .child(v_flex().id(`col-body-${c.id}`).flex_1().min_h(0).overflow_y_scrollbar().gap(8)
          .when(!cols[c.id].length, (e) => e.child(div().px(4).text_size(11.5).text_color(t.dim).child(
            c.id === "blocked" ? "Nobody is waiting on you." : c.id === "working" ? "No agent is working." : c.id === "done" ? "Nothing to review." : "—")))
          .children(cols[c.id].map((d) => this.card(t, d, now))))));
  }
}
