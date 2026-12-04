import { test } from "node:test";
import assert from "node:assert/strict";
import { readArgs, screenLines, readText } from "../lib/agent-io.js";

test("readArgs builds hc read", () => {
  assert.deepEqual(readArgs("box/t3", 40), ["read", "box/t3", "--lines", "40"]);
});

test("screenLines strips escapes and trailing blank lines; readText takes JSON too", () => {
  assert.deepEqual(screenLines("\u001b[31mred\u001b[0m  \nok\n\n\n"), ["red", "ok"]);
  assert.deepEqual(screenLines("a\nb\nc", 2), ["b", "c"]);
  assert.equal(readText('{"text":"hi"}'), "hi");
  assert.equal(readText("plain"), "plain");
});
