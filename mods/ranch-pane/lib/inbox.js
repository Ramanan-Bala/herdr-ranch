// The Inbox: what each agent is up to, in one shared digest the sidebar's
// activity feed publishes, and the lists built from it (needs you, to review,
// quiet, recent). Pane headers, the toast and the board read the same digest.
// Pure module (no imports): copied into every mod that uses it, tested in Node.

/** Shared key: { [agent address]: Digest } (see digestEntry). */
export const DIGEST_KEY = "ranch.digest";
/** Shared key: Recent[] (newest first), sessions whose terminal ended. */
export const RECENT_KEY = "ranch.recent";
/** Shared key: { [address]: since } done agents the person dismissed from review. */
export const DISMISSED_KEY = "ranch.inbox.dismissed";
/** Most recent sessions kept. */
export const RECENT_MAX = 40;

const RESUMABLE = {
  // Herdr reports Claude Code as "claude-code".
  "claude-code": (id) => ["claude", "--resume", id],
  claude: (id) => ["claude", "--resume", id],
  codex: (id) => ["codex", "resume", id],
  opencode: (id) => ["opencode", "--session", id],
};

/** The command that resumes `app`'s session `id`, or null when Ranch doesn't know one. */
export function resumeArgv(app, id) {
  if (!id || typeof id !== "string" || !/^[A-Za-z0-9._:-]{4,128}$/.test(id)) return null;
  const make = RESUMABLE[app];
  return make ? make(id) : null;
}

/** Milliseconds from an ISO string or a number; null when neither. */
function ms(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

/**
 * One agent's line in the digest: who and where it is, what it's on, its task
 * progress and when anything last moved. Small on purpose: every mod gets it.
 * @param {{agent: any, store?: any, pane?: any, space?: any, activity?: any}} o
 */
export function digestEntry({ agent, store = null, pane = null, space = null, activity = null }) {
  const tasks = Array.isArray(store?.tasks) ? store.tasks : [];
  const live = tasks.filter((t) => t.status !== "cancelled");
  const current = tasks.find((t) => t.status === "in_progress") ?? null;
  const moved = [ms(agent?.since), ms(store?.updated_at), ms(store?.session?.activity?.at), ms(activity?.at)]
    .filter((v) => v !== null);
  return {
    address: agent.address,
    tab: agent.tab ?? null,
    space: agent.space ?? space?.id ?? null,
    spaceName: agent.space_name ?? space?.name ?? null,
    machine: space?.machine ?? null,
    folder: space?.folder ?? null,
    tabName: agent.tab_name ?? null,
    app: agent.app ?? store?.agent?.app ?? null,
    program: agent.program?.name ?? null,
    status: agent.status ?? null,
    since: ms(agent?.since),
    title: store?.session?.title ?? null,
    prompt: store?.session?.first_prompt ? String(store.session.first_prompt).slice(0, 160) : null,
    sessionId: store?.session?.id ?? store?.agent?.session ?? null,
    current: current ? (current.active_form ?? current.title) : null,
    done: live.filter((t) => t.status === "completed").length,
    total: live.length,
    cwd: pane?.cwd ?? null,
    branch: pane?.branch ?? null,
    pr: Array.isArray(store?.prs) && store.prs.length ? store.prs[store.prs.length - 1].url : null,
    moved: moved.length ? Math.max(...moved) : null,
  };
}

/** A digest entry's display name: the session title, else the tab, else the program. */
export function digestName(d) {
  return d?.title || d?.tabName || d?.program || d?.address || "Agent";
}

/**
 * How long a working agent has been quiet: nothing reported (status, tasks or
 * hook activity) for at least `minutes`. Returns the quiet time in ms, or 0.
 */
export function quietFor(d, minutes, now = Date.now()) {
  if (!d || d.status !== "working" || !(minutes > 0) || d.moved == null) return 0;
  const quiet = now - d.moved;
  return quiet >= minutes * 60000 ? quiet : 0;
}

/**
 * The Inbox's three live lists, most urgent first within each:
 *  - needs: blocked agents (longest waiting first);
 *  - review: done agents not dismissed for this finish (newest first);
 *  - quiet: working agents quiet for `quietMinutes` (quietest first).
 * @param {Record<string, any>} digest
 * @param {{dismissed?: Record<string, number|null>, quietMinutes?: number, now?: number}} o
 */
export function inboxLists(digest, { dismissed = {}, quietMinutes = 10, now = Date.now() } = {}) {
  const all = Object.values(digest ?? {}).filter((d) => d && d.address);
  const needs = all.filter((d) => d.status === "blocked").sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  const review = all
    .filter((d) => d.status === "done" && !(d.address in (dismissed ?? {}) && dismissed[d.address] === (d.since ?? null)))
    .sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
  const quiet = all
    .map((d) => ({ d, q: quietFor(d, quietMinutes, now) }))
    .filter((x) => x.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((x) => ({ ...x.d, quiet: x.q }));
  return { needs, review, quiet };
}

/** Dismissed records for agents still in the digest (a finished agent's record is dropped). */
export function pruneDismissed(dismissed, digest) {
  const out = {};
  for (const [k, v] of Object.entries(dismissed ?? {})) if (digest && k in digest) out[k] = v;
  return out;
}

/**
 * The sessions that ended between two digests: an address that was there and
 * isn't now, with a title or tasks worth remembering.
 */
export function endedSessions(before, after, now = Date.now()) {
  const out = [];
  for (const [address, d] of Object.entries(before ?? {})) {
    if (after && address in after) continue;
    if (!d || (!d.title && !d.total && !d.sessionId)) continue;
    out.push({
      key: d.sessionId ? `${d.app}:${d.sessionId}` : `${address}:${d.since ?? now}`,
      address,
      title: digestName(d),
      app: d.app,
      program: d.program,
      sessionId: d.sessionId,
      machine: d.machine,
      folder: d.cwd ?? d.folder,
      spaceName: d.spaceName,
      branch: d.branch,
      pr: d.pr,
      done: d.done,
      total: d.total,
      ended: now,
    });
  }
  return out;
}

/** `list` with `records` added on top (one per session key), capped. */
export function pushRecent(list, records, max = RECENT_MAX) {
  const fresh = (records ?? []).filter((r) => r && r.key);
  if (!fresh.length) return Array.isArray(list) ? list : [];
  const keys = new Set(fresh.map((r) => r.key));
  const rest = (Array.isArray(list) ? list : []).filter((r) => r && r.key && !keys.has(r.key));
  return [...fresh, ...rest].slice(0, max);
}

/** Counts for the top bar's Inbox button: { needs, review, quiet }. */
export function inboxCounts(digest, o) {
  const { needs, review, quiet } = inboxLists(digest, o);
  return { needs: needs.length, review: review.length, quiet: quiet.length };
}
