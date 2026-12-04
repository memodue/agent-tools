// The secret note link (it holds a key part) never reaches stdout, stderr, logs, error text or an MCP tool
// result, on any create path. It goes to the link_out / --link-out file (mode 0600), written when the create
// transaction is sent. Paths covered: confirmed, sent but not confirmed, link only on the error, a failure
// message that contains the link, refused before sending (no file), failed on chain with no note, a link file
// that cannot be written, a missing or bad path, an existing file, and the CLI.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import web3 from "@solana/web3.js";
import { writeLinkFile as cliWriteLinkFile } from "../agent/cli.mjs";
import { checkLinkOutPath, createLinkSink, redactLinkSecrets, writeLinkFile } from "../agent/link-file.mjs";
import { callTool, TOOLS } from "../agent/mcp.mjs";
import { LANDED_CREATE_NOTE } from "../web/chain.js";
import { loadAgentGateConfig } from "../agent/sdk.mjs";

const TEST_GATE_PUBLIC_KEY_HEX = "00".repeat(32);
async function configuredAgentGateConfig() {
  const cfg = await loadAgentGateConfig({ configPath: undefined, demoUrl: undefined });
  return { ...cfg, tier1: { ...cfg.tier1, gatePublicKeyHex: TEST_GATE_PUBLIC_KEY_HEX } };
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const temp = () => mkdtempSync(join(tmpdir(), "link-never-"));
const feeTable = { createFeeLamports: 10_000_000, maxUnlockSecs: 604_800, maxGraceSecs: 604_800, readFee: 0 };

function makeDeps(write) {
  return {
    feeTable,
    gateStatus: { state: "OK" },
    sealNote: async (text, key, requested) => ({ iv: new Uint8Array(12), ciphertext: new Uint8Array(64), unlockUnix: requested, round: 7 }),
    wrapK2: async () => new Uint8Array(128).fill(3),
    writeGatedAccount: write,
  };
}
const ok = async ({ note, onSent }) => {
  onSent?.({ account: note.publicKey.toBase58(), signature: "sigOK" });
  return { account: note.publicKey.toBase58(), signature: "sigOK", signatures: ["sigOK"] };
};
async function create(link_out, write, extraCtx = {}, args = {}) {
  const gateConfig = await configuredAgentGateConfig();
  const events = [];
  const deps = { ...makeDeps(write), onSent: (e) => events.push(e), ...(extraCtx.deps ?? {}) };
  const r = await callTool("memodue_create_gated_note", { text: "x", unlock_in: "90s", ...(link_out ? { link_out } : {}), ...args }, { gateConfig, payer: web3.Keypair.generate(), connection: {}, ...extraCtx, deps });
  return { r, body: JSON.parse(r.content[0].text), text: r.content[0].text, events };
}
// The key part of a link: nothing that leaves the process may contain it.
const keyOf = (link) => new URL(link).hash.slice(1);

test("the create tool requires link_out, and lists it in its schema", async () => {
  const tool = TOOLS.find((t) => t.name === "memodue_create_gated_note");
  assert.deepEqual(tool.inputSchema.required, ["text", "link_out"]);
  assert.match(tool.inputSchema.properties.link_out.description, /never returned/);
  let wrote = false;
  const { r, body } = await create(undefined, async () => { wrote = true; });
  assert.equal(r.isError, true);
  assert.match(body.message, /missing argument: link_out/);
  assert.equal(wrote, false, "nothing is sent without a link_out");
});

test("confirmed create: the link is in the 0600 file only; the result names the file and has no link or key", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  const { r, body, text, events } = await create(path, ok);
  assert.equal(r.isError, false);
  assert.equal(body.linkFile, path);
  assert.equal("link" in body, false);
  const link = readFileSync(path, "utf8").trim();
  assert.match(link, /#k=[A-Za-z0-9_-]+&g=/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(text.includes(keyOf(link)), false, "no key in the tool result");
  assert.ok(!text.includes("#k="));
  assert.equal(body.statusUrl, `${link.split("#")[0]}`);
  assert.deepEqual(events, [{ account: body.account, signature: "sigOK" }], "the progress hook gets no link");
  assert.deepEqual(readdirSync(dir), ["link.txt"], "no temp file left behind");
});

test("sent but not confirmed: link in the file, error has account and signature, no link and no key", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  const { r, body, text } = await create(path, async ({ note, onSent }) => {
    onSent({ account: note.publicKey.toBase58(), signature: "sigX" });
    throw Object.assign(new Error("Signature sigX has expired"), { name: "TransactionExpiredBlockheightExceededError", signature: "sigX", account: note.publicKey.toBase58() });
  });
  assert.equal(r.isError, true);
  assert.deepEqual([body.sent, body.confirmed, body.signature, body.linkFile], [true, false, "sigX", path]);
  assert.equal("link" in body, false);
  const link = readFileSync(path, "utf8").trim();
  assert.match(link, new RegExp(`${body.account}.*#k=`));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(text.includes(keyOf(link)), false);
});

test("link only on the error (onSent never ran): the error's link is written to the file, not returned", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  const { body, text } = await create(path, async ({ note }) => {
    throw Object.assign(new Error("confirmation lost"), { signature: "sigY", account: note.publicKey.toBase58() });
  });
  assert.equal(body.sent, true);
  assert.equal(body.linkFile, path);
  const link = readFileSync(path, "utf8").trim();
  assert.match(link, /#k=/);
  assert.equal(text.includes(keyOf(link)), false);
});

test("an error message that contains the link is redacted, whole link and fragment", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  const { body, text } = await create(path, async ({ note, onSent }) => {
    onSent({ account: note.publicKey.toBase58(), signature: "sigM" });
    const link = readFileSync(path, "utf8").trim();
    throw Object.assign(new Error(`RPC said no for ${link} (fragment ${link.slice(link.indexOf("#"))})`), { signature: "sigM", account: note.publicKey.toBase58() });
  });
  const link = readFileSync(path, "utf8").trim();
  assert.equal(body.sent, true);
  assert.match(body.message, /<redacted link>/);
  assert.equal(text.includes(keyOf(link)), false);
  assert.ok(!text.includes("#k="));
});

test("redactLinkSecrets: whole link, fragment, URL fragment, k= parameter; plain # in prose is kept", () => {
  const link = "https://devnet.memodue.com/open.html?account=Acct1111#k=AAAAAAAAAAAAAAAAAAAAAA&g=BBBBBBBBBBBBBBBB";
  for (const msg of [`bad ${link} here`, `fragment ${link.slice(link.indexOf("#"))}`, "url x?k=SECRET&y=1", "https://h/p#k=SECRET"]) {
    const out = redactLinkSecrets(msg, [link]);
    assert.ok(!/AAAAAAAA|BBBBBBBB|SECRET/.test(out), out);
  }
  assert.equal(redactLinkSecrets("error #33 in prose", []), "error #33 in prose");
});

test("refused before sending (too far): no file, no link in the error", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  let wrote = false;
  const { r, body } = await create(path, async () => { wrote = true; }, {}, { unlock_in: "8d" });
  assert.equal(r.isError, true);
  assert.equal(body.error, "UNLOCK_TOO_FAR");
  assert.equal(wrote, false);
  assert.equal(existsSync(path), false);
  assert.equal("link" in body, false);
});

test("failed on chain with no note created: the file is removed, no link anywhere", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  const { body, text } = await create(path, async ({ note, onSent }) => {
    onSent({ account: note.publicKey.toBase58(), signature: "sigF" });
    throw new Error(`The create failed. ${LANDED_CREATE_NOTE}`);
  });
  assert.equal(body.sent, undefined);
  assert.equal(existsSync(path), false, "a ghost link file is removed");
  assert.equal("linkFile" in body, false);
  assert.ok(!text.includes("#k="));
});

test("a link file that cannot be written after the send: the link is not shown, the note is named", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  const { r, body, text } = await create(path, async ({ note, onSent }) => {
    writeFileSync(path, "someone else's file"); // appears after the preflight
    onSent({ account: note.publicKey.toBase58(), signature: "sigW" });
    return { account: note.publicKey.toBase58(), signature: "sigW", signatures: ["sigW"] };
  });
  assert.equal(r.isError, true);
  assert.equal(body.error, "LINK_FILE_WRITE_FAILED");
  assert.equal(body.sent, true);
  assert.match(body.message, /link was not shown/);
  assert.ok(!text.includes("#k=") && !("link" in body));
  assert.equal(readFileSync(path, "utf8"), "someone else's file", "the existing file is untouched");
});

test("a bad link_out is refused before anything is sent: missing folder, symlink, existing file, hard link", async () => {
  const dir = temp();
  let wrote = 0;
  const write = async (a) => { wrote += 1; return ok(a); };
  const missing = await create(join(dir, "nope", "x.txt"), write);
  assert.match(missing.body.message, /does not exist\. Nothing was signed or paid/);
  const target = join(dir, "target.txt");
  writeFileSync(target, "keep");
  symlinkSync(target, join(dir, "sym.txt"));
  const sym = await create(join(dir, "sym.txt"), write);
  assert.match(sym.body.message, /symlink/);
  const existing = await create(target, write);
  assert.match(existing.body.message, /already exists/);
  assert.equal(readFileSync(target, "utf8"), "keep");
  assert.equal(wrote, 0, "nothing was sent for any bad path");
  assert.throws(() => checkLinkOutPath(""), /link_out is required/);
  assert.throws(() => checkLinkOutPath(dir + "/a\0b"), /not a valid path/);
  assert.throws(() => checkLinkOutPath(dir, {}), /regular file/);
});

test("MCP and CLI create both refuse an existing link-out file before anything is signed", async () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  writeFileSync(path, "old", { mode: 0o644 });
  const refused = await create(path, ok);
  assert.equal(refused.r.isError, true);
  assert.match(refused.body.message, /already exists/);
  assert.equal(readFileSync(path, "utf8"), "old");
  // An explicit overwrite flag still works for tests that need to replace a file, but
  // neither the MCP tool nor the CLI sets it.
  const replaced = await create(path, ok, { linkOverwrite: true });
  assert.equal(replaced.r.isError, false);
  assert.match(readFileSync(path, "utf8"), /#k=/);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("CLI: create with an existing --link-out file refuses before the network; the file is untouched", () => {
  const dir = temp();
  const path = join(dir, "link.txt");
  writeFileSync(path, "keep");
  const r = spawnSync(process.execPath, [join(root, "agent/cli.mjs"), "create", "--in", "2m", "--text", "x", "--link-out", path], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir } });
  assert.notEqual(r.status, 0);
  const out = `${r.stdout}\n${r.stderr}`;
  assert.match(out, /already exists/);
  assert.match(out, /Nothing was signed or paid/);
  assert.doesNotMatch(out, /#k=/);
  assert.equal(readFileSync(path, "utf8"), "keep");
});

test("writeLinkFile: no-overwrite never clobbers, leaves no temp, and the cli re-export is the same function", () => {
  const dir = temp();
  const path = join(dir, "a.txt");
  writeLinkFile(path, "one", { overwrite: false });
  assert.throws(() => writeLinkFile(path, "two", { overwrite: false }), /already exists/);
  assert.equal(readFileSync(path, "utf8"), "one\n");
  assert.deepEqual(readdirSync(dir), ["a.txt"]);
  assert.equal(cliWriteLinkFile, writeLinkFile);
  const sink = createLinkSink(join(dir, "b.txt"), { overwrite: false });
  sink.onSent({ link: "https://x/#k=1" });
  assert.equal(sink.finish("https://x/#k=1"), true, "a second write is not attempted");
  sink.discard();
  assert.equal(existsSync(join(dir, "b.txt")), false);
});

test("CLI: create without --link-out stops before the network: nothing signed, nothing on stdout", () => {
  const r = spawnSync(process.execPath, [join(root, "agent/cli.mjs"), "create", "--in", "2m", "--text", "x"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: temp() } });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /create needs --link-out/);
  assert.match(r.stderr, /Nothing was signed or paid/);
});

test("CLI source: no path prints the link; an existing --link-out is not overwritten", () => {
  const cli = readFileSync(join(root, "agent/cli.mjs"), "utf8");
  assert.doesNotMatch(cli, /applyLinkOut/);
  assert.doesNotMatch(cli, /body\.link|result\.link/);
  assert.doesNotMatch(cli, /linkOverwrite/);
  assert.match(cli, /must not already exist/);
});
