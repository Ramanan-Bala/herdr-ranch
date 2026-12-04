// Reading an agent's screen and navigating to it, through herdr-core (`hc`).
// Pure module (no imports): copied into every mod that uses it and tested in Node.

/** `hc read` with `lines` of history above the screen. */
export function readArgs(terminal, lines = 60) {
  return ["read", String(terminal), "--lines", String(Math.max(0, Math.floor(lines)))];
}

// Escape sequences, in case a reader hands back raw terminal text.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][0-9A-Za-z]|\u001b[=>]/g;

/**
 * The screen as lines: escape sequences removed, trailing spaces and blank
 * lines at the end dropped, at most `max` lines from the bottom.
 * @param {string} text  `hc read` output (or its JSON `text`)
 */
export function screenLines(text, max = 40) {
  const lines = String(text ?? "").replace(ANSI, "").replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines.slice(-max);
}

/** `hc read` output, plain or `--json` ({text} / {screen} / {lines}). */
export function readText(stdout) {
  const s = String(stdout ?? "");
  const t = s.trimStart();
  if (t.startsWith("{")) {
    try {
      const v = JSON.parse(t);
      if (typeof v.text === "string") return v.text;
      if (typeof v.screen === "string") return v.screen;
      if (Array.isArray(v.lines)) return v.lines.join("\n");
    } catch {}
  }
  return s;
}

/** Commands that show an agent: its space, its tab, then its pane. */
export function goToAgentCommands({ address, space, tab }) {
  const out = [];
  if (space) out.push(["space.select", { id: String(space) }]);
  if (tab) out.push(["tab.select", { id: String(tab) }]);
  if (address) out.push(["pane.focus", { terminal: String(address) }]);
  return out;
}
