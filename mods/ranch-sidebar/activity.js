// The activity feed: reads each tab's Ranch task store (written by the
// ranch-tasks hooks) and publishes what the agents report under
// shared("ranch.activity"), for tabs where Herdr shows no status, and while
// sub-agents still work after their parent stopped. The attention queue, the
// cards' status and the top bar read it; the cards' task progress reads the
// cached stores. It also publishes the agents' digest (lib/inbox.js) for the
// Inbox, pane headers, toast and board, and remembers sessions that ended. It never renames tabs: Herdr names them itself (0.1.16+), and
// the tabs Ranch named before are handed back once (releaseAutoNames).
import {
  spaces, agents, panes, terminals, machines, shared, setShared, run, exec, readTextFile, home, watchFolder,
  window as appWindow,
} from "herdr";
import { listVisible, parseStore, storeAddress, storeCandidates, withPointerIdentity } from "./lib/tasks.js";
import { AUTONAMES_KEY, SESSIONS_KEY, TASKS_DIR, SETTINGS_KEY, resolveSettings } from "./lib/settings.js";
import { subagentsWorking } from "./lib/format.js";
import { homeCache } from "./lib/home.js";
import { pickTabAgent, releaseAutoNames } from "./activity-model.js";
import { DIGEST_KEY, RECENT_KEY, digestEntry, endedSessions, pushRecent } from "./lib/inbox.js";
import { pingUrl, pingDue, pruneSent, pingMessage, headerText } from "./lib/ping.js";
import { windowShown } from "./lib/panels.js";

/** Store re-read cadence without a working folder watch (every tick). */
const STORE_TTL = 2000;
/** This computer, with the tasks folder watched: a store is re-read when the
 * watch fires, and at least this often in case an event was missed. */
const LOCAL_WATCHED_TTL = 30000;
/** Another machine (each read can be a remote call): the Session panel's
 * remote task cadence. */
const REMOTE_STORE_TTL = 5000;
/** How long a pass may run before the next tick replaces it. A Herdr read
 * that never settles (seen across a mod reload) once froze the sidebar's
 * activity for good, because every later tick saw `running`. */
export const PASS_STALL_MS = 15000;
/** Shared state: { [tabId]: { state, at, subsWorking? } } from Ranch's hooks (see lib/tasks.js). */
export const ACTIVITY_KEY = "ranch.activity";
/** The layouts that carry the sidebar (and so this feed). */
export const RANCH_LAYOUTS = ["ranch", "ranch-board"];

/** A pane in `tabId` running an agent program, shaped like an agents() entry. */
function paneAgent(panesAll, tabId) {
  // The running program wins: a pane whose agent exited back to a shell keeps a stale `app`.
  const p = panesAll.find((x) => x.tab === tabId && x.terminal && (x.program ? x.program.agent : x.app));
  return p ? { address: p.terminal, pane: p.pane, tab: tabId, app: p.app, program: p.program, status: p.status } : null;
}

export class ActivityFeed {
  constructor() {
    this.stores = new Map(); // agent address -> { store, at, gen }
    // Local tasks folder watch: every change bumps localGen, which invalidates
    // the cached local stores; localWatched is false while the watch fails.
    this.localGen = 0;
    this.localWatched = false;
    // Remote home lookup via lib/home.js (sh, then cmd.exe; failures back
    // off and retry). Local machines answer straight from herdr's home().
    this.homeFor = homeCache(exec, home);
    this.logged = new Set(); // distinct error messages already logged
  }

  /** Called once from the sidebar View's init(props, cx). */
  start(cx) {
    this.watchLocalTasks(cx);
    cx.timer.every(2000, (cx) => this.tick(cx));
    this.tick(cx);
  }

  /** Watches ~/.herdr/ranch/tasks (it may not exist yet: retried every 3 s). */
  watchLocalTasks(cx) {
    if (this.watching) return;
    this.watching = true;
    const dir = `${home()}/${TASKS_DIR}`;
    cx.spawn(async (cx) => {
      for (;;) {
        this.localWatched = true;
        try {
          await watchFolder(dir);
        } catch {
          this.localWatched = false;
          this.localGen++;
          await cx.sleep(3000);
          continue;
        }
        this.localGen++;
      }
    });
  }

  /** Can a cached store still be used for `machine` (null: this computer)? */
  storeFresh(cached, machine, now = Date.now()) {
    const age = now - cached.at;
    if (machine != null) return age < REMOTE_STORE_TTL;
    // Watched: valid until the folder changes (gen moves on), up to 30 s.
    if (this.localWatched) return cached.gen === this.localGen && age < LOCAL_WATCHED_TTL;
    return age < STORE_TTL;
  }

  /** One cheap, idempotent pass over all tabs; async work happens in a spawn. */
  tick(cx) {
    // A slow pass (remote exec) must not overlap the next tick, but a stalled
    // one is replaced; its late results are dropped by generation.
    if (this.running && Date.now() - (this.runningAt ?? 0) < PASS_STALL_MS) return;
    const gen = (this.passGen = (this.passGen ?? 0) + 1);
    this.running = true;
    this.runningAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        await this.pass(gen);
      } catch (err) {
        this.logOnce(err);
      } finally {
        if (gen === this.passGen) this.running = false;
      }
    });
  }

  logOnce(err) {
    const msg = String(err?.message ?? err);
    if (this.logged.has(msg)) return;
    this.logged.add(msg);
    console.log(`ranch-sidebar activity: ${msg}`);
  }

  /** False once a newer pass has replaced the one numbered `gen`. */
  current(gen) {
    return gen == null || gen === this.passGen;
  }

  async pass(gen) {
    if (!RANCH_LAYOUTS.includes(shared("layout"))) return;
    this.releaseNames();
    const agentsNow = agents();
    const panesNow = panes();
    const terminalsNow = terminals();
    const activity = {};
    for (const space of spaces()) {
      for (const tab of space.tabs) {
        try {
          const agent = pickTabAgent({ tabId: tab.id, agents: agentsNow, panes: panesNow, terminals: terminalsNow })
            ?? paneAgent(panesNow, tab.id);
          if (!agent) continue;
          const store = await this.loadStore(agent.address, space.machine, agent.app);
          if (!this.current(gen)) return;
          const act = store?.session?.activity;
          // Herdr sub-agents belong to their parent's tab, so any agent in the
          // tab may be the parent (the first one found could be a child).
          const now = Date.now();
          const parents = new Set([agent.address, ...agentsNow.filter((a) => a.tab === tab.id).map((a) => a.address)]);
          const subs = subagentsWorking({ terminals: terminalsNow, parent: agent.address, subagents: store?.subagents, now })
            || [...parents].some((p) => subagentsWorking({ terminals: terminalsNow, parent: p, now }));
          if (act || subs) activity[tab.id] = subs ? { ...(act ?? {}), subsWorking: true } : act;
        } catch (err) {
          this.logOnce(err);
        }
      }
    }
    if (!this.current(gen)) return;
    if (JSON.stringify(activity) !== JSON.stringify(shared(ACTIVITY_KEY) ?? {})) setShared(ACTIVITY_KEY, activity);
    await this.publishDigest(gen, agentsNow, panesNow, activity);
  }

  /**
   * Every agent's digest entry (lib/inbox.js), and the sessions that ended
   * since the last pass, kept in RECENT_KEY. An agent counts as ended only
   * when its machine's layout is ready (a loading or offline machine lists no
   * agents), and never on the first pass (the saved digest may predate a restart).
   */
  async publishDigest(gen, agentsNow, panesNow, activity) {
    const spaceList = spaces();
    const spaceById = new Map(spaceList.map((sp) => [sp.id, sp]));
    const digest = {};
    for (const agent of agentsNow) {
      try {
        const space = spaceById.get(agent.space) ?? null;
        const store = await this.loadStore(agent.address, space?.machine ?? null, agent.app);
        if (!this.current(gen)) return;
        const pane = panesNow.find((p) => p.pane === agent.pane) ?? null;
        digest[agent.address] = digestEntry({ agent, store, pane, space, activity: activity[agent.tab] });
      } catch (err) {
        this.logOnce(err);
      }
    }
    if (!this.current(gen)) return;
    // Only machines whose layout is ready can say an agent is gone.
    const ready = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name ?? null));
    const before = {}, waiting = {};
    for (const [k, d] of Object.entries(this.lastDigest ?? {})) (ready.has(d.machine ?? null) ? before : waiting)[k] = d;
    if (this.lastDigest) {
      const ended = endedSessions(before, digest);
      if (ended.length) setShared(RECENT_KEY, pushRecent(shared(RECENT_KEY), ended));
    }
    this.lastDigest = { ...waiting, ...digest };
    if (JSON.stringify(digest) !== JSON.stringify(shared(DIGEST_KEY) ?? {})) setShared(DIGEST_KEY, digest);
    this.maybePing(digest);
  }

  /**
   * Phone ping (lib/ping.js), only when set up in Ranch settings: agents that
   * have needed you for `delaySec` while the window was away, once per
   * blocked spell, in one message.
   */
  maybePing(digest, now = Date.now()) {
    const set = resolveSettings(shared(SETTINGS_KEY)).ping;
    const shown = windowShown(appWindow());
    if (shown) this.hiddenSince = null;
    else this.hiddenSince ??= now;
    this.pingSent = pruneSent(this.pingSent, digest);
    const url = set.on ? pingUrl(set.server, set.topic) : null;
    if (!url) return;
    const due = pingDue(digest, { hiddenSince: this.hiddenSince, sent: this.pingSent, now, delayMs: Math.max(15, set.delaySec) * 1000 });
    if (!due.length) return;
    for (const d of due) this.pingSent[d.address] = d.since;
    const msg = pingMessage(due, set.details);
    try {
      Promise.resolve(fetch(url, {
        method: "POST",
        headers: { Title: headerText(msg.title), Tags: "bell", Priority: "high" },
        body: msg.body,
      })).catch((err) => this.logOnce(err));
    } catch (err) {
      this.logOnce(err);
    }
  }

  /** Hands tabs Ranch named back to Herdr, once (activity-model.js releaseAutoNames). */
  releaseNames() {
    const records = shared(AUTONAMES_KEY);
    if (!records || typeof records !== "object" || !Object.keys(records).length) return;
    const loading = machines().some((m) => m.layout === "loading");
    const { release, rest } = releaseAutoNames(records, spaces(), loading);
    for (const id of release) run("tab.rename", { id, name: "" });
    setShared(AUTONAMES_KEY, Object.keys(rest).length ? rest : null);
    // Session names Ranch remembered for renaming resumed sessions.
    if (!Object.keys(rest).length && shared(SESSIONS_KEY)) setShared(SESSIONS_KEY, null);
  }

  /** Render-time access: the last loaded store for an agent, no I/O. */
  cachedStore(address) {
    return this.stores.get(address)?.store ?? null;
  }

  async loadStore(address, machine, app) {
    // A remote agent's store is named by its machine-local terminal id.
    const local = storeAddress(address, machine);
    const [terminal, legacy] = storeCandidates(local);
    if (!terminal) return null;
    const cached = this.stores.get(address);
    if (cached && this.storeFresh(cached, machine)) return cached.store;
    // A change while the read runs leaves gen behind: the next tick re-reads.
    const gen = this.localGen;
    let store = null;
    try {
      const dir = await this.homeFor(machine);
      if (dir) {
        const terminalText = await readTextFile(`${dir}/${TASKS_DIR}/${terminal}`, { on: machine });
        const [session] = terminalText == null ? [] : storeCandidates(local, terminalText);
        const file = session ?? (terminalText == null ? legacy : terminal);
        const text = terminalText == null || session
          ? await readTextFile(`${dir}/${TASKS_DIR}/${file}`, { on: machine })
          : terminalText;
        const parsed = withPointerIdentity(parseStore(text), terminalText);
        if (listVisible(parsed, { app })) store = parsed.store;
      }
    } catch (err) {
      this.logOnce(err);
    }
    this.stores.set(address, { store, at: Date.now(), gen });
    return store;
  }
}
