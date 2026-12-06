import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import web3 from "@solana/web3.js";
import { toolCall } from "../agent/cli.mjs";
import { callTool, TOOLS } from "../agent/mcp.mjs";
import { closeNote, DEFAULT_PAGE, PUBLIC_DEVNET_PAGE, TOMBSTONE_COST_LAMPORTS_AT_WRITING } from "../agent/sdk.mjs";
import { tombstoneAddress } from "../web/codec.js";
import { PROGRAM_ID } from "../web/program-id.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("default link host is the agent devnet site; a foreign MEMODUE_PAGE is refused", () => {
  assert.equal(PUBLIC_DEVNET_PAGE, "https://devnet.memodue.com/index.html");
  if (!process.env.MEMODUE_PAGE) assert.equal(DEFAULT_PAGE, PUBLIC_DEVNET_PAGE);
  const r = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", 'const m = await import("./agent/sdk.mjs"); console.log(m.DEFAULT_PAGE)'],
    { cwd: root, env: { ...process.env, MEMODUE_PAGE: "https://x.example/index.html" }, encoding: "utf8" },
  );
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /refusing MEMODUE_PAGE/);
});

function fakeChain(balances) {
  const seq = [...balances];
  return { getBalance: async (key) => (key.toBase58() === fakeChain.tomb ? 329_600 : seq.shift()) };
}

test("closeNote calls the creator close and reports refund + permanent tombstone", async () => {
  const payer = web3.Keypair.generate();
  const account = web3.Keypair.generate().publicKey.toBase58();
  fakeChain.tomb = tombstoneAddress(web3, new web3.PublicKey(account), new web3.PublicKey(PROGRAM_ID)).toBase58();
  let called = null;
  const r = await closeNote({
    account,
    payer,
    connection: fakeChain([1_000_000, 3_667_080]),
    deps: {
      creatorCloseSealedAccount: async (a) => {
        called = a;
        return { signature: "sig", mode: "close" };
      },
    },
  });
  assert.equal(called.creator, payer);
  assert.equal(called.account, account);
  assert.equal(r.refundedLamports, 2_667_080);
  assert.equal(r.tombstone.address, fakeChain.tomb);
  assert.equal(r.tombstone.lamports, 329_600);
  assert.equal(r.tombstone.refundable, false);
  assert.equal(TOMBSTONE_COST_LAMPORTS_AT_WRITING, 329_600);
  await assert.rejects(closeNote({ account, payer: null, connection: fakeChain([]) }), /creator keypair/);
});

test("CLI close maps to memodue_close; MCP tool needs a payer and validates account", async () => {
  const acc = web3.Keypair.generate().publicKey.toBase58();
  assert.deepEqual(toolCall({ command: "close", opts: { _: [acc] } }), ["memodue_close", { account: acc }]);
  assert.ok(TOOLS.find((t) => t.name === "memodue_close").description.includes("memodue_quote returns tombstoneLamports"));
  const noPayer = await callTool("memodue_close", { account: acc }, {});
  assert.equal(noPayer.isError, true);
  assert.match(noPayer.content[0].text, /MEMODUE_KEYPAIR/);
  assert.equal((await callTool("memodue_close", { account: "bad" }, {})).isError, true);
});
