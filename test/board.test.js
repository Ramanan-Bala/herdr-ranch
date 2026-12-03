import { test } from "node:test";
import assert from "node:assert/strict";
import { boardColumns, COLUMNS } from "../lib/board.js";

test("boardColumns: four columns, each in its own order", () => {
  const cols = boardColumns({
    a: { address: "a", status: "blocked", since: 5 },
    b: { address: "b", status: "blocked", since: 1 },
    c: { address: "c", status: "done", since: 1 },
    d: { address: "d", status: "done", since: 9 },
    e: { address: "e", status: "working", since: 3 },
    f: { address: "f", status: null, title: "zeta" },
    g: { address: "g", status: "idle", title: "alpha" },
  });
  assert.deepEqual(COLUMNS.map((c) => c.id), ["blocked", "working", "done", "idle"]);
  assert.deepEqual(cols.blocked.map((d) => d.address), ["b", "a"]);
  assert.deepEqual(cols.done.map((d) => d.address), ["d", "c"]);
  assert.deepEqual(cols.idle.map((d) => d.address), ["g", "f"]);
  assert.deepEqual(cols.working.map((d) => d.address), ["e"]);
});
