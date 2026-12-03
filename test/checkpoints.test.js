// Turn checkpoints end to end on a real repository: take one, let an "agent"
// change files, plan the undo, carry it out, and check the worktree is back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeCheckpoint } from "../adapters/checkpoint.js";
import {
  refTerminal, checkpointPrefix, refsToPrune, listCheckpointArgs, parseCheckpoints, undoPlan, undoCommands,
} from "../lib/checkpoints.js";

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "ranch-ckpt-test-"));
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "t@example.com"]);
  git(dir, ["config", "user.name", "T"]);
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, "b.txt"), "keep\n");
  writeFileSync(join(dir, ".gitignore"), "ignored.log\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "init"]);
  return dir;
}

test("refs and plans", () => {
  assert.equal(refTerminal("box/t7"), "t7");
  assert.equal(refTerminal("t12"), "t12");
  assert.equal(refTerminal(""), null);
  assert.equal(checkpointPrefix("t3"), "refs/ranch/checkpoints/t3/");
  assert.deepEqual(refsToPrune(["r3", "r1", "r2"], 2), ["r1"]);
  assert.deepEqual(listCheckpointArgs("t3"), ["for-each-ref", "--format=%(refname)", "refs/ranch/checkpoints/t3/"]);
  const list = parseCheckpoints("refs/ranch/checkpoints/t3/01700000000000\nrefs/ranch/checkpoints/t3/01800000000000\njunk\n");
  assert.deepEqual(list.map((c) => c.at), [1800000000000, 1700000000000]);
  const plan = undoPlan("M\ta.txt\nD\tb.txt\nA\tnew.txt\n", "scratch.txt\nback.txt\n", "a.txt\nb.txt\nback.txt\n");
  assert.deepEqual(plan, { restore: ["a.txt", "b.txt", "back.txt"], remove: ["new.txt"], clean: ["scratch.txt"] });
  assert.deepEqual(undoCommands("R", plan).map((c) => c[0]), ["restore", "restore", "clean"]);
});

test("takeCheckpoint snapshots without touching HEAD, index or branches; undo restores", () => {
  const dir = repo();
  try {
    writeFileSync(join(dir, "a.txt"), "one (person's edit before the turn)\n");
    writeFileSync(join(dir, "draft.txt"), "untracked before the turn\n");
    writeFileSync(join(dir, "ignored.log"), "noise\n");
    const headBefore = git(dir, ["rev-parse", "HEAD"]);
    const statusBefore = git(dir, ["status", "--porcelain"]);
    const r = takeCheckpoint({ cwd: dir, terminal: "t5", now: 1800000000000 });
    assert.equal(r.ok, true, r.skipped);
    assert.equal(git(dir, ["rev-parse", "HEAD"]), headBefore);
    assert.equal(git(dir, ["status", "--porcelain"]), statusBefore);
    assert.equal(git(dir, ["branch", "--list"]).trim(), "* main");
    const files = git(dir, ["ls-tree", "-r", "--name-only", r.ref]).split("\n").filter(Boolean);
    assert.deepEqual(files.sort(), [".gitignore", "a.txt", "b.txt", "draft.txt"]);
    // Unchanged: no second ref.
    assert.equal(takeCheckpoint({ cwd: dir, terminal: "t5", now: 1800000001000 }).skipped, "unchanged");

    // The agent's turn.
    writeFileSync(join(dir, "a.txt"), "agent rewrote this\n");
    unlinkSync(join(dir, "b.txt"));
    writeFileSync(join(dir, "staged-new.txt"), "agent added and staged\n");
    git(dir, ["add", "staged-new.txt"]);
    writeFileSync(join(dir, "scratch.txt"), "agent scratch\n");
    unlinkSync(join(dir, "draft.txt"));

    const [ckpt] = parseCheckpoints(git(dir, listCheckpointArgs("t5")));
    const plan = undoPlan(
      git(dir, ["-c", "core.quotepath=off", "diff", "--name-status", "--no-renames", ckpt.ref]),
      git(dir, ["ls-files", "--others", "--exclude-standard"]),
      git(dir, ["ls-tree", "-r", "--name-only", ckpt.ref]),
      git(dir, ["ls-files"]),
    );
    assert.deepEqual(plan.remove, ["staged-new.txt"]);
    assert.deepEqual(plan.clean, ["scratch.txt"]);
    assert.deepEqual(plan.restore, ["a.txt", "b.txt", "draft.txt"]);
    for (const args of undoCommands(ckpt.ref, plan)) git(dir, args);
    assert.equal(readFileSync(join(dir, "draft.txt"), "utf8"), "untracked before the turn\n");
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "one (person's edit before the turn)\n");
    assert.equal(readFileSync(join(dir, "b.txt"), "utf8"), "keep\n");
    assert.equal(existsSync(join(dir, "staged-new.txt")), false);
    assert.equal(existsSync(join(dir, "scratch.txt")), false);
    assert.equal(existsSync(join(dir, "ignored.log")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("takeCheckpoint keeps the newest 20 and is quiet outside a repository", () => {
  const dir = repo();
  try {
    for (let i = 0; i < 23; i++) {
      writeFileSync(join(dir, "a.txt"), `v${i}\n`);
      assert.equal(takeCheckpoint({ cwd: dir, terminal: "t1", now: 1800000000000 + i * 1000 }).ok, true);
    }
    const list = parseCheckpoints(git(dir, listCheckpointArgs("t1")));
    assert.equal(list.length, 20);
    assert.equal(list[0].at, 1800000022000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const bare = mkdtempSync(join(tmpdir(), "ranch-ckpt-none-"));
  try {
    assert.equal(takeCheckpoint({ cwd: bare, terminal: "t1" }).ok, false);
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

test("unchangedPaths compares blob ids", async () => {
  const { unchangedPaths } = await import("../lib/checkpoints.js");
  const same = unchangedPaths(["a", "b"], "111\n222\n", "100644 blob 111\ta\n100644 blob 999\tb\n");
  assert.deepEqual([...same], ["a"]);
  assert.equal(unchangedPaths(["a"], "", "").size, 0);
});

test("the Claude prompt hook takes a checkpoint in the background", async () => {
  const dir = repo();
  const home = mkdtempSync(join(tmpdir(), "ranch-ckpt-home-"));
  try {
    writeFileSync(join(dir, "a.txt"), "edited\n");
    const bin = new URL("../bin/ranch-tasks", import.meta.url).pathname;
    execFileSync(process.execPath, [bin, "claude"], {
      input: JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "go", cwd: dir, session_id: "s1" }),
      env: { ...process.env, HC_TERMINAL_ID: "t42", RANCH_HOME: home, RANCH_REMIND: "0", HOME: home },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let list = [];
    for (let i = 0; i < 50 && !list.length; i++) {
      await new Promise((r) => setTimeout(r, 100));
      list = parseCheckpoints(git(dir, listCheckpointArgs("t42")));
    }
    assert.equal(list.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
