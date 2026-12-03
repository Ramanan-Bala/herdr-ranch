import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bestOfBranches, pushCompare, usageWarning, roomiestAgent, parseIssues, issueBranch, issuePrompt, BEST_OF_MAX,
} from "../lib/launch.js";
import { pickGroup, spaceForPath, memberSummary } from "../lib/compare.js";

const NOW = 1_800_000_000;
const ok = (windows) => ({ report: { status: "ok", windows } });

test("best of N: a branch per agent; groups newest first, capped", () => {
  assert.deepEqual(bestOfBranches("agent/fix-login", ["claude", "codex"]), ["agent/fix-login-claude", "agent/fix-login-codex"]);
  assert.deepEqual(bestOfBranches("x/", ["a b"]), ["x-a-b"]);
  assert.equal(BEST_OF_MAX, 3);
  const g = pushCompare([{ id: "1" }, { id: "2" }], { id: "2", n: 1 }, 2);
  assert.deepEqual(g.map((x) => x.id), ["2", "1"]);
  assert.equal(g[0].n, 1);
});

test("usageWarning and roomiestAgent read ranch-usage state", () => {
  const states = {
    claude: ok([{ id: "session", long: "5-hour", percent: 93, resetsAt: NOW + 3600 }, { id: "wk", long: "Weekly", percent: 40 }]),
    codex: ok([{ id: "a", long: "5-hour", percent: 20, resetsAt: NOW + 100 }]),
    old: ok([{ id: "a", long: "5-hour", percent: 99, resetsAt: NOW - 1 }]),
    err: { report: { status: "error", windows: [] }, lastGood: { windows: [{ id: "a", long: "Weekly", percent: 90 }] } },
  };
  assert.deepEqual(usageWarning(states, "claude", NOW), { percent: 93, window: "5-hour", resetsAt: NOW + 3600 });
  assert.equal(usageWarning(states, "codex", NOW), null);
  assert.equal(usageWarning(states, "old", NOW), null, "a passed reset doesn't count");
  assert.equal(usageWarning(states, "err", NOW).percent, 90, "falls back to the last good reading");
  assert.equal(usageWarning(states, "missing", NOW), null);
  assert.equal(roomiestAgent(states, ["claude", "codex"], NOW, "claude"), "codex");
  assert.equal(roomiestAgent(states, ["claude"], NOW, null), null, "no agent with room");
});

test("issues: parse, branch and prompt", () => {
  const list = parseIssues(JSON.stringify([
    { number: 12, title: "Login fails", body: "Steps…", url: "https://github.com/o/r/issues/12", labels: [{ name: "bug" }] },
    { title: "no number" },
  ]));
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].labels, ["bug"]);
  assert.deepEqual(parseIssues("nope"), []);
  assert.equal(issueBranch(12, "Login fails on Safari when cookies are off"), "issue/12-login-fails-on-safari-when-cook");
  assert.equal(issueBranch(3, "!!!"), "issue/3");
  const p = issuePrompt({ ...list[0], body: "x".repeat(50) }, 10);
  assert.match(p, /^Work on GitHub issue #12: Login fails/);
  assert.match(p, /gh issue view 12/);
});

test("compare: group pick, space lookup, summary", () => {
  const groups = [{ id: "a", members: [{ key: "claude" }] }, { id: "b", members: [] }];
  assert.equal(pickGroup(groups, "zz").group.id, "a");
  assert.equal(pickGroup(groups, "a").list.length, 1);
  const spaces = [{ id: "s1", machine: null, folder: "/wt/x", tabs: [] }, { id: "s2", machine: null, folder: "/other", tabs: [{ id: "tb" }] }];
  assert.equal(spaceForPath(spaces, [], "/wt/x").id, "s1");
  assert.equal(spaceForPath(spaces, [{ tab: "tb", cwd: "/wt/y/src" }], "/wt/y").id, "s2");
  assert.equal(spaceForPath(spaces, [], "/wt/x", "box"), null);
  assert.equal(memberSummary({ files: 2, add: 10, del: 1, untracked: 1, commits: 3 }), "2 files · +10 −1 · 1 new · 3 commits");
  assert.equal(memberSummary(null), "…");
  assert.equal(memberSummary({ error: "Worktree removed" }), "Worktree removed");
});
