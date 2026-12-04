// Pure helpers for the activity feed (activity.js). No imports, so they stay
// testable in plain Node.

/**
 * The agent whose task store speaks for a tab: a sub-agent never wins over its
 * parent. Herdr lists sub-agents under the parent's tab id, so the tab's own
 * agent is picked from the parents, preferring focus then a busy status.
 */
export function pickTabAgent({ tabId, agents = [], panes = [], terminals = [] } = {}) {
  const candidates = agents.filter((a) => a.tab === tabId);
  if (!candidates.length) return null;
  const subs = new Set(terminals.filter((t) => t && t.parent).map((t) => t.address));
  const family = candidates.filter((a) => !subs.has(a.address));
  const pool = family.length ? family : candidates;
  const focusedPanes = new Set(panes.filter((p) => p.tab === tabId && p.focused).map((p) => p.pane));
  return (
    pool.find((a) => focusedPanes.has(a.pane) || a.focused)
    ?? pool.find((a) => a.status === "working" || a.status === "blocked")
    ?? pool[0]
  );
}

/**
 * Ranch no longer names tabs: Herdr names them from the agent's session title
 * and the running program. Tabs Ranch renamed are still marked as named, so
 * Herdr would leave them alone. This hands them back once: a tab whose name is
 * still the one Ranch gave it is renamed to "" (Herdr's own name again); a tab
 * the person renamed since keeps its name.
 *
 * A record is settled once its tab is seen, or once no machine is still
 * loading and the tab is gone. The rest wait for the next pass (a remote
 * machine whose tabs haven't loaded yet).
 * @param {Record<string, {name?: string}>|null|undefined} records  ranch.autoNames
 * @param {Array<{tabs: Array<{id: string, name: string, named?: boolean}>}>} spaceList
 * @param {boolean} loading  some machine's layout is still loading
 * @returns {{release: string[], rest: Record<string, any>}} tab ids to rename to "", records left
 */
export function releaseAutoNames(records, spaceList, loading) {
  const release = [];
  const rest = {};
  if (!records || typeof records !== "object") return { release, rest };
  const tabs = new Map();
  for (const space of spaceList ?? []) for (const tab of space?.tabs ?? []) tabs.set(tab.id, tab);
  for (const [id, rec] of Object.entries(records)) {
    const tab = tabs.get(id);
    if (tab) {
      if (tab.named !== false && typeof rec?.name === "string" && tab.name === rec.name) release.push(id);
    } else if (loading) {
      rest[id] = rec;
    }
  }
  return { release, rest };
}
