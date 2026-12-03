import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { toastTerminal, toastTimeout, toastContext } from "../lib/toast.js";

test("toastTerminal reads the agent from the notification's command", () => {
  assert.equal(toastTerminal({ name: "agent.focus", args: { terminal: "t3" } }), "t3");
  assert.equal(toastTerminal({ name: "x", args: { agent: "box/t1" } }), "box/t1");
  assert.equal(toastTerminal({ name: "x" }), null);
  assert.equal(toastTerminal(null), null);
});

test("toastTimeout: own timeout (capped), longer when an agent needs you", () => {
  assert.equal(toastTimeout({ timeout: 3000 }), 3000);
  assert.equal(toastTimeout({ timeout: 10 ** 9 }), 120000);
  assert.equal(toastTimeout({}, true), 12000);
  assert.equal(toastTimeout({ level: "error" }), 9000);
  assert.equal(toastTimeout({ level: "info" }), 6000);
});

test("toastContext: current task, else progress, then how many others wait", () => {
  const digest = { t1: { address: "t1", status: "blocked" }, t2: { address: "t2", status: "blocked" }, t3: { address: "t3", status: "blocked" } };
  assert.equal(toastContext({ address: "t1", current: "Running tests" }, digest), "Running tests · 2 others waiting");
  assert.equal(toastContext({ address: "t9", done: 1, total: 4 }, {}), "1/4 tasks");
  assert.equal(toastContext(null, { t2: digest.t2 }), "1 other waiting");
});

test("layout: the toast mod exists", () => {
  const layout = JSON.parse(readFileSync(new URL("../layouts/ranch.json", import.meta.url), "utf8"));
  assert.equal(layout.toast, "ranch-toast");
  assert.ok(existsSync(new URL("../mods/ranch-toast/main.js", import.meta.url)));
});
