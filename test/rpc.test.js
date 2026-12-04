import test from "node:test";
import assert from "node:assert/strict";
import * as web3 from "@solana/web3.js";
import { assertAgentRpcUrl, clearAgentRpcCache, connectAgentRpc, redactRpcUrl, redactText } from "../agent/rpc.mjs";
import { assertDevnetConnection, assertDevnetGenesis, DEVNET_GENESIS, MAINNET_GENESIS } from "../web/cluster.js";
import { writeGatedAccount } from "../web/chain.js";
import { MAINNET_ENABLED, resolveNetwork } from "../web/network-config.js";

const KEYED = "https://devnet.example.com/?api-key=SECRET-KEY-123";
const fake = (genesis, calls = []) => (url) => ({
  rpcEndpoint: url,
  getGenesisHash: async () => {
    calls.push("genesis");
    return genesis;
  },
  sendRawTransaction: async () => {
    calls.push("send");
  },
});

test("genesis match accepted and cached per URL", async () => {
  clearAgentRpcCache();
  const calls = [];
  const a = await connectAgentRpc({ rpcUrl: KEYED, makeConnection: fake(DEVNET_GENESIS, calls) });
  const b = await connectAgentRpc({ rpcUrl: KEYED, makeConnection: fake(DEVNET_GENESIS, calls) });
  assert.equal(a.connection, b.connection);
  assert.deepEqual(calls, ["genesis"]);
  assert.equal(a.rpcUrl, "https://devnet.example.com/…");
  assert.doesNotThrow(() => assertDevnetConnection(a.connection));
  clearAgentRpcCache();
});

test("mainnet genesis refused before any signing or sending, key never in the error", async () => {
  clearAgentRpcCache();
  const calls = [];
  await assert.rejects(connectAgentRpc({ rpcUrl: KEYED, makeConnection: fake(MAINNET_GENESIS, calls) }), (e) => {
    assert.match(e.message, /mainnet-beta/);
    assert.doesNotMatch(e.message, /SECRET-KEY/);
    return true;
  });
  assert.deepEqual(calls, ["genesis"]);
  await connectAgentRpc({ rpcUrl: KEYED, makeConnection: fake(DEVNET_GENESIS) });
  clearAgentRpcCache();
});

test("non-devnet genesis is refused", async () => {
  clearAgentRpcCache();
  await assert.rejects(
    connectAgentRpc({ rpcUrl: KEYED, makeConnection: fake("11111111111111111111111111111111111111111111") }),
    /non-devnet cluster/,
  );
  clearAgentRpcCache();
});

test("an unverified custom-host connection is refused by the write path before signing", async () => {
  const signer = web3.Keypair.generate();
  const conn = {
    rpcEndpoint: "https://devnet.example.com/?api-key=x",
    getLatestBlockhash: async () => {
      throw new Error("should not reach RPC");
    },
  };
  assert.throws(() => assertDevnetConnection(conn), /could not be verified as devnet/);
  await assert.rejects(writeGatedAccount({ web3, connection: conn, payer: signer }), /could not be verified as devnet/);
});

test("URL rules: https, loopback http, no credentials, no mainnet host", () => {
  assert.doesNotThrow(() => assertAgentRpcUrl("http://127.0.0.1:8899"));
  assert.doesNotThrow(() => assertAgentRpcUrl("http://localhost:8899"));
  assert.throws(() => assertAgentRpcUrl("http://devnet.example.com"), /non-https/);
  assert.throws(() => assertAgentRpcUrl("ws://localhost:8900"), /https only/);
  assert.throws(() => assertAgentRpcUrl("https://u:p@devnet.example.com"), /credentials/);
  assert.throws(() => assertAgentRpcUrl("https://mainnet.example.com/?api-key=k"), /mainnet/);
  assert.throws(() => assertAgentRpcUrl("https://api.mainnet-beta.solana.com"), /mainnet/);
});

test("URL redaction", () => {
  assert.equal(redactRpcUrl(KEYED), "https://devnet.example.com/…");
  assert.equal(redactRpcUrl("https://rpc.example.com/abcdef123456/"), "https://rpc.example.com/…");
  assert.equal(redactRpcUrl("https://api.devnet.solana.com"), "https://api.devnet.solana.com");
  assert.equal(redactRpcUrl("not a url"), "<invalid RPC URL>");
  const msg = redactText(`fetch failed for ${KEYED} (?api-key=SECRET-KEY-123)`, KEYED);
  assert.doesNotMatch(msg, /SECRET-KEY/);
});

test("the default agent RPC fails over like the website; an own MEMODUE_RPC_URL is used alone", async () => {
  const { DEVNET_RPC } = await import("../web/cluster.js");
  const { devnetFetch } = await import("../web/rpc-failover.js");
  const seen = [];
  const make = (url, config) => {
    seen.push([url, config]);
    return { rpcEndpoint: url, getGenesisHash: async () => DEVNET_GENESIS };
  };
  clearAgentRpcCache();
  await connectAgentRpc({ env: {}, makeConnection: make });
  assert.equal(seen[0][0], DEVNET_RPC);
  assert.equal(seen[0][1].fetch, devnetFetch);
  clearAgentRpcCache();
  await connectAgentRpc({ env: { MEMODUE_RPC_URL: KEYED }, makeConnection: make });
  assert.deepEqual(seen[1], [KEYED, "confirmed"]);
  clearAgentRpcCache();
});

test("a failed genesis check names the RPC that answered, not the first one", async () => {
  const { DEVNET_RPC_FALLBACKS } = await import("../web/cluster.js");
  const backup = DEVNET_RPC_FALLBACKS[0];
  const make = (url, config) => {
    config.fetch = Object.assign(async () => {}, { lastUrl: () => backup });
    return {
      rpcEndpoint: url,
      getGenesisHash: async () => {
        throw new Error("429 Too Many Requests");
      },
    };
  };
  clearAgentRpcCache();
  await assert.rejects(
    connectAgentRpc({ env: {}, makeConnection: make }),
    (e) => e.message.startsWith(`RPC ${redactRpcUrl(backup)} did not answer`) && /429/.test(e.message),
  );
  clearAgentRpcCache();
});

test("mainnet cluster config stays disabled and genesis helpers refuse mainnet", () => {
  assert.equal(MAINNET_ENABLED, false);
  assert.throws(() => resolveNetwork("mainnet"), /mainnet is disabled/);
  assert.throws(() => assertDevnetGenesis(MAINNET_GENESIS), /mainnet-beta/);
});
