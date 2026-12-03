import { test } from "node:test";
import assert from "node:assert/strict";
import { readArgs, sendArgs, keysArgs, helperArgs, hcName, screenLines, readText, promptOptions, ciBrief, runIdFromUrl, reviewPrompt } from "../lib/agent-io.js";

test("hc argument builders", () => {
  assert.deepEqual(readArgs("box/t3", 40), ["read", "box/t3", "--lines", "40"]);
  assert.deepEqual(sendArgs("t1", "go on"), ["send", "t1", "go on"]);
  assert.deepEqual(sendArgs("t1", "no", { blocked: true }), ["send", "--force", "t1", "no"]);
  assert.deepEqual(keysArgs("t1", ["esc"]), ["keys", "t1", "esc"]);
  assert.deepEqual(keysArgs("t1", "1"), ["keys", "t1", "1"]);
  assert.deepEqual(helperArgs({ parent: "t1", cwd: "/r", argv: ["codex", "review"], name: "review-x" }),
    ["run", "--bg", "--parent", "t1", "--cwd", "/r", "--name", "review-x", "--label", "ranch.helper=1", "--", "codex", "review"]);
  assert.deepEqual(helperArgs({ parent: "box/t1", cwd: "/r", argv: ["pi"], machine: "box" }).slice(0, 8),
    ["run", "--bg", "--parent", "box/t1", "--cwd", "/r", "--on", "box"]);
  assert.equal(hcName("Review: feat/Login!"), "review-feat-login");
  assert.equal(hcName("!!!"), "helper");
  assert.ok(hcName("x".repeat(50)).length <= 32);
});

test("screenLines strips escapes and trailing blank lines; readText takes JSON too", () => {
  assert.deepEqual(screenLines("\u001b[31mred\u001b[0m  \nok\n\n\n"), ["red", "ok"]);
  assert.deepEqual(screenLines("a\nb\nc", 2), ["b", "c"]);
  assert.equal(readText('{"text":"hi"}'), "hi");
  assert.equal(readText("plain"), "plain");
});

test("promptOptions reads a Claude Code permission menu", () => {
  const screen = [
    "Do you want to make this edit to src/a.ts?",
    "❯ 1. Yes",
    "  2. Yes, allow all edits during this session (shift+tab)",
    "  3. No, and tell Claude what to do differently (esc)",
  ];
  const o = promptOptions(screen);
  assert.deepEqual(o.map((x) => x.key), ["1", "2", "3"]);
  assert.equal(o[0].selected, true);
  assert.equal(o[2].label, "No, and tell Claude what to do differently (esc)");
});

test("promptOptions: boxed menus, y/n questions, and no prompt", () => {
  assert.deepEqual(promptOptions(["│ › 1. Approve   │", "│   2. Deny      │"]).map((x) => x.label), ["Approve", "Deny"]);
  assert.deepEqual(promptOptions(["Overwrite file? (y/n)"]).map((x) => x.key), ["y", "n"]);
  assert.deepEqual(promptOptions(["Working…", "1. not a menu"]), []);
  assert.deepEqual(promptOptions([]), []);
});

test("ciBrief bounds the log and names the check; runIdFromUrl", () => {
  const log = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  const brief = ciBrief({ name: "test", url: "https://github.com/o/r/actions/runs/42/job/7", log, branch: "feat" }, 5);
  assert.match(brief, /CI check "test" failed on feat\./);
  assert.match(brief, /line 99/);
  assert.doesNotMatch(brief, /line 94\n/);
  assert.equal(runIdFromUrl("https://github.com/o/r/actions/runs/42/job/7"), "42");
  assert.equal(runIdFromUrl("https://ci.example/x"), null);
  assert.match(reviewPrompt({ branch: "feat", base: "main" }), /main\.\.\.feat/);
});
