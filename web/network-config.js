export const NOT_SET = "NOT_SET";
export const FILL_AT_DEPLOY = "FILL_AT_DEPLOY";
export const MAINNET_ENABLED = false;
export const ACTIVE_CLUSTER = "devnet";
const DEVNET = Object.freeze({ name: "devnet", genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", rpcUrl: "https://api.devnet.solana.com", wsUrl: "wss://api.devnet.solana.com", fallbackRpcUrls: Object.freeze(["https://solana-devnet.api.onfinality.io/public"]), programId: "AQXQkQQ9ot5habVHuM9gtGnqL8kpud1ufavgwxZkDExE", explorerQuery: "?cluster=devnet", site: Object.freeze({ canonicalHost: "devnet.memodue.com", agentHost: "devnet.memodue.com", legacyHosts: Object.freeze(["devnet.memodue.si"]), fallbackHosts: Object.freeze([]) }), gates: Object.freeze({ tier1: Object.freeze({ programId: "32rEPLPveYfmSHfScQoeJYrgooqL2BQFmWAZ73zuygCo", clusterOffset: 456, gatePublicKeyHex: "188ae7c2bd6404122c05f5d667046f1ed556eebb94ba5c6a264208dd13ca7b3b" }) }), legacy: Object.freeze({ programIds: Object.freeze(["CSz13FT3ekeYvZWG5ThzQJMRQACZR8vjjhASbsrLcsXz", "GSmXLpt1f6EBMKTBtr3eVQy92FHARv4JKQfV1khUD16H"]), gate: Object.freeze({ programId: "5HEfLzYwRBi3jAQFnUeF8L6HvD1VaFDFDUpSEt3zMi6R", clusterOffset: 456, gatePublicKeyHex: "8c4b754af6b400a42bb487724f83f907f60e65337c9493d03efe3dc092a3890a" }) }) });
const MAINNET = Object.freeze({ name: "mainnet", genesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", rpcUrl: NOT_SET, wsUrl: NOT_SET, fallbackRpcUrls: Object.freeze([]), programId: NOT_SET, explorerQuery: "", site: Object.freeze({ canonicalHost: "memodue.com", agentHost: NOT_SET, legacyHosts: Object.freeze([]), fallbackHosts: Object.freeze([]) }), gates: Object.freeze({ tier1: Object.freeze({ programId: NOT_SET, clusterOffset: NOT_SET, gatePublicKeyHex: NOT_SET }) }) });
export const NETWORKS = Object.freeze({ devnet: DEVNET, mainnet: MAINNET });
export function assertBrowserSafeRpcUrl(rpcUrl, { protocols = ["https:", "wss:"] } = {}) {
  if (typeof rpcUrl !== "string" || rpcUrl.trim() === "") throw new Error("RPC URL is empty");
  let url;
  try {
    url = new URL(rpcUrl);
  } catch {
    throw new Error("RPC URL is invalid");
  }
  if (!protocols.includes(url.protocol)) throw new Error("RPC URL must be https or wss");
  if (url.username || url.password) throw new Error("RPC URL must not carry credentials");
  if (url.search || url.hash) throw new Error("RPC URL must not carry a query or fragment (keys go there)");
  const host = url.hostname.toLowerCase();
  if (/(^|\.)helius-rpc\.com$|(^|\.)quiknode\.pro$|(^|\.)rpcpool\.com$|(^|\.)alchemy\.com$/.test(host)) {
    throw new Error("keyed RPC provider host in browser config; use the proxy URL");
  }
  if (url.pathname.split("/").some((seg) => /^[A-Za-z0-9_-]{24,}$/.test(seg))) {
    throw new Error("RPC URL path looks like it carries a token");
  }
}
export function unsetValues(network, prefix = "", marker = NOT_SET) {
  const out = [];
  for (const [key, value] of Object.entries(network)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value === marker) out.push(path);
    else if (value && typeof value === "object" && !Array.isArray(value)) out.push(...unsetValues(value, path, marker));
  }
  return out;
}
export function pendingDeployValues(network = ACTIVE_NETWORK) {
  return unsetValues(network, "", FILL_AT_DEPLOY);
}
export function resolveNetwork(name, { mainnetEnabled = MAINNET_ENABLED } = {}) {
  const network = NETWORKS[name];
  if (!network) throw new Error(`unknown cluster: ${name}`);
  if (name === "mainnet" && !mainnetEnabled) throw new Error("mainnet is disabled (MAINNET_ENABLED is false)");
  const unset = unsetValues(network);
  if (unset.length) throw new Error(`${name} config has values that are not set yet: ${unset.join(", ")}`);
  assertBrowserSafeRpcUrl(network.rpcUrl, { protocols: ["https:"] });
  assertBrowserSafeRpcUrl(network.wsUrl, { protocols: ["wss:"] });
  for (const url of network.fallbackRpcUrls ?? []) assertBrowserSafeRpcUrl(url, { protocols: ["https:"] });
  return network;
}
export function explorerTxUrl(signature, network = ACTIVE_NETWORK) {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}${network.explorerQuery}`;
}
export function explorerAddressUrl(address, network = ACTIVE_NETWORK) {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}${network.explorerQuery}`;
}
export const ACTIVE_NETWORK = resolveNetwork(ACTIVE_CLUSTER);
