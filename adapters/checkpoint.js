// Turn checkpoints: at each prompt the person sends an agent, a snapshot of
// the worktree (tracked and untracked files, .gitignore respected) is kept as
// a commit under refs/ranch/checkpoints/<terminal>/<time>. Nothing in the
// worktree, the index, HEAD or any branch changes; the snapshot is built in a
// temporary index. Refs under refs/ranch/ are never pushed by a plain push.
// "Undo last turn" in the Session panel restores files from the newest one.
//
// Started detached by the UserPromptSubmit hook (`ranch-tasks checkpoint`),
// so the hook itself stays fast. RANCH_CHECKPOINTS=0 turns it off.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpointPrefix, refsToPrune } from "../lib/checkpoints.js";

/** Snapshots kept per terminal and repository. */
export const KEEP = 20;
/** Git refuses work on huge trees slowly: give up rather than stall. */
const TIMEOUT_MS = 20000;

/**
 * Takes a checkpoint of the repository at `cwd` for `terminal`. Returns
 * { ok, ref?, skipped? } and never throws.
 * @param {{cwd: string, terminal: string, now?: number, git?: (args: string[], env?: object) => string}} o
 */
export function takeCheckpoint({ cwd, terminal, now = Date.now(), git = null }) {
  const prefix = checkpointPrefix(terminal);
  if (!prefix || !cwd) return { ok: false, skipped: "no terminal or folder" };
  const run = git ?? ((args, env) => execFileSync("git", args, {
    cwd, env: { ...process.env, ...env }, encoding: "utf8", timeout: TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"],
  }));
  let tmp = null;
  try {
    const top = run(["rev-parse", "--show-toplevel"]).trim();
    if (!top) return { ok: false, skipped: "not a repository" };
    let head = null;
    try { head = run(["rev-parse", "--verify", "-q", "HEAD"]).trim() || null; } catch {}
    tmp = mkdtempSync(join(tmpdir(), "ranch-ckpt-"));
    const env = { GIT_INDEX_FILE: join(tmp, "index") };
    // Start from a copy of the real index: its file stats spare re-reading
    // every unchanged file. Without one, start from HEAD.
    let copied = false;
    try {
      const real = run(["rev-parse", "--path-format=absolute", "--git-path", "index"]).trim();
      if (real && existsSync(real)) { copyFileSync(real, env.GIT_INDEX_FILE); copied = true; }
    } catch {}
    if (!copied && head) run(["read-tree", head], env);
    run(["-C", top, "add", "-A", "--", "."], env);
    const tree = run(["write-tree"], env).trim();
    // Unchanged since the newest checkpoint: nothing to keep.
    const refs = run(["for-each-ref", "--format=%(refname)", prefix]).split("\n").filter(Boolean);
    const newest = [...refs].sort().pop();
    if (newest) {
      try {
        if (run(["rev-parse", `${newest}^{tree}`]).trim() === tree) return { ok: true, skipped: "unchanged" };
      } catch {}
    }
    const msg = `ranch checkpoint ${terminal} ${new Date(now).toISOString()}`;
    const commit = run(["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", msg], {
      GIT_AUTHOR_NAME: "Ranch", GIT_AUTHOR_EMAIL: "ranch@localhost",
      GIT_COMMITTER_NAME: "Ranch", GIT_COMMITTER_EMAIL: "ranch@localhost",
    }).trim();
    const ref = `${prefix}${String(now).padStart(14, "0")}`;
    run(["update-ref", ref, commit]);
    for (const old of refsToPrune([...refs, ref], KEEP)) {
      try { run(["update-ref", "-d", old]); } catch {}
    }
    return { ok: true, ref };
  } catch (err) {
    return { ok: false, skipped: String(err?.message ?? err).split("\n")[0] };
  } finally {
    if (tmp) { try { rmSync(tmp, { recursive: true, force: true }); } catch {} }
  }
}
