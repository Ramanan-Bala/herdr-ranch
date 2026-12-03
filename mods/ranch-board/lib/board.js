// The agent board (layouts/ranch-board.json, mods/ranch-board): every agent
// as a card in one of four columns. Pure module, tested in Node.

export const COLUMNS = [
  { id: "blocked", title: "Needs you" },
  { id: "working", title: "Working" },
  { id: "done", title: "Done" },
  { id: "idle", title: "Idle" },
];

/**
 * Digest entries grouped by column: needs-you longest waiting first, working
 * longest running first, done newest first, idle by name. Helper agents
 * started by Ranch (reviewers) sit with the rest.
 * @param {Record<string, any>} digest
 */
export function boardColumns(digest) {
  const cols = { blocked: [], working: [], done: [], idle: [] };
  for (const d of Object.values(digest ?? {})) {
    if (!d?.address) continue;
    const key = d.status in cols ? d.status : "idle";
    cols[key].push(d);
  }
  const since = (d) => d.since ?? 0;
  cols.blocked.sort((a, b) => since(a) - since(b));
  cols.working.sort((a, b) => since(a) - since(b));
  cols.done.sort((a, b) => since(b) - since(a));
  cols.idle.sort((a, b) => String(a.title ?? a.tabName ?? "").localeCompare(String(b.title ?? b.tabName ?? "")));
  return cols;
}
