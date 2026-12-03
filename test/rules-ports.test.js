import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleFiles, splitRanchBlock, joinRanchBlock, BEGIN, END } from "../lib/rules.js";
import { BEGIN as INSTALL_BEGIN, END as INSTALL_END } from "../adapters/instructions.js";
import { openerCommand, previewUrl, portNumber, parseSsListen, distinctPorts, tunnelArgs } from "../lib/ports.js";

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

test("ports: opener, url, number, ss parsing, tunnel", () => {
  assert.deepEqual(openerCommand("linux", "u"), ["xdg-open", ["u"]]);
  assert.deepEqual(openerCommand("macos", "u"), ["open", ["u"]]);
  assert.equal(openerCommand("windows", "u")[0], "cmd");
  assert.equal(previewUrl(3000), "http://localhost:3000");
  assert.equal(portNumber(":8080"), 8080);
  assert.equal(portNumber("70000"), null);
  const ss = parseSsListen('LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=42,fd=20))\nLISTEN 0 128 [::]:22 [::]:*\n');
  assert.deepEqual(ss, [{ pid: 42, command: "node", port: 5173 }, { pid: null, command: "", port: 22 }]);
  assert.deepEqual(distinctPorts([{ port: 9 }, { port: 3 }, { port: 9 }]).map((p) => p.port), [3, 9]);
  const args = tunnelArgs("devbox", 5173);
  assert.deepEqual(args.slice(-3), ["-L", "5173:localhost:5173", "devbox"]);
  assert.ok(args.includes("--no-parent"));
  assert.equal(tunnelArgs("bad host; rm", 1), null);
});
