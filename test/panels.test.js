import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { blockShown, PanelVisibility } from "../lib/panels.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ranch = () => JSON.parse(readFileSync(join(root, "layouts/ranch.json"), "utf8"));
const find = (node, id) => node?.id === id ? node : (node?.children ?? []).map((c) => find(c, id)).find(Boolean) ?? null;
const PANELS = [["session", "ranch-session"], ["files", "ranch-files"], ["changes", "ranch-changes"], ["settings", "ranch-settings"]];

test("blockShown: the shipped layout hides every panel until the panel column opens", () => {
  const l = ranch();
  for (const [id, mod] of PANELS) assert.equal(blockShown(l, { id, mod }), false, id);
  assert.equal(blockShown(l, { id: "tree", mod: "ranch-sidebar" }), true);
});

test("blockShown: an open panel column shows only the stack's active child", () => {
  const l = ranch();
  find(l, "panel").hidden = false;
  find(l, "panel-body").active = "changes";
  const shown = Object.fromEntries(PANELS.map(([id, mod]) => [id, blockShown(l, { id, mod })]));
  assert.deepEqual(shown, { session: false, files: false, changes: true, settings: false });
});

test("blockShown: a stack without active shows its first child", () => {
  const l = ranch();
  find(l, "panel").hidden = false;
  delete find(l, "panel-body").active;
  assert.equal(blockShown(l, { id: "session", mod: "ranch-session" }), true);
  assert.equal(blockShown(l, { id: "files", mod: "ranch-files" }), false);
});

test("blockShown: matches by id when layout nodes carry no content", () => {
  const l = { id: "root", type: "column", children: [
    { id: "panel", type: "column", hidden: true, children: [{ id: "files", type: "block" }] },
  ] };
  assert.equal(blockShown(l, { id: "files", mod: "ranch-files" }), false);
  l.children[0].hidden = false;
  assert.equal(blockShown(l, { id: "files", mod: "ranch-files" }), true);
});

test("blockShown: unknown layout or no matching block never skips work", () => {
  assert.equal(blockShown(null, { id: "files", mod: "ranch-files" }), true);
  assert.equal(blockShown({ id: "root", type: "row", children: [] }, { id: "files", mod: "ranch-files" }), true);
});

test("PanelVisibility: justShown on the first visible check after hidden; missed hands back once", () => {
  let visible = false;
  const v = new PanelVisibility(() => visible);
  assert.equal(v.check(), false);
  v.skip();
  assert.equal(v.check(), false);
  visible = true;
  assert.equal(v.check(), true);
  assert.equal(v.justShown, true);
  assert.equal(v.check(), true);
  assert.equal(v.justShown, false);
  assert.equal(v.takeMissed(), true);
  assert.equal(v.takeMissed(), false);
});

test("PanelVisibility: a probe that throws counts as shown", () => {
  const v = new PanelVisibility(() => { throw new Error("no layout"); });
  assert.equal(v.check(), true);
});

test("windowShown: only an explicit visible:false hides the window", async () => {
  const { windowShown } = await import("../lib/panels.js");
  assert.equal(windowShown({ visible: false }), false);
  assert.equal(windowShown({ visible: true }), true);
  assert.equal(windowShown({ platform: "linux" }), true, "older Herdr without the field");
  assert.equal(windowShown(null), true, "herdr-app check has no window");
  assert.equal(windowShown(undefined), true);
});

test("readLayoutOptions: missing or throwing layoutOptions reads as no options", async () => {
  const { readLayoutOptions } = await import("../lib/panels.js");
  assert.deepEqual(readLayoutOptions(undefined), {});
  assert.deepEqual(readLayoutOptions(() => { throw new Error("no layout"); }), {});
  assert.deepEqual(readLayoutOptions(() => null), {});
  assert.deepEqual(readLayoutOptions(() => ({ status_bar: false })), { status_bar: false });
});

test("windowFocused: only an explicit active:false", async () => {
  const { windowFocused } = await import("../lib/panels.js");
  assert.equal(windowFocused({ active: false }), false);
  assert.equal(windowFocused({ active: true }), true);
  assert.equal(windowFocused(null), true);
});

test("ScanPacer: fast scans don't wait; slow ones back off 5x, capped at 60 s", async () => {
  const { ScanPacer } = await import("../lib/panels.js");
  const p = new ScanPacer();
  p.started(0); p.finished(200);
  assert.equal(p.watchReady(201), true, "fast scan: a change scans at once");
  assert.equal(p.pollReady(5000), false, "poll never sooner than 10 s");
  assert.equal(p.pollReady(10_200), true);
  p.started(20_000); p.finished(22_000); // 2 s scan -> 10 s wait
  assert.equal(p.watchReady(25_000), false, "held back");
  assert.equal(p.takeDue(30_000), false, "still waiting");
  assert.equal(p.takeDue(32_000), true, "the held change runs once the wait is over");
  assert.equal(p.takeDue(33_000), false, "only once");
  p.started(40_000); p.finished(70_000); // 30 s scan -> capped at 60 s
  assert.equal(p.watchReady(129_000), false);
  assert.equal(p.watchReady(130_000), true);
  assert.equal(p.pollReady(130_000), true);
});

test("ScanPacer: finished() without started() changes nothing", async () => {
  const { ScanPacer } = await import("../lib/panels.js");
  const p = new ScanPacer();
  p.finished(5000);
  assert.equal(p.watchReady(0), true);
});
