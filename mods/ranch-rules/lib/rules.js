// Agent rules editor (mods/ranch-rules): which instruction files agents read,
// and Ranch's own task-reporting block, which stays as Ranch wrote it.
// Pure module, tested in Node.

export const BEGIN = "<!-- ranch-tasks:begin -->";
export const END = "<!-- ranch-tasks:end -->";

/**
 * The files the editor offers, for a repository top and a home folder.
 * `scope`: "repo" (committed with the project), "local" (this checkout only,
 * usually ignored) or "user" (every project on this machine).
 */
export function ruleFiles(top, home) {
  const out = [];
  if (top) {
    out.push({ id: "repo-agents", label: "AGENTS.md", hint: "Codex, OpenCode, Pi and others (committed)", path: `${top}/AGENTS.md`, scope: "repo" });
    out.push({ id: "repo-claude", label: "CLAUDE.md", hint: "Claude Code (committed)", path: `${top}/CLAUDE.md`, scope: "repo" });
    out.push({ id: "local-claude", label: "CLAUDE.local.md", hint: "Claude Code, this checkout only", path: `${top}/CLAUDE.local.md`, scope: "local" });
    out.push({ id: "local-agents", label: "AGENTS.local.md", hint: "This checkout only (tell agents to read it)", path: `${top}/AGENTS.local.md`, scope: "local" });
  }
  if (home) {
    out.push({ id: "user-claude", label: "~/.claude/CLAUDE.md", hint: "Claude Code, every project", path: `${home}/.claude/CLAUDE.md`, scope: "user" });
    out.push({ id: "user-codex", label: "~/.codex/AGENTS.md", hint: "Codex, every project", path: `${home}/.codex/AGENTS.md`, scope: "user" });
    out.push({ id: "user-opencode", label: "~/.config/opencode/AGENTS.md", hint: "OpenCode, every project", path: `${home}/.config/opencode/AGENTS.md`, scope: "user" });
    out.push({ id: "ranch", label: "~/.claude/RANCH.md", hint: "Ranch's task-reporting rules (written by ranch-tasks install)", path: `${home}/.claude/RANCH.md`, scope: "user", readonly: true });
  }
  return out;
}

/** Splits a file into the person's own text and Ranch's marked block (null when absent). */
export function splitRanchBlock(text) {
  const s = String(text ?? "");
  const i = s.indexOf(BEGIN);
  const j = i >= 0 ? s.indexOf(END, i) : -1;
  if (i < 0 || j < 0) return { own: s, block: null };
  const block = s.slice(i, j + END.length);
  const own = (s.slice(0, i).replace(/\s+$/, "") + "\n" + s.slice(j + END.length).replace(/^\s+/, "")).replace(/^\n+/, "").replace(/\n*$/, "\n");
  return { own: own === "\n" ? "" : own, block };
}

/** The file text from edited own text and Ranch's block (kept at the end, as install writes it). */
export function joinRanchBlock(own, block) {
  const base = String(own ?? "").replace(/\s+$/, "");
  if (!block) return base ? `${base}\n` : "";
  return base ? `${base}\n\n${block}\n` : `${block}\n`;
}
