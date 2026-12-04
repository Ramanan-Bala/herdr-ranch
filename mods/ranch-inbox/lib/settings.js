// Ranch settings: one object kept in Herdr shared state under SETTINGS_KEY.
// Pure module (no imports) so it can be copied into every mod and tested in Node.

/** Shared-state key holding the user's Ranch settings (partial; merged over DEFAULTS). */
export const SETTINGS_KEY = "ranch.settings";

/** Shared-state key for which tab names Ranch set: { [tabId]: { name, source, at } }.
 * Ranch no longer names tabs (Herdr does); kept only so the sidebar's activity
 * feed can hand those tabs back to Herdr once, then clear it. */
export const AUTONAMES_KEY = "ranch.autoNames";

/** Shared-state key for session names the old tab namer remembered; cleared with AUTONAMES_KEY. */
export const SESSIONS_KEY = "ranch.sessions";

/** Shared-state key for the sidebar footer's status filter: null | "working" | "done" | "idle". */
export const FILTER_KEY = "ranch.filter";

/** Where adapters write one JSON file per agent terminal, relative to the machine's home. */
export const TASKS_DIR = ".herdr/ranch/tasks";

/** Most launch buttons the top bar shows (settings caps the list here). */
export const MAX_AGENTS = 4;

/** Built-in defaults. */
export const DEFAULTS = Object.freeze({
  // Program keys (programs.json / knownAgents()) shown as top-bar launch buttons, in order.
  // "terminal" is the plain-shell button.
  agents: ["claude", "codex", "opencode", "terminal"],
  card: { time: true, line3: true, pr: true },
  session: { tasks: true, git: true, commits: true, subagents: true },
  // What the top bar shows for the current tab, left to right (close and new-tab always show),
  // plus the attention pill and "start agent" button on the right.
  topbar: { status: true, logo: true, space: false, attention: true, launch: true },
  // What the bottom status bar's resource strip shows, left to right.
  statusbar: { memory: true, cpu: true, terminals: true, ports: true, hosts: true },
  // Whether the agent usage bar shows in the status bar.
  usage: { show: true },
  refresh: { remoteGitSec: 15, prSec: 120 },
  // Ctrl/Cmd-clicked file paths in terminals: which ones open in Ranch's viewer
  // tab ("off" | "remote" | "all"). "remote" only takes clicks Herdr has no
  // opener for (terminals on another machine).
  links: { open: "remote" },
  // The OS window: title follows the current tab; the macOS Dock badge counts
  // agents that need you.
  window: { title: true, badge: true },
  // The Inbox: a working agent with nothing reported for this long is listed as quiet (0: never).
  inbox: { quietMinutes: 10 },
  // Phone ping (off until set up): an agent needs you while the window is away
  // for `delaySec` -> one message to your ntfy topic. `details` adds the
  // program, space and session title to the message.
  ping: { on: false, server: "https://ntfy.sh", topic: "", delaySec: 60, details: false },
});

const LINK_OPEN = ["off", "remote", "all"];

function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function merge(base, over) {
  if (!isObject(over)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (!(k in base)) continue;
    if (isObject(base[k])) out[k] = merge(base[k], v);
    else if (Array.isArray(base[k])) out[k] = Array.isArray(v) ? v.filter((x) => typeof x === "string") : base[k];
    else if (typeof v === typeof base[k]) out[k] = v;
  }
  return out;
}

/** Settings with defaults filled in. `stored` is whatever shared(SETTINGS_KEY) returned. */
export function resolveSettings(stored) {
  const out = merge(DEFAULTS, stored);
  // An unknown link mode (a typo, a newer Ranch's value) falls back to the default.
  if (!LINK_OPEN.includes(out.links.open)) out.links = { ...out.links, open: DEFAULTS.links.open };
  // Launch buttons: no duplicates, at most MAX_AGENTS (older settings may hold more).
  const agents = [...new Set(out.agents)].slice(0, MAX_AGENTS);
  return agents.length === out.agents.length ? out : { ...out, agents };
}

/** Returns a new stored object with `path` ("links.open") set to `value`. */
export function withSetting(stored, path, value) {
  const keys = path.split(".");
  const root = isObject(stored) ? { ...stored } : {};
  let node = root;
  for (let i = 0; i < keys.length - 1; i++) {
    node[keys[i]] = isObject(node[keys[i]]) ? { ...node[keys[i]] } : {};
    node = node[keys[i]];
  }
  node[keys[keys.length - 1]] = value;
  return root;
}
