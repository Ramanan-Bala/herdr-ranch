import { test } from "node:test";
import assert from "node:assert/strict";
import { pingUrl, pingDue, pruneSent, pingMessage, headerText } from "../lib/ping.js";

test("pingUrl: https only, a plain topic", () => {
  assert.equal(pingUrl("", "abc_1"), "https://ntfy.sh/abc_1");
  assert.equal(pingUrl("https://ntfy.example.com/", "t"), "https://ntfy.example.com/t");
  assert.equal(pingUrl("http://ntfy.sh", "t"), null);
  assert.equal(pingUrl("https://ntfy.sh", "a/b"), null);
  assert.equal(pingUrl("https://ntfy.sh", ""), null);
});

test("pingDue, pruneSent, pingMessage, headerText", () => {
  const digest = { a: { address: "a", status: "blocked", since: 0, program: "Claude Code", spaceName: "app", title: "T" }, b: { address: "b", status: "working", since: 0 } };
  assert.deepEqual(pingDue(digest, { hiddenSince: 0, sent: {}, now: 60_000, delayMs: 60_000 }).map((d) => d.address), ["a"]);
  assert.deepEqual(pingDue(digest, { hiddenSince: null, sent: {}, now: 60_000, delayMs: 60_000 }), []);
  assert.deepEqual(pingDue(digest, { hiddenSince: 0, sent: { a: 0 }, now: 60_000, delayMs: 60_000 }), []);
  assert.deepEqual(pruneSent({ a: 0, b: 0, c: 1 }, digest), { a: 0 });
  assert.equal(pingMessage([digest.a], false).title, "An agent needs you");
  assert.equal(pingMessage([digest.a, digest.a], false).title, "2 agents need you");
  assert.equal(pingMessage([digest.a], true).body, "Claude Code in app: T");
  assert.equal(headerText("Ünïcode\nline"), "n code line");
});
