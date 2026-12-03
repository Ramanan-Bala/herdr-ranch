// The activity feed's pass must not freeze for good when a Herdr read never
// settles (seen across a mod reload): after PASS_STALL_MS the next tick starts
// a new pass, and the stalled one's late result is dropped. activity.js is
// loaded under Node with "herdr" stubbed (module.registerHooks). Also: the
// one-time hand-back of tabs the old Ranch tab namer renamed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, copyFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Copy lib/ only when missing: re-syncing here races other test files that
// import the copies while they are rewritten (npm test syncs first anyway).
const libDir = join(root, "mods/ranch-sidebar/lib");
for (const f of readdirSync(join(root, "lib"))) {
  if (!f.endsWith(".js") || existsSync(join(libDir, f))) continue;
  mkdirSync(libDir, { recursive: true });
  copyFileSync(join(root, "lib", f), join(libDir, f));
}

globalThis.__namer = { shared: { layout: "ranch" }, sets: [], reads: 0, hang: true };
const herdrSource = `
const H = globalThis.__namer;
export const spaces = () => H.spaces ?? [{ id: "s1", name: "proj", machine: null, tabs: [{ id: "tb1", name: "1" }] }];
export const machines = () => H.machines ?? [{ name: null, layout: "ready" }];
export const agents = () => [{ address: "t1", tab: "tb1", pane: "p1", app: "pi", program: { name: "Pi" } }];
export const panes = () => [{ pane: "p1", tab: "tb1", terminal: "t1", cwd: "/home/u/proj" }];
export const terminals = () => [{ address: "t1", state: "live" }];
export const shared = (k) => H.shared[k];
export const setShared = (k, v) => { H.shared[k] = v; H.sets.push(k); };
export const run = (name, args) => { (H.runs ??= []).push([name, args]); };
export const window = () => H.window?.() ?? { visible: true };
export const hc = () => Promise.resolve({ code: 1, stdout: "", stderr: "" });
export const openOverlay = () => "o1";
export const exec = () => Promise.resolve({ code: 1, stdout: "", stderr: "" });
export const readTextFile = () => { H.reads++; return H.hang ? new Promise(() => {}) : Promise.resolve(null); };
export const home = () => "/home/u";
export const watchFolder = (...a) => (globalThis.__namerWatch ? globalThis.__namerWatch(...a) : new Promise(() => {}));
`;
const data = (s) => `data:text/javascript,${encodeURIComponent(s)}`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "herdr") return { url: data(herdrSource), shortCircuit: true };
    return next(specifier, context);
  },
});

const { ActivityFeed, PASS_STALL_MS } = await import(join(root, "mods/ranch-sidebar/activity.js"));
const { pickTabAgent, releaseAutoNames } = await import(join(root, "mods/ranch-sidebar/activity-model.js"));

const flush = () => new Promise((r) => setImmediate(r));
const cx = { spawn: (fn) => { fn(cx); }, timer: { every() {} }, notify() {} };

test("a stalled pass is replaced after PASS_STALL_MS, not waited on forever", async () => {
  const H = globalThis.__namer;
  const namer = new ActivityFeed();
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    namer.tick(cx);
    await flush();
    assert.equal(H.reads, 1, "first pass reads the store and hangs");
    namer.tick(cx);
    await flush();
    assert.equal(H.reads, 1, "a tick inside the stall window does not overlap");
    now += PASS_STALL_MS + 1;
    H.hang = false;
    namer.tick(cx);
    for (let i = 0; i < 10; i++) await flush();
    assert.ok(H.reads >= 2, "the next tick after the stall starts a new pass");
    assert.equal(namer.running, false, "the new pass finishes");
  } finally {
    Date.now = realNow;
  }
});

test("store cache: local stores live until the tasks-folder watch fires; remote ones 5 s", () => {
  const namer = new ActivityFeed();
  const at = 1_000_000;
  // No watch (yet, or it failed): re-read every tick (2 s).
  assert.equal(namer.storeFresh({ at, gen: 0 }, null, at + 1999), true);
  assert.equal(namer.storeFresh({ at, gen: 0 }, null, at + 2001), false);
  // Watched and unchanged: kept for up to 30 s.
  namer.localWatched = true;
  assert.equal(namer.storeFresh({ at, gen: 0 }, null, at + 20_000), true);
  assert.equal(namer.storeFresh({ at, gen: 0 }, null, at + 30_001), false);
  // A change bumps the generation: the cached store is stale at once.
  namer.localGen = 1;
  assert.equal(namer.storeFresh({ at, gen: 0 }, null, at + 1), false);
  // Another machine: 5 s, whatever the local watch says.
  assert.equal(namer.storeFresh({ at, gen: 1 }, "box", at + 4_999), true);
  assert.equal(namer.storeFresh({ at, gen: 1 }, "box", at + 5_001), false);
});

test("watchLocalTasks bumps the generation on every change and marks a failed watch", async () => {
  const namer = new ActivityFeed();
  const events = [];
  let fire;
  globalThis.__namerWatch = () => new Promise((resolve, reject) => { fire = { resolve, reject }; });
  const cxw = { spawn: (fn) => { fn({ sleep: () => new Promise(() => {}) }); } };
  namer.watchLocalTasks(cxw);
  await flush();
  assert.equal(namer.localWatched, true);
  fire.resolve([]);
  await flush();
  events.push(namer.localGen);
  fire.reject(new Error("gone"));
  await flush();
  assert.equal(namer.localWatched, false);
  assert.equal(events[0], 1);
  assert.equal(namer.localGen, 2);
});

test("pickTabAgent never picks a sub-agent over its parent, prefers focus then busy", () => {
  const agents = [{ address: "t2", tab: "tab1", pane: "p2" }, { address: "t1", tab: "tab1", pane: "p1" }];
  assert.equal(pickTabAgent({ tabId: "tab1", agents, terminals: [{ address: "t2", parent: "t1" }] }).address, "t1");
  assert.equal(pickTabAgent({ tabId: "tab1", agents: [agents[0]], terminals: [{ address: "t2", parent: "t1" }] }).address, "t2");
  const three = [{ address: "t1", tab: "tab1", pane: "p1" }, { address: "t2", tab: "tab1", pane: "p2", status: "working" }, { address: "t3", tab: "tab1", pane: "p3" }];
  assert.equal(pickTabAgent({ tabId: "tab1", agents: three, panes: [{ pane: "p3", tab: "tab1", focused: true }] }).address, "t3");
  assert.equal(pickTabAgent({ tabId: "tab1", agents: three }).address, "t2");
  assert.equal(pickTabAgent({ tabId: "tab1" }), null);
});

test("releaseAutoNames: hands back tabs still carrying Ranch's name, keeps the person's renames", () => {
  const records = { a: { name: "fix login" }, b: { name: "old name" }, c: { name: "gone" } };
  const spaceList = [{ tabs: [{ id: "a", name: "fix login", named: true }, { id: "b", name: "my own name", named: true }] }];
  assert.deepEqual(releaseAutoNames(records, spaceList, false), { release: ["a"], rest: {} });
  // A machine still loading: an unseen tab's record waits for the next pass.
  assert.deepEqual(releaseAutoNames(records, spaceList, true), { release: ["a"], rest: { c: { name: "gone" } } });
  assert.deepEqual(releaseAutoNames(null, spaceList, false), { release: [], rest: {} });
});

test("the feed's first pass renames Ranch-named tabs to \"\" and clears the old records", async () => {
  const H = globalThis.__namer;
  H.hang = false;
  H.runs = [];
  H.spaces = [{ id: "s1", name: "proj", machine: null, tabs: [{ id: "tb1", name: "fix login", named: true }, { id: "tb2", name: "mine", named: true }] }];
  H.shared["ranch.autoNames"] = { tb1: { name: "fix login" }, tb2: { name: "was ranch" } };
  H.shared["ranch.sessions"] = { s: "fix login" };
  const feed = new ActivityFeed();
  feed.tick(cx);
  for (let i = 0; i < 10; i++) await flush();
  assert.deepEqual(H.runs, [["tab.rename", { id: "tb1", name: "" }]]);
  assert.equal(H.shared["ranch.autoNames"], null);
  assert.equal(H.shared["ranch.sessions"], null);
  H.runs = [];
  feed.tick(cx);
  for (let i = 0; i < 10; i++) await flush();
  assert.deepEqual(H.runs, [], "only once");
  delete H.spaces;
});

test("phone ping: off by default; once per blocked spell while the window is away", () => {
  const feed = new ActivityFeed();
  const posts = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => { posts.push([url, init]); return Promise.resolve({ ok: true }); };
  const H = globalThis.__namer;
  const before = H.shared["ranch.settings"];
  try {
    H.window = () => ({ visible: false });
    const digest = { t1: { address: "t1", status: "blocked", since: 1000, program: "Codex", spaceName: "app", title: "Fix login" } };
    feed.maybePing(digest, 100_000);
    feed.maybePing(digest, 200_000);
    assert.equal(posts.length, 0, "no settings: nothing is sent");
    H.shared["ranch.settings"] = { ping: { on: true, topic: "my-topic", delaySec: 60 } };
    feed.hiddenSince = null;
    feed.maybePing(digest, 300_000);
    assert.equal(posts.length, 0, "the window just went away");
    feed.maybePing(digest, 361_000);
    assert.equal(posts.length, 1);
    assert.equal(posts[0][0], "https://ntfy.sh/my-topic");
    assert.equal(posts[0][1].body, "Open Herdr to answer.", "no details unless asked");
    feed.maybePing(digest, 400_000);
    assert.equal(posts.length, 1, "once per blocked spell");
    feed.maybePing({ t1: { ...digest.t1, status: "working" } }, 410_000);
    feed.maybePing({ t1: { ...digest.t1, since: 405_000 } }, 470_000);
    assert.equal(posts.length, 2, "a new spell pings again");
    H.window = () => ({ visible: true });
    feed.maybePing({ t1: { ...digest.t1, since: 500_000 } }, 900_000);
    assert.equal(posts.length, 2, "not while the window is on screen");
  } finally {
    globalThis.fetch = realFetch;
    H.window = undefined;
    H.shared["ranch.settings"] = before;
  }
});
