import { test } from "node:test";
import assert from "node:assert/strict";
import { linkTarget, pathFromRaw, joinPosix, isBinaryPath } from "../lib/links.js";
import { resolveSettings } from "../lib/settings.js";

const local = (link, cwd = "/home/me/repo") => ({ link: { kind: "file", ...link }, source: { terminal: "t1", machine: null, cwd } });
const remote = (link, cwd = "/srv/app") => ({ link: { kind: "file", ...link }, source: { terminal: "box/t3", machine: "box", cwd } });

test("pathFromRaw: strips line, column, range and #L suffixes; decodes file: URIs", () => {
  assert.equal(pathFromRaw("src/a.rs:42"), "src/a.rs");
  assert.equal(pathFromRaw("src/a.rs:42:7"), "src/a.rs");
  assert.equal(pathFromRaw("src/a.rs:5-12"), "src/a.rs");
  assert.equal(pathFromRaw("src/a.rs#L5"), "src/a.rs");
  assert.equal(pathFromRaw("src/a.rs#L5-L12"), "src/a.rs");
  assert.equal(pathFromRaw("file:///srv/my%20app/x.ts"), "/srv/my app/x.ts");
  assert.equal(pathFromRaw(""), null);
});

test("joinPosix resolves . and ..", () => {
  assert.equal(joinPosix("/srv/app", "./src/../lib/x.js"), "/srv/app/lib/x.js");
  assert.equal(joinPosix("/", "/etc/hosts"), "/etc/hosts");
});

test("linkTarget: off takes nothing; remote takes only other machines' clicks", () => {
  const l = local({ raw: "src/a.rs:3", path: "/home/me/repo/src/a.rs", line: 3 });
  assert.equal(linkTarget(l, "off"), null);
  assert.equal(linkTarget(l, "remote"), null);
  assert.deepEqual(linkTarget(l, "all"), { abs: "/home/me/repo/src/a.rs", on: null, line: 3 });
  const r = remote({ raw: "src/main.go:10", path: null, line: 10 });
  assert.deepEqual(linkTarget(r, "remote"), { abs: "/srv/app/src/main.go", on: "box", line: 10 });
  assert.equal(linkTarget(r, "off"), null);
});

test("linkTarget: remote absolute paths and file: URIs; unresolvable ones pass", () => {
  assert.equal(linkTarget(remote({ raw: "/etc/nginx/nginx.conf", path: null }), "remote").abs, "/etc/nginx/nginx.conf");
  assert.equal(linkTarget(remote({ raw: "file:///srv/app/x.ts", path: null }), "remote").abs, "/srv/app/x.ts");
  assert.equal(linkTarget(remote({ raw: "src/x.ts", path: null }, null), "remote"), null, "no cwd");
  assert.equal(linkTarget(remote({ raw: "~/notes.md", path: null }), "remote"), null, "~ is not expanded");
  assert.equal(linkTarget(remote({ raw: "C:\\x\\y.txt", path: null }), "remote"), null);
});

test("linkTarget: folders, binaries and URLs pass to the next handler", () => {
  assert.equal(linkTarget(local({ raw: "src/", path: "/home/me/repo/src" }), "all"), null);
  assert.equal(linkTarget(local({ raw: "shot.png", path: "/home/me/repo/shot.png" }), "all"), null);
  assert.equal(linkTarget({ link: { kind: "url", raw: "https://x.dev", url: "https://x.dev" }, source: {} }, "all"), null);
  assert.equal(linkTarget(local({ raw: "a.rs", path: "/a.rs" }), "bogus"), null);
  assert.equal(isBinaryPath("/x/Archive.TAR"), true);
  assert.equal(isBinaryPath("/x/.env"), false);
});

test("settings: links and window defaults; an unknown link mode falls back", () => {
  const s = resolveSettings(undefined);
  assert.equal(s.links.open, "remote");
  assert.deepEqual(s.window, { title: true, badge: true });
  assert.equal(resolveSettings({ links: { open: "everything" } }).links.open, "remote");
  assert.equal(resolveSettings({ links: { open: "all" } }).links.open, "all");
});

test("withDragPath: uses drag_paths where Herdr has it, else leaves the row alone", async () => {
  const { withDragPath } = await import("../lib/file-viewer.js");
  const calls = [];
  const el = { drag_paths(paths, opts) { calls.push([paths, opts]); return this; } };
  assert.equal(withDragPath(el, "/r/a.txt", "box"), el);
  assert.deepEqual(calls, [[["/r/a.txt"], { on: "box" }]]);
  withDragPath(el, "/r/b.txt", undefined);
  assert.deepEqual(calls[1], [["/r/b.txt"], { on: null }]);
  const old = { id: 1 };
  assert.equal(withDragPath(old, "/r/a.txt", null), old, "older Herdr");
  assert.equal(withDragPath(el, null, null), el);
  assert.equal(calls.length, 2, "no path, no drag");
});
