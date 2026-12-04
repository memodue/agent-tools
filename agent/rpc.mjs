import { redactNoteSecrets } from "./result-json.mjs";
import * as web3Default from "@solana/web3.js";
import { assertDevnetGenesis, DEVNET_GENESIS, DEVNET_RPC, markGenesisVerified } from "../web/cluster.js";
import { DEFAULT_GATE_NETWORK, GATE_FORCE_DOWN_ENV, GATE_STATUS_OVERRIDE_ENV, resolveGateControl } from "../web/gate-status.js";
import { devnetFetch } from "../web/rpc-failover.js";
const LOOPBACK = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
export function redactRpcUrl(rpcUrl) {
  let url;
  try {
    url = new URL(String(rpcUrl ?? "").trim());
  } catch {
    return "<invalid RPC URL>";
  }
  const hidden = url.pathname && url.pathname !== "/" || url.search || url.hash || url.username || url.password;
  return `${url.protocol}//${url.host}${hidden ? "/…" : ""}`;
}
export function redactText(text, rpcUrl) {
  let out = redactNoteSecrets(text);
  const raw = String(rpcUrl ?? "");
  if (!raw) return out;
  const safe = redactRpcUrl(raw);
  out = out.split(raw).join(safe);
  try {
    const u = new URL(raw);
    for (const part of [u.search, u.pathname.length > 1 ? u.pathname : "", u.username, u.password]) if (part && part.length > 3) out = out.split(part).join("…");
  } catch {
  }
  return out;
}
export function assertAgentRpcUrl(rpcUrl) {
  if (typeof rpcUrl !== "string" || rpcUrl.trim() === "") throw new Error("refusing empty RPC URL");
  let url;
  try {
    url = new URL(rpcUrl.trim());
  } catch {
    throw new Error("invalid RPC URL");
  }
  const safe = redactRpcUrl(rpcUrl);
  if (url.username || url.password) throw new Error(`refusing RPC URL with credentials (${safe}); put a provider key in the query or path instead`);
  if (url.protocol === "http:") {
    if (!LOOPBACK.has(url.hostname.toLowerCase())) throw new Error(`refusing non-https RPC ${safe} (http is allowed only for localhost)`);
  } else if (url.protocol !== "https:") {
    throw new Error(`refusing RPC ${safe}: https only`);
  }
  if (url.hostname.toLowerCase().includes("mainnet")) throw new Error(`refusing mainnet RPC ${safe}`);
  return url;
}
const cache = /* @__PURE__ */ new Map();
export function clearAgentRpcCache() {
  cache.clear();
}
export async function closeAgentRpc() {
  const all = [...cache.values()];
  cache.clear();
  for (const p of all) {
    try {
      closeConnection((await p).connection);
    } catch {
    }
  }
}
export function closeConnection(connection) {
  const ws = connection?._rpcWebSocket;
  if (!ws) return;
  try {
    clearTimeout(connection._rpcWebSocketIdleTimeout);
  } catch {
  }
  try {
    clearInterval(connection._rpcWebSocketHeartbeat);
  } catch {
  }
  try {
    ws.reconnect = false;
  } catch {
  }
  try {
    ws.close(1e3, "memodue agent done");
  } catch {
  }
}
export function agentGateControl(env = process.env, extra = {}) {
  const source = env ?? {};
  return resolveGateControl({ ignore: extra.ignore, override: extra.override !== void 0 ? extra.override : source[GATE_STATUS_OVERRIDE_ENV], forceDown: extra.forceDown !== void 0 ? extra.forceDown : source[GATE_FORCE_DOWN_ENV], network: extra.network ?? DEFAULT_GATE_NETWORK });
}
export function agentRpcUrl(rpcUrl = null, env = process.env) {
  return rpcUrl || env.MEMODUE_RPC_URL || DEVNET_RPC;
}
export function connectAgentRpc({ rpcUrl = null, web3 = web3Default, env = process.env, makeConnection = null } = {}) {
  const url = agentRpcUrl(rpcUrl, env).trim();
  assertAgentRpcUrl(url);
  if (cache.has(url)) return cache.get(url);
  const p = (async () => {
    const config = url === DEVNET_RPC ? { commitment: "confirmed", fetch: devnetFetch } : "confirmed";
    const connection = makeConnection ? makeConnection(url, config) : new web3.Connection(url, config);
    let genesis;
    try {
      genesis = await connection.getGenesisHash();
    } catch (error) {
      const answered = config.fetch?.lastUrl?.() ?? url;
      throw new Error(`RPC ${redactRpcUrl(answered)} did not answer getGenesisHash: ${redactText(error?.message ?? error, answered)}`);
    }
    try {
      assertDevnetGenesis(genesis);
    } catch (error) {
      throw new Error(`${error.message}: RPC ${redactRpcUrl(url)} reports genesis ${String(genesis).slice(0, 64)}, expected devnet ${DEVNET_GENESIS}`);
    }
    markGenesisVerified(connection, genesis);
    return { connection, genesis, rpcUrl: redactRpcUrl(url) };
  })();
  cache.set(url, p);
  p.catch(() => {
    if (cache.get(url) === p) cache.delete(url);
  });
  return p;
}
