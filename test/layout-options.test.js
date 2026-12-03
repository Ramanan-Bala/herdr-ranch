// The layout's Settings › Look options (Herdr 0.1.19 `options`), checked
// against the rules in Herdr's AGENTS.md "Layout options": a malformed
// declaration of a supported kind is a layout error, so Ranch would not load.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const layout = JSON.parse(readFileSync(join(root, "layouts/ranch.json"), "utf8"));

const ids = new Set();
const nodes = new Map();
(function walk(n) {
  if (n?.id) { ids.add(n.id); nodes.set(n.id, n); }
  for (const c of n?.children ?? []) walk(c);
})(layout);
const find = (id) => nodes.get(id);

// Fields an option may patch (AGENTS.md: visibility, size and limits, gap,
// padding, divider, background, border, focus, shadow, radius, corners, and a
// tab block's content.pane look fields).
const NODE_FIELDS = new Set(["hidden", "size", "min", "max", "gap", "padding", "divider", "background", "border", "focus", "shadow", "radius", "corners", "content"]);
const PANE_FIELDS = new Set(["gap", "radius", "background", "border", "focus", "focus_lone", "veil", "corners", "lone", "header"]);
// Look fields of an existing pane header (never its content).
const HEADER_FIELDS = new Set(["height", "position", "reveal", "program_background"]);

test("layout options: keys, kinds, labels and defaults follow Herdr's rules", () => {
  const options = layout.options;
  assert.ok(options && typeof options === "object");
  for (const [key, opt] of Object.entries(options)) {
    assert.match(key, /^[a-z_][a-z0-9_]*$/, key);
    assert.notEqual(key, "__proto__");
    assert.ok(typeof opt.label === "string" && opt.label.length > 0, `${key} label`);
    if (opt.kind === "switch") {
      assert.equal(typeof opt.default, "boolean", `${key} default`);
      for (const v of Object.keys(opt.set ?? {})) assert.ok(v === "on" || v === "off", `${key} set ${v}`);
    } else if (opt.kind === "choice") {
      const values = opt.choices.map((c) => c.value);
      assert.ok(values.length >= 2 && values.length <= 6, `${key} has 2–6 choices`);
      assert.equal(new Set(values).size, values.length, `${key} values distinct`);
      for (const c of opt.choices) {
        assert.ok(typeof c.value === "string" && c.value.length > 0, `${key} value`);
        assert.ok(typeof c.label === "string" && c.label.length > 0, `${key} choice label`);
      }
      assert.ok(values.includes(opt.default), `${key} default is a choice`);
      for (const v of Object.keys(opt.set ?? {})) assert.ok(values.includes(v), `${key} set ${v} is declared`);
    } else {
      assert.fail(`${key}: unknown kind ${opt.kind}`);
    }
  }
});

test("layout options: patches name existing nodes and only look fields", () => {
  for (const [key, opt] of Object.entries(layout.options)) {
    for (const [value, patch] of Object.entries(opt.set ?? {})) {
      for (const [id, fields] of Object.entries(patch)) {
        assert.ok(ids.has(id), `${key}.${value}: unknown node ${id}`);
        for (const [field, v] of Object.entries(fields)) {
          assert.ok(NODE_FIELDS.has(field), `${key}.${value}.${id}: ${field} is not patchable`);
          if (field === "content") {
            // Only an existing tab block's pane style; never its content itself.
            assert.deepEqual(Object.keys(v), ["pane"], `${key}.${value}.${id}: content patches only pane`);
            for (const pf of Object.keys(v.pane)) assert.ok(PANE_FIELDS.has(pf), `${key}.${value}.${id}: pane.${pf}`);
            if (v.pane.header) {
              const authored = find(id)?.content?.pane?.header;
              assert.ok(authored, `${key}.${value}.${id}: patches a header the layout doesn't have`);
              for (const hf of Object.keys(v.pane.header)) assert.ok(HEADER_FIELDS.has(hf), `${key}.${value}.${id}: header.${hf}`);
            }
          }
        }
      }
    }
  }
});

test("layout options: rounded panes use the tab block's own opaque background as outside", () => {
  for (const [value, patch] of Object.entries(layout.options.pane_gaps.set)) {
    const main = patch.main;
    assert.equal(main.content.pane.corners.outside, main.background, value);
    assert.equal(main.content.pane.radius, null, `${value}: a pane radius would disable corners`);
    assert.ok(main.content.pane.corners.radii.every((r) => r <= 13), `${value}: radii capped at 13`);
  }
});

test("layout: link handler mods exist and declare link rules with a link.js", () => {
  for (const mod of layout.link_handlers ?? []) {
    const dir = join(root, "mods", mod);
    assert.ok(existsSync(join(dir, "link.js")), `${mod}/link.js`);
    const manifest = JSON.parse(readFileSync(join(dir, "mod.json"), "utf8"));
    assert.ok(Array.isArray(manifest.link_handlers) && manifest.link_handlers.length, `${mod} mod.json link_handlers`);
  }
});

test("layout: the pane header mod exists and reveal choices are valid", () => {
  const header = find("main").content.pane.header;
  assert.equal(header.content.mod, "ranch-pane");
  assert.ok(existsSync(join(root, "mods", "ranch-pane", "main.js")));
  for (const patch of Object.values(layout.options.pane_header.set)) {
    assert.ok(["hover", "always"].includes(patch.main.content.pane.header.reveal));
  }
});

test("board layout: same options and ids as Ranch's, plus the board beside the tab", () => {
  const board = JSON.parse(readFileSync(join(root, "layouts/ranch-board.json"), "utf8"));
  const boardIds = new Set();
  (function walk(n) { if (n?.id) boardIds.add(n.id); for (const c of n?.children ?? []) walk(c); })(board);
  for (const id of ids) assert.ok(boardIds.has(id), `board keeps ${id}`);
  assert.ok(boardIds.has("board"));
  assert.deepEqual(Object.keys(board.options), Object.keys(layout.options));
  for (const [key, opt] of Object.entries(board.options)) {
    for (const patch of Object.values(opt.set ?? {})) for (const id of Object.keys(patch)) assert.ok(boardIds.has(id), `${key}: ${id}`);
  }
  assert.equal(board.preview, "layouts/ranch-board.svg");
  assert.ok(existsSync(join(root, "layouts/ranch-board.svg")));
  assert.ok(existsSync(join(root, "mods/ranch-board/main.js")));
  const keys = JSON.parse(readFileSync(join(root, "keys.json"), "utf8"));
  assert.equal(keys["layout:ranch"]["ctrl-alt-b"].args.name, "ranch-board");
  assert.equal(keys["layout:ranch-board"]["ctrl-alt-b"].args.name, "ranch");
});
