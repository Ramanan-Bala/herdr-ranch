// Turn checkpoints (adapters/checkpoint.js writes them; "Undo last turn"
// reads them): where they live, and what undoing one would change.
// Pure module (no imports): copied into the mods that use it, used by the
// adapters, tested in Node.

/** A safe ref component for a terminal id ("t7", "box/t7" -> "box-t7"). */
export function refTerminal(terminal) {
  // A remote agent's address names its machine; its hooks see only "t7".
  const local = String(terminal ?? "").split("/").pop();
  const s = local.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || null;
}

/** The ref prefix for a terminal's checkpoints. */
export function checkpointPrefix(terminal) {
  const t = refTerminal(terminal);
  return t ? `refs/ranch/checkpoints/${t}/` : null;
}

/** Refs to delete so that only the newest `keep` stay (names sort by time). */
export function refsToPrune(refs, keep = 20) {
  const sorted = [...refs].sort();
  return sorted.length > keep ? sorted.slice(0, sorted.length - keep) : [];
}

/** `git for-each-ref` arguments listing a terminal's checkpoints. */
export function listCheckpointArgs(terminal) {
  const prefix = checkpointPrefix(terminal);
  return prefix ? ["for-each-ref", "--format=%(refname)", prefix] : null;
}

/** Checkpoints from for-each-ref output, newest first: [{ref, at}]. */
export function parseCheckpoints(stdout) {
  const out = [];
  for (const line of String(stdout ?? "").split("\n")) {
    const ref = line.trim();
    const m = /^refs\/ranch\/checkpoints\/[A-Za-z0-9_-]+\/(\d{10,16})$/.exec(ref);
    if (m) out.push({ ref, at: Number(m[1]) });
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * What restoring a checkpoint changes in the worktree:
 *  - restore: files changed or deleted since (back to their checkpoint text);
 *  - remove: tracked files added since (unstaged and deleted);
 *  - clean: untracked files created since (deleted).
 * @param {string} nameStatus  `git diff --name-status --no-renames <ckpt>`
 * @param {string} untracked   `git ls-files --others --exclude-standard`
 * @param {string} inCheckpoint `git ls-tree -r --name-only <ckpt>`
 * @param {string|null} tracked `git ls-files` (finds files that were untracked
 *   at the checkpoint and are gone now)
 */
export function undoPlan(nameStatus, untracked, inCheckpoint, tracked = null) {
  const restore = new Set(), remove = new Set(), clean = new Set();
  const had = new Set(String(inCheckpoint ?? "").split("\n").filter(Boolean));
  for (const line of String(nameStatus ?? "").split("\n")) {
    const m = /^([ACDMRTUX])\d*\t(.+)$/.exec(line);
    if (!m) continue;
    const path = m[2].split("\t").pop();
    if (m[1] === "A") remove.add(path);
    else restore.add(path);
  }
  const loose = new Set(String(untracked ?? "").split("\n").filter(Boolean));
  for (const path of loose) {
    if (had.has(path)) restore.add(path);
    else clean.add(path);
  }
  if (tracked !== null) {
    const known = new Set(String(tracked).split("\n").filter(Boolean));
    for (const path of had) if (!known.has(path) && !loose.has(path)) restore.add(path);
  }
  return { restore: [...restore].sort(), remove: [...remove].sort(), clean: [...clean].sort() };
}

/** The git commands that carry out an undoPlan from `ref`, in order. */
export function undoCommands(ref, plan) {
  const out = [];
  if (plan.restore.length) out.push(["restore", `--source=${ref}`, "--worktree", "--", ...plan.restore]);
  if (plan.remove.length) out.push(["restore", `--source=${ref}`, "--staged", "--worktree", "--", ...plan.remove]);
  if (plan.clean.length) out.push(["clean", "-f", "-q", "--", ...plan.clean]);
  return out;
}

/**
 * Untracked files that are the same as in the checkpoint (nothing to undo):
 * `git hash-object -- <paths>` prints one id per path, in order; `git ls-tree
 * <ckpt> -- <paths>` prints "<mode> blob <id>\t<path>".
 */
export function unchangedPaths(paths, hashOut, lsTreeOut) {
  const ids = String(hashOut ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  const inTree = new Map();
  for (const line of String(lsTreeOut ?? "").split("\n")) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m) inTree.set(m[2], m[1]);
  }
  const same = new Set();
  if (ids.length !== paths.length) return same;
  paths.forEach((p, i) => { if (inTree.get(p) === ids[i]) same.add(p); });
  return same;
}
