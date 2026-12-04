import { NETWORKS } from "./network-config.js";
export const DEVNET_RPC = NETWORKS.devnet.rpcUrl;
export const DEVNET_RPC_FALLBACKS = Object.freeze([...NETWORKS.devnet.fallbackRpcUrls ?? []]);
export const DEVNET_RPCS = Object.freeze([DEVNET_RPC, ...DEVNET_RPC_FALLBACKS]);
export const DEVNET_GENESIS = NETWORKS.devnet.genesisHash;
export const MAINNET_GENESIS = NETWORKS.mainnet.genesisHash;
const ALLOWED = new Set(DEVNET_RPCS);
const GENESIS_VERIFIED = /* @__PURE__ */ new WeakSet();
export function markGenesisVerified(connection, genesisHash) {
  assertDevnetGenesis(genesisHash);
  GENESIS_VERIFIED.add(connection);
  return connection;
}
export function assertDevnetConnection(connection) {
  if (connection && typeof connection === "object" && GENESIS_VERIFIED.has(connection)) return;
  assertDevnetRpcUrl(connection?.rpcEndpoint);
}
export function assertDevnetRpcUrl(rpcUrl) {
  if (typeof rpcUrl !== "string" || rpcUrl.trim() === "") {
    throw new Error("refusing empty RPC URL");
  }
  const lower = rpcUrl.toLowerCase();
  if (lower.includes("mainnet")) {
    throw new Error("refusing mainnet RPC");
  }
  let url;
  try {
    url = new URL(rpcUrl.trim());
  } catch {
    throw new Error("invalid RPC URL");
  }
  if (url.protocol !== "https:") {
    throw new Error("refusing non-https RPC");
  }
  if (url.username || url.password) {
    throw new Error("refusing RPC URL with credentials");
  }
  if (url.hostname.toLowerCase().includes("mainnet")) {
    throw new Error("refusing mainnet RPC");
  }
  const normalized = `${url.origin}${url.pathname}`.replace(/\/$/, "");
  if (url.search || url.hash || !ALLOWED.has(normalized)) {
    throw new Error("refusing RPC: it could not be verified as devnet (not a known devnet RPC URL, and its genesis hash was not checked)");
  }
}
export function assertDevnetGenesis(genesisHash) {
  if (genesisHash === MAINNET_GENESIS) {
    throw new Error("refusing mainnet-beta cluster");
  }
  if (genesisHash !== DEVNET_GENESIS) {
    throw new Error("refusing non-devnet cluster");
  }
}
export function assertDevnetCluster(rpcUrl, genesisHash) {
  assertDevnetRpcUrl(rpcUrl);
  assertDevnetGenesis(genesisHash);
}
