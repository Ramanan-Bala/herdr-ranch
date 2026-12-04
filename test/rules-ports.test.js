import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleFiles, splitRanchBlock, joinRanchBlock, BEGIN, END } from "../lib/rules.js";
import { BEGIN as INSTALL_BEGIN, END as INSTALL_END } from "../adapters/instructions.js";

test("rules: the markers match what ranch-tasks install writes", () => {
  assert.equal(BEGIN, INSTALL_BEGIN);
  assert.equal(END, INSTALL_END);
});

test("rules: files per scope; RANCH.md read-only", () => {
  const files = ruleFiles("/r", "/h");
  assert.deepEqual(files.filter((f) => f.scope === "repo").map((f) => f.path), ["/r/AGENTS.md", "/r/CLAUDE.md"]);
  assert.ok(files.find((f) => f.id === "ranch").readonly);
  assert.equal(ruleFiles(null, "/h").some((f) => f.scope === "repo"), false);
});

test("rules: the Ranch block is kept out of the editor and put back at the end", () => {
  const block = `${BEGIN}\n@RANCH.md\n${END}`;
  const text = `# Mine\n\nBe brief.\n\n${block}\n`;
  const { own, block: b } = splitRanchBlock(text);
  assert.equal(own, "# Mine\n\nBe brief.\n");
  assert.equal(b, block);
  assert.equal(joinRanchBlock(own, b), text);
  assert.equal(joinRanchBlock("# New\n", b), `# New\n\n${block}\n`);
  assert.deepEqual(splitRanchBlock("plain"), { own: "plain", block: null });
  assert.equal(joinRanchBlock("", null), "");
  assert.equal(joinRanchBlock("", b), `${block}\n`);
});
