// Reply to an agent without switching to it: its last lines (hc read), the
// choices its prompt offers as buttons, Enter / Esc, and a line of text.
// Nothing is typed into the agent until the person clicks or presses Enter.
//
// Opened as a dialog by the sidebar card's Reply action, the Inbox, the pane
// header, the toast and the board:
//   openOverlay({ mod: "ranch-reply", kind: "dialog", width: 640, height: 460,
//     props: { terminal: "t7" } })
// With props.text (a CI brief, a review request) it shows that text as a
// preview with an optional note, and one Send.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, agents, settings, hc } from "herdr";
import { readArgs, readText, screenLines, promptOptions, keysArgs, sendArgs } from "./lib/agent-io.js";

const REFRESH_MS = 1500;

export default class RanchReply extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.terminal = p.terminal ?? null;
    this.preset = typeof p.text === "string" && p.text ? p.text : null;
    this.lines = [];
    this.error = "";
    this.sending = false;
    this.sent = "";
    this.input = InputState.new({ value: "", placeholder: this.preset ? "Add a note (optional)" : "Type a reply and press Enter" });
    this.input.on("submit", (_e, cx) => this.sendText(cx));
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    this.read(cx);
    // While open: the screen follows the agent. The copy closes with the dialog.
    cx.timer.every(REFRESH_MS, (cx) => this.read(cx));
  }

  agent() {
    return agents().find((a) => a.address === this.terminal) ?? null;
  }

  read(cx) {
    if (!this.terminal || this.reading) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(readArgs(this.terminal, 60));
        if (r.code === 0) { this.lines = screenLines(readText(r.stdout), 40); this.error = ""; }
        else this.error = (r.stderr || "Couldn't read the terminal.").trim().split("\n")[0];
      } catch (e) {
        this.error = String(e?.message ?? e).split("\n")[0];
      }
      this.reading = false;
      cx.notify();
    });
  }

  run(cx, args, done, after) {
    if (this.sending) return;
    this.sending = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(args);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout || "hc failed").trim().split("\n")[0]);
        this.sent = done;
        after?.();
      } catch (e) {
        this.error = String(e?.message ?? e).replace(/^Error: /, "");
      }
      this.sending = false;
      await cx.sleep(400);
      this.read(cx);
      cx.notify();
    });
  }

  press(cx, key, label) {
    this.run(cx, keysArgs(this.terminal, [key]), `Pressed ${label}`);
  }

  sendText(cx) {
    const note = this.input.value().trim();
    const text = this.preset ? [this.preset, note].filter(Boolean).join("\n\n") : note;
    if (!text) return;
    const blocked = this.agent()?.status === "blocked";
    this.run(cx, sendArgs(this.terminal, text, { blocked }), "Sent", () => {
      this.input.set_value("");
      if (this.preset) closeOverlay(props().overlay);
    });
  }

  button(t, id, label, onClick, { primary = false, selected = false } = {}) {
    return h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(6).text_size(11.5).cursor_pointer()
      .when(primary, (e) => e.bg(t.solid).text_color(t.solid_foreground).hover((h) => h.opacity(0.88)))
      .when(!primary, (e) => e.border_1().border_color(selected ? t.accent : t.border).bg(t.background)
        .text_color(t.foreground).hover((h) => h.bg(t.hover)))
      .when(this.sending, (e) => e.opacity(0.5))
      .on_click((_e, cx) => { if (!this.sending) onClick(cx); })
      .child(div().truncate().child(label));
  }

  render() {
    const t = theme();
    const agent = this.agent();
    const options = this.preset ? [] : promptOptions(this.lines);
    const status = agent?.status ?? null;
    const statusText = !agent ? "Not an agent terminal (or it ended)"
      : status === "blocked" ? "Needs you" : status === "working" ? "Working" : status === "done" ? "Done" : "Idle";
    const statusColor = status === "blocked" ? t.blocked : status === "working" ? t.working : status === "done" ? t.done : t.dim;
    const font = settings()?.font_family;
    return v_flex().id("ranch-reply").size_full().p(14).gap(10).bg(t.popover).text_color(t.foreground)
      .child(h_flex().gap(8).items_center()
        .child(svg("mods/ranch-reply/message-square-reply.svg").size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold()
          .child(agent ? `${agent.program?.name ?? "Agent"} · ${agent.tab_name}` : this.terminal ?? "No terminal"))
        .child(div().flex_none().size(7).rounded_full().bg(statusColor))
        .child(div().flex_none().text_size(11.5).text_color(statusColor).child(statusText)))
      // The agent's screen, bottom-aligned: what it's asking.
      .child(v_flex().id("reply-screen").flex_1().min_h(0).overflow_y_scrollbar().rounded(8).border_1()
        .border_color(t.border).bg(t.background).p(8).text_size(11.5)
        .when(Boolean(font), (e) => e.font_family(font))
        .child(div().flex_1())
        .children(this.lines.map((line, i) => div().id(`line-${i}`).min_h(15).text_color(t.foreground).child(line || " "))))
      .when(Boolean(this.preset), (e) => e.child(v_flex().id("reply-preset").max_h(120).overflow_y_scrollbar().rounded(8)
        .border_1().border_color(t.border).bg(t.surface).p(8).text_size(11.5).text_color(t.muted)
        .children(this.preset.split("\n").slice(0, 80).map((l, i) => div().id(`pre-${i}`).min_h(15).child(l || " ")))))
      .when(options.length > 0, (e) => e.child(h_flex().gap(6).flex_wrap()
        .children(options.map((o) => this.button(t, `opt-${o.key}`, `${o.key}. ${o.label}`, (cx) => this.press(cx, o.key, o.label), { selected: o.selected })))))
      .child(h_flex().gap(8).items_center()
        .child(Input.new(this.input).flex_1().min_w(0).h(32).px(10).rounded(7).border_1().border_color(t.input)
          .bg(t.background).text_size(12).text_color(t.foreground))
        .when(!this.preset, (e) => e
          .child(this.button(t, "key-enter", "Enter", (cx) => this.press(cx, "enter", "Enter")))
          .child(this.button(t, "key-esc", "Esc", (cx) => this.press(cx, "esc", "Esc"))))
        .child(this.button(t, "send", this.sending ? "Sending…" : "Send", (cx) => this.sendText(cx), { primary: true })))
      .child(h_flex().gap(8).items_center().text_size(11)
        .child(div().flex_1().min_w(0).truncate().text_color(this.error ? t.blocked : t.dim)
          .child(this.error || this.sent || (this.preset ? "Sent only when you click Send." : "Buttons press the key in the agent's terminal.")))
        .child(div().flex_none().text_color(t.dim).child("esc close")));
  }
}
