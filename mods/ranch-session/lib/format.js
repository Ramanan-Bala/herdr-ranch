/**
 * Pure formatting helpers shared by Herdr mods.
 * No imports, no globals, no Date.now() — time is always passed in.
 */

/** Status order, most urgent first (same as Herdr's). */
export const STATUS_ORDER = ["blocked", "done", "working", "idle"];

/**
 * Rank of a status in STATUS_ORDER.
 * @param {string|null} status
 * @returns {number} index in STATUS_ORDER, or 4 for null/unknown.
 */
export function statusRank(status) {
  const i = STATUS_ORDER.indexOf(status);
  return i === -1 ? 4 : i;
}

/**
 * The most urgent non-null status from an array, or null if none.
 * @param {Array<string|null|undefined>} statuses
 * @returns {string|null}
 */
export function mostUrgent(statuses) {
  let best = null;
  let bestRank = Infinity;
  for (const status of statuses) {
    if (status === null || status === undefined) continue;
    const rank = statusRank(status);
    if (rank < bestRank) {
      best = status;
      bestRank = rank;
    }
  }
  return best;
}

/** Human labels per status. */
export const STATUS_LABEL = {
  blocked: "Needs you",
  done: "Done",
  working: "Working",
  idle: "Idle",
};

/**
 * Format a duration in milliseconds, coarse to days.
 * @param {number|null} ms
 * @returns {string|null} "<1m", "4m", "1h 12m", "1h", "2d" or null.
 */
export function formatDuration(ms) {
  if (ms === null || ms === undefined || Number.isNaN(ms) || ms < 0) return null;
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  if (ms < MIN) return "<1m";
  if (ms < HOUR) return `${Math.floor(ms / MIN)}m`;
  if (ms < DAY) {
    const hours = Math.floor(ms / HOUR);
    const mins = Math.floor((ms % HOUR) / MIN);
    return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
  }
  return `${Math.floor(ms / DAY)}d`;
}

/**
 * How long a tab has been in its current status.
 * @param {{status: string, working_since: number|null, changed_at: number|null}} tab
 * @param {number} now ms epoch
 * @returns {number|null} ms elapsed, or null when no timestamp applies.
 */
export function statusSince(tab, now) {
  const since = tab.status === "working" ? tab.working_since : tab.changed_at;
  if (since === null || since === undefined) return null;
  return now - since;
}

/**
 * Shorten long text by cutting out the middle, keeping head and tail.
 * @param {string} text
 * @param {number} max maximum result length
 * @returns {string}
 */
export function truncateMiddle(text, max) {
  if (text.length <= max) return text;
  if (max < 2) return "…";
  const keep = max - 1;
  const headLen = Math.floor(keep / 2);
  const tailLen = keep - headLen;
  return text.slice(0, headLen) + "…" + text.slice(text.length - tailLen);
}

/**
 * Coarse relative time for an age in milliseconds.
 * @param {number} msAgo
 * @returns {string} "just now", "5m ago", "3h ago", "2d ago", "3w ago",
 *   "4mo ago" or "2y ago".
 */
export function relativeTime(msAgo) {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const WEEK = 7 * DAY;
  const MONTH = 30 * DAY;
  const YEAR = 365 * DAY;
  if (msAgo < MIN) return "just now";
  if (msAgo < HOUR) return `${Math.floor(msAgo / MIN)}m ago`;
  if (msAgo < DAY) return `${Math.floor(msAgo / HOUR)}h ago`;
  if (msAgo < 7 * DAY) return `${Math.floor(msAgo / DAY)}d ago`;
  if (msAgo < 5 * WEEK) return `${Math.floor(msAgo / WEEK)}w ago`;
  if (msAgo < 12 * MONTH) return `${Math.floor(msAgo / MONTH)}mo ago`;
  return `${Math.floor(msAgo / YEAR)}y ago`;
}

/**
 * Short label for a path: "~" for home, else its last segment.
 * @param {string|null} path
 * @param {string} home
 * @returns {string|null}
 */
export function folderLabel(path, home) {
  if (!path) return null;
  if (path === home) return "~";
  const trimmed = path.replace(/[\\/]+$/, "");
  const segments = trimmed.split(/[\\/]/).filter(Boolean);
  return segments.length ? segments[segments.length - 1] : null;
}

/** Hook activity older than this is treated as idle (a missed Stop event). */
export const ACTIVITY_STALE_MS = 30 * 60 * 1000;

/** A store sub-agent still "running" this long after it started is treated as gone. */
export const SUBAGENT_STALE_MS = 2 * 60 * 60 * 1000;

/**
 * Tabs across all spaces that need the person right now: effectiveStatus is
 * "blocked" or "done", and the tab isn't settled. Entries are
 * { tabId, spaceId, status, since }, blocked before done, then the one
 * waiting longest (largest since) first; unknown since sorts last.
 * @param {Array<{id: string, tabs: Array<object>}>} spaceList spaces() result
 * @param {Record<string, {state: string, at: number}>|null|undefined} activity
 * @param {number} now ms epoch
 * @returns {Array<{tabId: string, spaceId: string, status: string, since: number|null}>}
 */
export function attentionQueue(spaceList, activity, now) {
  const queue = [];
  for (const space of spaceList) {
    for (const tab of space.tabs) {
      if (tab.settled) continue;
      const { status, since } = effectiveStatus(tab, activity?.[tab.id], now);
      if (status !== "blocked" && status !== "done") continue;
      queue.push({ tabId: tab.id, spaceId: space.id, status, since });
    }
  }
  const rank = (status) => (status === "blocked" ? 0 : 1);
  return queue.sort(
    (a, b) => rank(a.status) - rank(b.status) || (b.since ?? -1) - (a.since ?? -1),
  );
}

/**
 * Whether a tab still has a sub-agent working under its parent agent: a live
 * terminal row parented to it that reports working/running/blocked, or a store
 * sub-agent still running and started within SUBAGENT_STALE_MS. A finished-but-
 * open child terminal reports done/idle, and a stale or unparseable started_at
 * never pins a tab as working.
 * @param {{terminals?: Array<{parent?: string, state?: string, status?: string|null}>|null, parent?: string|null, subagents?: Array<{status: string, started_at: string|null}>|null, now?: number}} args
 * @returns {boolean}
 */
export function subagentsWorking({ terminals, parent, subagents, now } = {}) {
  if (!parent) return false;
  for (const k of terminals ?? []) {
    if (k?.parent !== parent || k.state !== "live") continue;
    if (["working", "running", "blocked"].includes(String(k.status ?? "").toLowerCase())) return true;
  }
  for (const s of subagents ?? []) {
    if (s?.status !== "running" || !s.started_at) continue;
    const started = Date.parse(s.started_at);
    if (!Number.isNaN(started) && typeof now === "number" && now - started <= SUBAGENT_STALE_MS) return true;
  }
  return false;
}

/**
 * The status to show for a tab: Herdr's own status when it has one, else the
 * activity Ranch's hooks recorded ({ state, at }), else null. A sub-agent still
 * working under the tab's agent (activity.subsWorking) shows "working" even
 * when the parent has finished, unless the tab itself is blocked.
 * Returns { status, since } where since is ms elapsed (or null).
 */
export function effectiveStatus(tab, activity, now) {
  if (tab?.status === "blocked") return { status: "blocked", since: statusSince(tab, now) };
  if (activity?.subsWorking === true) {
    return {
      status: "working",
      since: tab?.status ? statusSince(tab, now) : (typeof activity.at === "number" ? now - activity.at : null),
    };
  }
  if (tab?.status) return { status: tab.status, since: statusSince(tab, now) };
  if (!activity?.state) return { status: null, since: null };
  const age = typeof activity.at === "number" ? now - activity.at : null;
  if (age !== null && age > ACTIVITY_STALE_MS && activity.state === "working") {
    return { status: "idle", since: age };
  }
  return { status: activity.state, since: age };
}

/**
 * Whether closing a tab needs the confirm dialog, using the same rule as the
 * displayed status: a native working/blocked agent, else the tab's hook
 * activity while fresh, else an agent pane with stale-but-blocked activity.
 * Stale hook activity alone never makes a plain shell count as a busy agent.
 * @param {{tabId?: string, tab?: {id: string, status: string|null}|null, agents?: Array<{tab: string, status: string}>, panes?: Array<{tab: string, program?: {agent?: boolean}}>, activity?: {state: string, at: number}|null, now: number}} args
 * @returns {boolean}
 */
export function closeNeedsConfirm({ tabId, tab, agents, panes, activity, now }) {
  const id = tab?.id ?? tabId;
  if (!id) return false;
  if ((agents ?? []).some((a) => a.tab === id && (a.status === "working" || a.status === "blocked"))) return true;
  if (activity?.subsWorking === true) return true;
  if (tab?.status) return false;
  const { status } = effectiveStatus(tab ?? { status: null }, activity, now);
  if (status !== "working" && status !== "blocked") return false;
  if (typeof activity?.at === "number" && now - activity.at <= ACTIVITY_STALE_MS) return true;
  return (panes ?? []).some((p) => p.tab === id && p.program?.agent === true);
}

/**
 * Props for the close-confirm dialog: last tab takes its space with it.
 * @param {string} tabId
 * @param {boolean} lastTab
 * @returns {{title: string, detail: string, command: {name: string, args: {id: string, confirmed: boolean}}}}
 */
export function closeConfirmProps(tabId, lastTab) {
  return {
    title: "Close this tab?",
    detail: lastTab ? "An agent here is still working, and this is the space's last tab: the folder stays in the sidebar." : "An agent here is still working. Its terminal closes with the tab.",
    command: { name: "tab.close", args: { id: tabId, confirmed: true } },
  };
}

/**
 * One agent's status for display: its native Herdr status, else its tab's
 * hook activity with the stale rule (see effectiveStatus).
 * @param {string|null} nativeStatus
 * @param {{state: string, at: number}|null} activity
 * @param {number} now ms epoch
 * @returns {string|null}
 */
export function agentStatus(nativeStatus, activity, now) {
  return effectiveStatus({ status: nativeStatus ?? null }, activity, now).status;
}

/**
 * The OS window title for the shown tab (Herdr 0.1.16+ setWindowTitle):
 * "tab — space", read by window switchers, taskbars and time trackers. An
 * unnamed tab (its number, or a "tb3" address) is named by its program.
 * @param {{name: string, named?: boolean}|null|undefined} tab
 * @param {{name: string}|null|undefined} space
 * @param {string|null|undefined} programName
 * @returns {string|null} null when no space is shown (Herdr's own title)
 */
export function windowTitle(tab, space, programName) {
  if (!space?.name) return null;
  const unnamed = !tab || /^tb\d+$/.test(tab.name) || (!tab.named && /^\d+$/.test(tab.name));
  const name = unnamed ? programName || null : tab.name;
  return name && name !== space.name ? `${name} — ${space.name}` : space.name;
}

/**
 * The Dock badge text (Herdr 0.1.16+ setBadge): how many agents are blocked
 * on the person, or null for no badge.
 * @param {number} blocked
 */
export function badgeText(blocked) {
  return Number.isInteger(blocked) && blocked > 0 ? String(blocked) : null;
}
