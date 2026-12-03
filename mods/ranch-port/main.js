// Preview a port: the ports listening on a machine, each with Open. On this
// computer Open goes straight to http://localhost:<port>; on another machine
// it first starts an SSH tunnel (ssh -N -L) in a background terminal, then
// opens the same URL. The tunnel stays until you end its terminal.
//   openOverlay({ mod: "ranch-port", kind: "dialog", width: 460, height: 380, props: { machine: null } })
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, exec, hc, spaces, window as appWindow } from "herdr";
import { parseLsofListen } from "./lib/sysstats.js";
import { parseSsListen, distinctPorts, portNumber, previewUrl, openerCommand, tunnelArgs } from "./lib/ports.js";

export default class RanchPort extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.machine = "machine" in p ? p.machine ?? null : spaces().find((s) => s.active)?.machine ?? null;
    this.ports = null;
    this.error = "";
    this.note = "";
    this.input = InputState.new({ value: "", placeholder: "Port, e.g. 3000" });
    this.input.on("submit", (_e, cx) => { const n = portNumber(this.input.value()); if (n) this.open(n, cx); });
    this.load(cx);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      const on = this.machine;
      let list = null;
      try {
        if (appWindow()?.platform === "windows" && on == null) {
          const ns = await exec("netstat", ["-ano", "-p", "TCP"], { timeout: 8000 });
          list = ns.code === 0 ? ns.stdout.split("\n")
            .map((l) => /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+\S+\s+(\d+)/i.exec(l))
            .filter(Boolean).map((m) => ({ port: Number(m[1]), pid: Number(m[2]), command: "" })) : null;
        } else {
          const r = await exec("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"], { on, timeout: 8000 }).catch(() => null);
          if (r && r.code === 0) list = parseLsofListen(r.stdout);
          else {
            const ss = await exec("ss", ["-Hltnp"], { on, timeout: 8000 }).catch(() => null);
            if (ss && ss.code === 0) list = parseSsListen(ss.stdout);
          }
        }
        if (!list) this.error = "Couldn't list ports (no lsof or ss there). Type a port below.";
      } catch (e) {
        this.error = String(e?.message ?? e).split("\n")[0];
      }
      this.ports = distinctPorts(list ?? []);
      cx.notify();
    });
  }

  openUrl(url) {
    const [cmd, args] = openerCommand(appWindow()?.platform, url);
    exec(cmd, args).catch(() => {});
  }

  open(port, cx) {
    const url = previewUrl(port);
    if (this.machine == null) {
      this.openUrl(url);
      closeOverlay(props().overlay);
      return;
    }
    const args = tunnelArgs(this.machine, port);
    if (!args) { this.error = "This machine's name isn't an ssh host Ranch can use."; cx.notify(); return; }
    this.note = `Starting a tunnel to ${this.machine}:${port}…`;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await hc(args).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
      // A tunnel by that name already running is fine: reuse it.
      if (r.code !== 0 && !/already|exists|in use/i.test(r.stderr ?? "")) {
        this.error = (r.stderr || "hc run failed").trim().split("\n")[0];
        this.note = "";
        cx.notify();
        return;
      }
      await cx.sleep(1500);
      this.openUrl(url);
      this.note = `Tunnel open: ${url} → ${this.machine}:${port}. End its terminal to close it.`;
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const where = this.machine ?? "this computer";
    return v_flex().id("ranch-port").size_full().p(16).gap(10).bg(t.popover).text_color(t.foreground).text_size(12)
      .child(div().text_size(13.5).font_semibold().child(`Preview a port on ${where}`))
      .child(v_flex().id("port-list").flex_1().min_h(0).overflow_y_scrollbar().rounded(8).border_1().border_color(t.border)
        .bg(t.background).p(4)
        .when(this.ports === null, (e) => e.child(div().p(6).text_color(t.dim).child("Looking for listening ports…")))
        .when(Array.isArray(this.ports) && !this.ports.length && !this.error, (e) => e.child(div().p(6).text_color(t.dim).child("Nothing is listening.")))
        .children((this.ports ?? []).map((p) => h_flex().id(`port-${p.port}`).h(28).px(8).gap(8).items_center().rounded(5)
          .cursor_pointer().hover((h) => h.bg(t.hover))
          .on_click((_e, cx) => this.open(p.port, cx))
          .child(div().flex_none().w(56).font_medium().child(`:${p.port}`))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(p.command || ""))
          .child(div().flex_none().text_color(t.accent).child("Open")))))
      .child(h_flex().gap(8).items_center()
        .child(Input.new(this.input).flex_1().h(28).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(12))
        .child(div().id("port-open").flex_none().h(28).px(12).flex().items_center().rounded(6).bg(t.solid).text_color(t.solid_foreground)
          .cursor_pointer().on_click((_e, cx) => { const n = portNumber(this.input.value()); if (n) this.open(n, cx); })
          .child("Open")))
      .child(div().truncate().text_size(11.5).text_color(this.error ? t.blocked : t.dim)
        .child(this.error || this.note || (this.machine ? "Opens through an SSH tunnel from this computer." : "Opens in your browser.")));
  }
}
