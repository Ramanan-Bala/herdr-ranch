// Reading an agent's screen and answering it, through herdr-core (`hc`).
// Ranch only types into an agent when the person clicks: these helpers build
// the commands and read the answers. Pure module (no imports): copied into
// every mod that uses it and tested in Node.

/** `hc read` with `lines` of history above the screen. */
export function readArgs(terminal, lines = 60) {
  return ["read", String(terminal), "--lines", String(Math.max(0, Math.floor(lines)))];
}

/**
 * `hc send`: paste `text` and press Enter. A blocked agent is showing a
 * dialog, which hc won't type into without --force (the text then answers it).
 */
export function sendArgs(terminal, text, { blocked = false } = {}) {
  return ["send", ...(blocked ? ["--force"] : []), String(terminal), String(text)];
}

/** `hc keys`: press named keys (enter, esc, up, 1, y, ...). */
export function keysArgs(terminal, keys) {
  return ["keys", String(terminal), ...(Array.isArray(keys) ? keys : [keys]).map(String)];
}

/**
 * `hc run --bg` for a helper agent whose notes go to `parent` (Herdr types a
 * note into the parent when the helper needs attention or ends).
 * @param {{parent: string, cwd: string, argv: string[], name?: string, machine?: string|null}} o
 */
export function helperArgs({ parent, cwd, argv, name, machine }) {
  const out = ["run", "--bg", "--parent", String(parent), "--cwd", String(cwd)];
  if (machine) out.push("--on", String(machine));
  if (name) out.push("--name", String(name));
  out.push("--label", "ranch.helper=1", "--", ...argv.map(String));
  return out;
}

/** hc's name rule: 1–32 of a-z 0-9 - _. */
export function hcName(text, fallback = "helper") {
  const s = String(text ?? "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
  return s || fallback;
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

// "❯ 1. Yes", "  2) No", "› 3. Yes, and don't ask again"; box borders allowed.
const OPTION = /^[\s│┃|]*([❯›>▶→*])?\s*(\d)[.)]\s+(.+?)[\s│┃|]*$/;

/**
 * The choices an agent's prompt offers, read from the bottom of its screen:
 * a numbered menu (Claude Code, Codex, OpenCode permission prompts), else a
 * "(y/n)" question. Empty when nothing looks like a prompt.
 * @param {string[]} lines  screenLines()
 * @returns {Array<{key: string, label: string, selected: boolean}>}
 */
export function promptOptions(lines) {
  const tail = (lines ?? []).slice(-18);
  // The last run of consecutive numbered lines starting at 1.
  let best = [];
  let run = [];
  for (const line of tail) {
    const m = OPTION.exec(line);
    if (m && Number(m[2]) === run.length + 1) {
      run.push({ key: m[2], label: m[3].trim().slice(0, 80), selected: Boolean(m[1]) });
      continue;
    }
    if (m && m[2] === "1") {
      run = [{ key: "1", label: m[3].trim().slice(0, 80), selected: Boolean(m[1]) }];
      continue;
    }
    if (run.length >= 2) best = run;
    // A wrapped option line keeps the run going; anything else ends it.
    if (!(run.length && /^\s{3,}\S/.test(line) && !OPTION.test(line))) run = [];
  }
  if (run.length >= 2) best = run;
  if (best.length >= 2) return best.slice(0, 9);
  const last = tail.slice(-4).join("\n");
  if (/\(\s*y\s*\/\s*n\s*\)|\[\s*y\s*\/\s*n\s*\]/i.test(last)) {
    return [{ key: "y", label: "Yes", selected: false }, { key: "n", label: "No", selected: false }];
  }
  return [];
}

/**
 * A short brief for an agent about a failed CI check: which check, a link,
 * and the end of the failed log (bounded). The person previews and edits it
 * before it is sent.
 * @param {{name: string, url?: string|null, log?: string|null, branch?: string|null}} check
 */
export function ciBrief({ name, url, log, branch }, maxLines = 60) {
  const lines = String(log ?? "").replace(ANSI, "").split("\n").map((l) => l.replace(/\s+$/, "")).filter(Boolean);
  const tail = lines.slice(-maxLines);
  const out = [`CI check "${name}" failed${branch ? ` on ${branch}` : ""}.`];
  if (url) out.push(`Details: ${url}`);
  if (tail.length) out.push("", "End of the failed log:", "```", ...tail, "```");
  out.push("", "Find the cause, fix it, and run the relevant checks locally before pushing.");
  return out.join("\n");
}

/** A check's GitHub Actions run id, from its details URL (…/actions/runs/<id>/…). */
export function runIdFromUrl(url) {
  const m = /\/actions\/runs\/(\d+)/.exec(String(url ?? ""));
  return m ? m[1] : null;
}

/** The review prompt for a helper reviewer. */
export function reviewPrompt({ branch, base }) {
  const range = base ? `${base}...${branch ?? "HEAD"}` : branch ?? "HEAD";
  return [
    `Review the changes in ${range} (git diff ${range}). Read-only: don't edit files, commit or push.`,
    "Report real bugs and risky changes with file paths, lines and a short reason, most severe first. Skip style nits.",
    "When you're done, report your findings to your parent terminal with hc send (hc --skill explains how), then stop.",
  ].join(" ");
}

/** The Reply dialog (mods/ranch-reply) for `terminal`; `text` prefills a brief to send. */
export function replyOverlay(terminal, { text = null, title = null } = {}) {
  const props = { terminal: String(terminal) };
  if (text) props.text = String(text);
  if (title) props.title = String(title);
  return { mod: "ranch-reply", kind: "dialog", width: 640, height: text ? 520 : 460, props };
}
