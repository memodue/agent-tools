import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { TOOLS, serve } from "../agent/mcp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("CLI --help prints usage and exits 0 without touching the network", () => {
  const r = spawnSync(process.execPath, ["agent/cli.mjs", "--help"], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /usage: node agent\/cli\.mjs/);
  assert.match(r.stdout, /quote/);
  assert.equal(r.stderr, "");
});

test("CLI quote --help and an unknown flag do not make a network call", () => {
  const help = spawnSync(process.execPath, ["agent/cli.mjs", "quote", "--help"], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /usage: node agent\/cli\.mjs quote/);

  const bad = spawnSync(process.execPath, ["agent/cli.mjs", "quote", "--not-a-flag"], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.notEqual(bad.status, 0);
  assert.match(`${bad.stdout}${bad.stderr}`, /valid flags|unknown/i);
});

test("SDK exports can be imported and default to the public devnet page", async () => {
  const sdk = await import("../agent/sdk.mjs");
  assert.equal(typeof sdk.quote, "function");
  assert.equal(typeof sdk.createAgentNote, "function");
  assert.equal(typeof sdk.noteStatus, "function");
  assert.equal(typeof sdk.readNote, "function");
  assert.equal(typeof sdk.closeNote, "function");
  assert.equal(sdk.PUBLIC_DEVNET_PAGE, "https://devnet.memodue.com/index.html");
  if (!process.env.MEMODUE_PAGE) assert.equal(sdk.DEFAULT_PAGE, sdk.PUBLIC_DEVNET_PAGE);
});

test("MCP server lists the MemoDue tools over stdio without a keypair or network", async () => {
  const names = TOOLS.map((t) => t.name);
  assert.deepEqual(names, [
    "memodue_quote",
    "memodue_create_gated_note",
    "memodue_note_status",
    "memodue_read_note",
    "memodue_close",
    "memodue_claim_rent",
  ]);

  const input = Readable.from([
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`,
    `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`,
  ]);
  let out = "";
  const output = new Writable({
    write(chunk, _enc, cb) {
      out += chunk;
      cb();
    },
  });
  await serve(input, output, Promise.resolve({}));
  const messages = out
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.equal(messages[0].id, 1);
  assert.equal(messages[0].result.serverInfo.name, "memodue-gated-notes");
  assert.equal(messages[1].id, 2);
  assert.deepEqual(messages[1].result.tools.map((t) => t.name), names);
});
