// Launch helpers for the ranch-launch dialog. Pure module (no herdr imports)
// so it can be copied into every mod and tested in Node.

/** Branch prefix for agent worktrees. */
const PREFIX = "agent/";
const MAX_LEN = 40;

/** Words that carry no meaning for a branch name. */
const FILLERS = new Set(["please", "can", "you", "help", "me", "i", "want", "to", "the", "a", "an"]);

/** Lowercase ASCII letters and digits of one word: everything else is dropped. */
function wordSlug(word) {
  return word.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Branch name from a task prompt: "agent/" + kebab slug of the first 5
 * meaningful words (filler words dropped, lowercase ASCII), max 40 chars
 * total, no trailing dash. Empty or all-filler prompt: "agent/" + a short
 * base36 timestamp (`now`, ms since the epoch).
 */
export function branchFromPrompt(text, now) {
  if (!text || !text.trim()) return PREFIX + Number(now).toString(36);
  const words = [];
  for (const raw of text.split(/\s+/)) {
    const w = wordSlug(raw);
    if (!w || FILLERS.has(w)) continue;
    words.push(w);
    if (words.length === 5) break;
  }
  let slug = words.join("-");
  if (PREFIX.length + slug.length > MAX_LEN) {
    slug = slug.slice(0, MAX_LEN - PREFIX.length).replace(/-+$/, "");
  }
  return PREFIX + slug;
}

/**
 * Where a checkout goes, the shipped worktree mod's convention:
 * <home>/.herdr/worktrees/<repo name>/<branch, every run of chars outside
 * [A-Za-z0-9._-] replaced by "-", trimmed of dashes>.
 */
export function worktreePath(home, repoTop, branch) {
  const slug = String(branch).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  const repo = String(repoTop).replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "";
  return `${home}/.herdr/worktrees/${repo}/${slug}`;
}

/**
 * What pressing Enter should do in the start-agent dialog:
 *  - "plain"          worktree mode off: launch a normal tab
 *  - "wait"           worktree mode on, the repo probe is still running
 *  - "error:<reason>" worktree mode on but a worktree launch cannot happen:
 *                     no-repo (folder not in git), probe (git check failed),
 *                     home (the machine's home directory is unreachable)
 *  - "worktree"       create a worktree
 * `probe` is the dialog's probe state, `homeOk` whether the (remote) home
 * lookup answered; unknown homeOk defers the check to the caller.
 */
export function launchDecision({ worktree, probe, homeOk } = {}) {
  if (!worktree) return "plain";
  if (!probe || probe === "pending") return "wait";
  if (probe === "none") return "error:no-repo";
  if (probe === "error") return "error:probe";
  if (homeOk === false) return "error:home";
  return "worktree";
}

/**
 * The agent keys to offer, in Ranch settings order, excluding "terminal",
 * keeping only keys present in `known` with installed !== false. If that
 * leaves nothing, all installed known agents with agent:true.
 */
export function launchOrder(settingsAgents, known) {
  const list = Array.isArray(known) ? known : [];
  const byKey = new Map(list.map((a) => [a.key, a]));
  const seen = new Set();
  const offered = [];
  for (const key of Array.isArray(settingsAgents) ? settingsAgents : []) {
    if (key === "terminal" || seen.has(key)) continue;
    const agent = byKey.get(key);
    if (agent && agent.installed !== false) {
      seen.add(key);
      offered.push(key);
    }
  }
  if (offered.length) return offered;
  return list.filter((a) => a.agent && a.installed !== false).map((a) => a.key);
}

/** Shared key for best-of-N groups: [{id, base, baseRef, repoTop, machine, prompt, at, members: [{key, name, branch, path}]}]. */
export const COMPARE_KEY = "ranch.compare";
/** Most agents one best-of-N launch starts. */
export const BEST_OF_MAX = 3;
/** Groups kept for the compare view. */
export const COMPARE_MAX = 10;

/** One branch per agent for a best-of-N launch: "<branch>-<agent key>". */
export function bestOfBranches(branch, keys) {
  const base = String(branch).replace(/[-/]+$/, "");
  return keys.map((k) => `${base}-${String(k).replace(/[^A-Za-z0-9._-]+/g, "-")}`);
}

/** `groups` with `group` added on top, capped. */
export function pushCompare(groups, group, max = COMPARE_MAX) {
  const rest = (Array.isArray(groups) ? groups : []).filter((g) => g && g.id !== group.id);
  return [group, ...rest].slice(0, max);
}

/**
 * The fullest limit window of an agent's usage provider at or above
 * `threshold` percent (ranch-usage state), or null. A window whose reset time
 * has passed doesn't count.
 * @param {Record<string, {report?: any, lastGood?: any}>|null} states  shared("ranch-usage.state")
 * @param {string} key  agent key (claude, codex, ...)
 * @param {number} nowSec  epoch seconds
 * @returns {{percent: number, window: string, resetsAt: number|null}|null}
 */
export function usageWarning(states, key, nowSec, threshold = 85) {
  const st = states?.[key];
  const report = st?.report?.status === "ok" ? st.report : st?.lastGood ?? null;
  let worst = null;
  for (const w of report?.windows ?? []) {
    if (typeof w?.percent !== "number" || w.percent < threshold) continue;
    if (w.resetsAt != null && w.resetsAt <= nowSec) continue;
    if (!worst || w.percent > worst.percent) worst = { percent: w.percent, window: w.long ?? w.short ?? w.id, resetsAt: w.resetsAt ?? null };
  }
  return worst;
}

/** The offered agent with the most room left (lowest fullest window), other than `except`; null when none is known. */
export function roomiestAgent(states, keys, nowSec, except = null) {
  let best = null;
  for (const key of keys) {
    if (key === except) continue;
    const st = states?.[key];
    const report = st?.report?.status === "ok" ? st.report : st?.lastGood ?? null;
    if (!report?.windows?.length) continue;
    const full = Math.max(...report.windows
      .filter((w) => typeof w?.percent === "number" && !(w.resetsAt != null && w.resetsAt <= nowSec))
      .map((w) => w.percent), 0);
    if (!best || full < best.full) best = { key, full };
  }
  return best && best.full < 85 ? best.key : null;
}

/** `gh issue list --json number,title,body,url,labels` output, safely: [{number, title, body, url, labels}]. */
export function parseIssues(stdout) {
  let raw;
  try { raw = JSON.parse(String(stdout ?? "")); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((i) => i && Number.isInteger(i.number) && typeof i.title === "string")
    .map((i) => ({
      number: i.number,
      title: i.title,
      body: typeof i.body === "string" ? i.body : "",
      url: typeof i.url === "string" ? i.url : null,
      labels: Array.isArray(i.labels) ? i.labels.map((l) => l?.name).filter((n) => typeof n === "string") : [],
    }));
}

/** Branch for an issue: "issue/<n>-<slug of the title>", at most 40 characters. */
export function issueBranch(number, title) {
  const slug = String(title ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const head = `issue/${number}`;
  const out = slug ? `${head}-${slug}` : head;
  return out.length > 40 ? out.slice(0, 40).replace(/-+$/, "") : out;
}

/** The first message for an agent working on an issue (body capped). */
export function issuePrompt({ number, title, body, url }, maxBody = 4000) {
  const text = String(body ?? "").trim();
  const clipped = text.length > maxBody ? `${text.slice(0, maxBody)}\n…(cut; read the rest with gh issue view ${number})` : text;
  return [
    `Work on GitHub issue #${number}: ${title}`,
    url ? `(${url})` : null,
    clipped ? `\n${clipped}` : null,
    "\nPlan the change, make it, and run the relevant checks.",
  ].filter(Boolean).join("\n");
}
