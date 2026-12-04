// Best-of-N compare view (mods/ranch-compare): how far each agent's worktree
// moved from the shared starting commit. Pure module, tested in Node.

/** The groups to show, newest first, and the one selected (`id`, else the newest). */
export function pickGroup(groups, id) {
  const list = (Array.isArray(groups) ? groups : []).filter((g) => g && Array.isArray(g.members) && g.members.length);
  return { list, group: list.find((g) => g.id === id) ?? list[0] ?? null };
}

/** The space showing a worktree path (its folder, or a pane's cwd under it). */
export function spaceForPath(spaceList, paneList, path, machine = null) {
  const under = (cwd) => typeof cwd === "string" && (cwd === path || cwd.startsWith(`${path}/`));
  for (const sp of spaceList ?? []) {
    if ((sp.machine ?? null) !== (machine ?? null)) continue;
    if (sp.folder === path) return sp;
    const tabs = new Set((sp.tabs ?? []).map((t) => t.id));
    if ((paneList ?? []).some((p) => tabs.has(p.tab) && under(p.cwd))) return sp;
  }
  return null;
}

/** Ranks members: most tasks done is not known here, so by files changed then lines. */
export function memberSummary(stat) {
  if (!stat) return "…";
  if (stat.error) return stat.error;
  const parts = [`${stat.files} file${stat.files === 1 ? "" : "s"}`, `+${stat.add} −${stat.del}`];
  if (stat.untracked) parts.push(`${stat.untracked} new`);
  if (stat.commits) parts.push(`${stat.commits} commit${stat.commits === 1 ? "" : "s"}`);
  return parts.join(" · ");
}
