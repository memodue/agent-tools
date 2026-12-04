import { NETWORKS } from "./network-config.js";
export const GATE_FLAGS = Object.freeze({ tierChoice: true, tier1: true });
export const DEVNET_TIER1_GATE = NETWORKS.devnet.gates.tier1;
export const SITE_GATES = Object.freeze({ tier1: DEVNET_TIER1_GATE });
export const PRODUCTION_GATES = Object.freeze({ tier1: DEVNET_TIER1_GATE });
const LOCAL_HOSTS = /* @__PURE__ */ new Set(["127.0.0.1", "localhost", "[::1]"]);
export const DEMO_CONFIG_PATH = "/gate-demo/config.json";
let cached = null;
export async function loadGateConfig(loc = globalThis.location, fetchImpl = globalThis.fetch) {
  if (cached) return cached;
  const production = { flags: { ...GATE_FLAGS }, tier1: SITE_GATES.tier1, demo: false, testGate: null };
  cached = production;
  if (!loc || !LOCAL_HOSTS.has(loc.hostname) || typeof fetchImpl !== "function") return cached;
  try {
    const response = await fetchImpl(new URL(DEMO_CONFIG_PATH, loc.href).href, { cache: "no-store" });
    if (!response.ok) return cached;
    const demo = await response.json();
    if (!demo || demo.kind !== "memodue-gate-demo") return cached;
    cached = { flags: { tierChoice: true, tier1: Boolean(demo.tier1) }, tier1: demo.tier1 ?? null, demo: true, testGate: demo.testGate ?? null };
  } catch {
  }
  return cached;
}
export function resetGateConfigForTests() {
  cached = null;
}
export function gateConfigured(gate) {
  return Boolean(gate && gate.programId && /^[0-9a-f]{64}$/i.test(String(gate.gatePublicKeyHex ?? "")));
}
export function gateEnabled(config) {
  return Boolean(config.flags.tier1 && gateConfigured(config.tier1));
}
export function gateUnavailableReason(config) {
  if (!gateConfigured(config.tier1)) return "Not available yet: the Tier 1 gate is not configured.";
  if (!config.flags.tier1) return "Switched off on this site for now.";
  return null;
}
