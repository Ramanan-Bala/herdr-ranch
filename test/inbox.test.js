import { test } from "node:test";
import assert from "node:assert/strict";
import {
  digestEntry, digestName, quietFor, inboxLists, pruneDismissed, endedSessions, pushRecent, resumeArgv, inboxCounts,
} from "../lib/inbox.js";
import { pickReviewer, baseFromOriginHead, goToAgentCommands, startReviewer, replyOverlay, reviewPrompt } from "../lib/agent-io.js";

const NOW = 1_800_000_000_000;
const agent = (o = {}) => ({ address: "t1", pane: "p1", space: "s1", space_name: "app", tab: "tb1", tab_name: "1", status: "working", since: NOW - 60000, app: "claude-code", program: { name: "Claude Code" }, ...o });

test("digestEntry: tasks, current task, where, and the latest movement", () => {
  const store = {
    updated_at: new Date(NOW - 5000).toISOString(),
    session: { id: "abc-123", title: "Fix login", first_prompt: "fix the login bug", activity: { state: "working", at: NOW - 2000 } },
    tasks: [{ title: "a", status: "completed" }, { title: "b", status: "in_progress", active_form: "Doing b" }, { title: "c", status: "cancelled" }],
    prs: [{ url: "https://github.com/o/r/pull/3", number: 3 }],
  };
  const d = digestEntry({ agent: agent(), store, pane: { cwd: "/w", branch: "fix" }, space: { id: "s1", name: "app", machine: null, folder: "/w" } });
  assert.equal(d.title, "Fix login");
  assert.equal(d.current, "Doing b");
  assert.deepEqual([d.done, d.total], [1, 2]);
  assert.equal(d.cwd, "/w");
  assert.equal(d.branch, "fix");
  assert.equal(d.sessionId, "abc-123");
  assert.equal(d.pr, "https://github.com/o/r/pull/3");
  assert.equal(d.moved, NOW - 2000);
  assert.equal(digestName(d), "Fix login");
  assert.equal(digestName(digestEntry({ agent: agent() })), "1");
});

test("quietFor: only working agents past the threshold", () => {
  assert.equal(quietFor({ status: "working", moved: NOW - 11 * 60000 }, 10, NOW), 11 * 60000);
  assert.equal(quietFor({ status: "working", moved: NOW - 9 * 60000 }, 10, NOW), 0);
  assert.equal(quietFor({ status: "blocked", moved: NOW - 99 * 60000 }, 10, NOW), 0);
  assert.equal(quietFor({ status: "working", moved: NOW - 99 * 60000 }, 0, NOW), 0);
  assert.equal(quietFor({ status: "working", moved: null }, 10, NOW), 0);
});

test("inboxLists: needs (longest first), review minus dismissed, quiet", () => {
  const digest = {
    t1: { address: "t1", status: "blocked", since: NOW - 1000 },
    t2: { address: "t2", status: "blocked", since: NOW - 9000 },
    t3: { address: "t3", status: "done", since: NOW - 5000 },
    t4: { address: "t4", status: "done", since: NOW - 3000 },
    t5: { address: "t5", status: "working", moved: NOW - 30 * 60000 },
  };
  const { needs, review, quiet } = inboxLists(digest, { dismissed: { t4: NOW - 3000 }, quietMinutes: 10, now: NOW });
  assert.deepEqual(needs.map((d) => d.address), ["t2", "t1"]);
  assert.deepEqual(review.map((d) => d.address), ["t3"]);
  assert.deepEqual(quiet.map((d) => d.address), ["t5"]);
  // A new finish (since moved) comes back after a dismissal.
  const again = inboxLists({ ...digest, t4: { ...digest.t4, since: NOW } }, { dismissed: { t4: NOW - 3000 }, now: NOW });
  assert.ok(again.review.some((d) => d.address === "t4"));
  assert.deepEqual(inboxCounts(digest, { now: NOW }), { needs: 2, review: 2, quiet: 1 });
  assert.deepEqual(pruneDismissed({ t4: 1, gone: 2 }, digest), { t4: 1 });
});

test("endedSessions and pushRecent: remember sessions worth resuming, newest first", () => {
  const before = {
    t1: { address: "t1", title: "Fix login", app: "claude-code", sessionId: "abc-123", done: 2, total: 3, cwd: "/w" },
    t2: { address: "t2", title: null, total: 0, sessionId: null },
    t3: { address: "t3", title: "Still here" },
  };
  const ended = endedSessions(before, { t3: before.t3 }, NOW);
  assert.equal(ended.length, 1);
  assert.equal(ended[0].key, "claude-code:abc-123");
  assert.equal(ended[0].folder, "/w");
  const list = pushRecent([{ key: "claude-code:abc-123", title: "old" }, { key: "x" }], ended, 2);
  assert.deepEqual(list.map((r) => r.key), ["claude-code:abc-123", "x"]);
  assert.equal(list[0].title, "Fix login");
  assert.deepEqual(pushRecent(list, []), list);
});

test("resumeArgv: per agent, with a sane session id", () => {
  assert.deepEqual(resumeArgv("claude-code", "abc-123"), ["claude", "--resume", "abc-123"]);
  assert.deepEqual(resumeArgv("codex", "0199-aa"), ["codex", "resume", "0199-aa"]);
  assert.deepEqual(resumeArgv("opencode", "ses_1234"), ["opencode", "--session", "ses_1234"]);
  assert.equal(resumeArgv("pi", "abc-123"), null);
  assert.equal(resumeArgv("claude-code", "x; rm -rf"), null);
  assert.equal(resumeArgv("claude-code", null), null);
});

test("pickReviewer prefers a second opinion; baseFromOriginHead; goToAgentCommands; replyOverlay", () => {
  const known = [
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "codex", name: "Codex", run: ["codex"], installed: true },
    { key: "opencode", run: ["opencode"], installed: true },
  ];
  assert.equal(pickReviewer(known, "claude-code").key, "codex");
  assert.equal(pickReviewer(known, "codex").key, "claude");
  assert.equal(pickReviewer([known[0]], "claude-code").key, "claude");
  assert.equal(pickReviewer([{ ...known[1], installed: false }], "x"), null);
  assert.equal(baseFromOriginHead("refs/remotes/origin/main\n"), "origin/main");
  assert.equal(baseFromOriginHead(""), null);
  assert.deepEqual(goToAgentCommands({ address: "t1", space: "s1", tab: "tb1" }).map((c) => c[0]), ["space.select", "tab.select", "pane.focus"]);
  assert.equal(replyOverlay("t1").props.terminal, "t1");
  assert.equal(replyOverlay("t1", { text: "brief" }).props.text, "brief");
  assert.match(reviewPrompt({ branch: "feat", base: null }), /uncommitted changes \(git diff HEAD\)/);
});

test("startReviewer: a helper with the agent as parent, in its folder", async () => {
  const calls = [];
  const exec = async (cmd, args, opts) => { calls.push(["exec", cmd, args, opts]); return { code: 0, stdout: "refs/remotes/origin/main\n", stderr: "" }; };
  const hc = async (args) => { calls.push(["hc", args]); return { code: 0, stdout: "started t9\n", stderr: "" }; };
  const known = [{ key: "codex", name: "Codex", run: ["codex"], installed: true }];
  const r = await startReviewer({ exec, hc, known, agent: { address: "box/t4", app: "claude-code", cwd: "/w", machine: "box", branch: "feat" } });
  assert.deepEqual(r, { ok: true, reviewer: "Codex", terminal: "t9" });
  const args = calls.find((c) => c[0] === "hc")[1];
  assert.deepEqual(args.slice(0, 8), ["run", "--bg", "--parent", "box/t4", "--cwd", "/w", "--on", "box"]);
  assert.ok(args.includes("ranch.helper=1"));
  assert.equal(args[args.length - 2], "codex");
  assert.match(args[args.length - 1], /origin\/main\.\.\.feat/);
  const none = await startReviewer({ exec, hc, known: [], agent: { address: "t1", cwd: "/w" } });
  assert.equal(none.ok, false);
});
