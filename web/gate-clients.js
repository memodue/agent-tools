import { confirmSignature } from "./chain.js";
import { devnetFeeFetch } from "./rpc-failover.js";
import { gateIdentity } from "./gate-core.js";
import { LEGACY_GATE } from "./legacy-notes.js";
import { assertReadFeeWithinCap, NETWORK_AND_GATE_FEE_UPPER_LAMPORTS, RENT_ESTIMATE_LAMPORTS, readRentFromChain, WALLET_RENT_EXEMPT_LAMPORTS } from "./read-rent.js";
export const DEFAULT_GATE_CALLBACK_TIMEOUT_MS = 18e4;
const MIN_GATE_CALLBACK_TIMEOUT_MS = 1e3;
const MAX_GATE_CALLBACK_TIMEOUT_MS = 10 * 60 * 1e3;
export function gateCallbackWaitMs(timeoutMs) {
  if (timeoutMs == null || timeoutMs === "") return DEFAULT_GATE_CALLBACK_TIMEOUT_MS;
  const ms = typeof timeoutMs === "number" ? timeoutMs : Number(timeoutMs);
  if (!Number.isSafeInteger(ms) || ms < MIN_GATE_CALLBACK_TIMEOUT_MS || ms > MAX_GATE_CALLBACK_TIMEOUT_MS) {
    throw new Error(`gate callback wait must be from ${MIN_GATE_CALLBACK_TIMEOUT_MS} to ${MAX_GATE_CALLBACK_TIMEOUT_MS} milliseconds`);
  }
  return ms;
}
let arcPromise = null;
export function loadTier1Lib(importer = (path) => import(path)) {
  arcPromise ??= importer("./vendor/gate-lib.js");
  return arcPromise;
}
const hexBytes = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
const arcOf = (L) => ({ GateCipher: L.GateCipher, x25519: L.x25519 });
const sha256Of = (L) => (b) => L.sha256(b);
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
async function tier1Wrap(cfg, { note, k2, reader = null }) {
  const L = await loadTier1Lib();
  return L.gate.wrapK2({ arc: arcOf(L), sha256: sha256Of(L), k2, note: gateIdentity(note), reader: reader ? gateIdentity(reader) : null, gatePublicKey: hexBytes(cfg.gatePublicKeyHex) });
}
export async function tier1Costs({ web3 = null, connection = null, cfg = {}, tries = 1, pauseMs = 1e3, fetchImpl = devnetFeeFetch } = {}) {
  const L = await loadTier1Lib();
  const base = { readLamports: NETWORK_AND_GATE_FEE_UPPER_LAMPORTS, frontLamports: null, minBalanceLamports: RENT_ESTIMATE_LAMPORTS + NETWORK_AND_GATE_FEE_UPPER_LAMPORTS + WALLET_RENT_EXEMPT_LAMPORTS };
  if (!web3 || !connection) return base;
  const feeConnection = connection instanceof web3.Connection ? new web3.Connection(connection.rpcEndpoint, { commitment: "confirmed", fetch: fetchImpl, disableRetryOnRateLimit: true }) : connection;
  let error = null;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, pauseMs * 2 ** (i - 1)));
    try {
      const fee = await L.gate.readFeeInfo({ web3, connection: feeConnection, ...feeAccounts(L, cfg) });
      if (fee?.readFeeLamports != null) {
        const rent = await readRentFromChain(feeConnection);
        const front = rent.source === "chain" ? rent.lamports : null;
        const funded = front ?? RENT_ESTIMATE_LAMPORTS;
        return { ...base, frontLamports: front, minBalanceLamports: funded + NETWORK_AND_GATE_FEE_UPPER_LAMPORTS + WALLET_RENT_EXEMPT_LAMPORTS, rentSource: rent.source, readFeeLamports: fee.readFeeLamports, readFeeError: null };
      }
      return { ...base, readFeeLamports: null, readFeeError: fee?.reason ?? "no read fee on chain" };
    } catch (e) {
      error = /\b429\b|Too Many Requests/i.test(String(e?.message || e)) ? "the devnet RPC is rate limiting this page" : String(e?.message || e);
    }
  }
  return { ...base, readFeeLamports: null, readFeeError: error };
}
function feeAccounts(L, cfg) {
  const p = L.gate.gateProfileFor(cfg.memodueProgramId ?? L.gate.MEMODUE_PROGRAM_ID) ?? L.gate.gateProfileFor(L.gate.MEMODUE_PROGRAM_ID);
  return { feeConfig: cfg.feeConfig ?? p.feeConfig, feeTable: cfg.feeTable ?? p.feeTable, owner: cfg.feeOwner ?? p.feeOwner, legacy: p.legacy, blockedOwner: p.legacy ? null : cfg.blockedOwner ?? p.blockedOwner };
}
function gateErrors(L, cfg) {
  return (L.gate.gateProfileFor(cfg.memodueProgramId ?? L.gate.MEMODUE_PROGRAM_ID) ?? {}).errors ?? L.gate.GATE_ERRORS;
}
const declined = (error) => Object.assign(new Error("signature declined"), { cancelled: true, cause: error });
const isDecline = (error) => error?.code === 4001 || /reject|declin|cancel|denied/i.test(String(error?.message || error));
export function walletSenders(wallet, connection) {
  if (!wallet) return null;
  if (typeof wallet.signAndSendTransaction === "function") {
    return { sendTx: async (tx) => {
      let r;
      try {
        r = await wallet.signAndSendTransaction(tx, { preflightCommitment: "confirmed" });
      } catch (error) {
        if (isDecline(error)) throw declined(error);
        throw error;
      }
      return r?.signature ?? r;
    } };
  }
  if (typeof wallet.signTransaction === "function") {
    return { sendTx: async (tx) => {
      let signed;
      try {
        signed = await wallet.signTransaction(tx);
      } catch (error) {
        throw declined(error);
      }
      return connection.sendRawTransaction(signed.serialize(), { preflightCommitment: "confirmed" });
    } };
  }
  return null;
}
export function httpsConfirm(connection, { onWait } = {}) {
  return Object.create(connection, { confirmTransaction: { value: (strategy, commitment = "confirmed") => confirmSignature(connection, strategy, { commitment, onWait }) } });
}
function claimForResult(claim) {
  if (!claim) return null;
  const computation = typeof claim.computation === "string" ? claim.computation : claim.computation?.toBase58?.() ?? null;
  return { reader: claim.reader != null ? String(claim.reader) : null, computationOffset: claim.computationOffset != null ? String(claim.computationOffset) : null, computation, rentLamports: claim.rentLamports ?? null };
}
async function tier1Request(cfg, { note, wrapped, wallet, web3, connection, compliance = null, onStage = () => {
}, maxFee = null, timeoutMs = null }) {
  const waitMs = gateCallbackWaitMs(timeoutMs);
  const senders = walletSenders(wallet, connection);
  if (!senders || typeof wallet.connect !== "function") return { needsWallet: true };
  const L = await loadTier1Lib();
  let reader;
  try {
    const response = await wallet.connect();
    reader = (response?.publicKey ?? wallet.publicKey).toBase58();
  } catch {
    return { cancelled: true };
  }
  const fees = feeAccounts(L, cfg);
  const fee = await L.gate.readFeeInfo({ web3, connection, ...fees });
  if (fee.readFeeLamports == null) return { feeUnknown: fee.reason ?? "no read fee on chain" };
  const readFeeLamports = fee.readFeeLamports;
  const rent = await readRentFromChain(connection);
  const rentLamports = rent.lamports ?? RENT_ESTIMATE_LAMPORTS;
  const rentDisplay = rent.source === "chain" ? rent.lamports : null;
  try {
    assertReadFeeWithinCap(readFeeLamports, rentLamports, maxFee);
  } catch (error) {
    if (error?.code === "FEE_ABOVE_MAX") return { feeAboveMax: true, reason: error.message, readFeeLamports, rentLamports };
    throw error;
  }
  const keepLamports = await Promise.resolve(connection.getMinimumBalanceForRentExemption?.(0)).catch(() => null) ?? WALLET_RENT_EXEMPT_LAMPORTS;
  const needed = readFeeLamports + rentLamports + NETWORK_AND_GATE_FEE_UPPER_LAMPORTS + keepLamports;
  const before = await connection.getBalance(new web3.PublicKey(reader), "confirmed");
  const noFunds = { noFunds: { balance: before, needed, reader, readFeeLamports, keepLamports, rentLamports: rentDisplay } };
  if (before < needed) return noFunds;
  try {
    const r = await L.gate.readK2({ web3, arc: arcOf(L), sha256: sha256Of(L), rand, connection: httpsConfirm(connection), programId: cfg.programId, clusterOffset: cfg.clusterOffset, gatePublicKey: hexBytes(cfg.gatePublicKeyHex), reader, note, compliance: compliance ?? cfg.compliance, wrapped, sendTx: senders.sendTx, onStage, timeoutMs: waitMs, readFee: fee, feeConfig: fees.feeConfig, feeTable: fees.feeTable, feeOwner: fees.owner, legacyFee: fees.legacy, errors: gateErrors(L, cfg), blockedOwner: fees.blockedOwner });
    return { k2: r.k2, retired: false, reader, costLamports: await readCost(connection, reader, [r.queueSig]), timing: r.timing, signatures: { queue: r.queueSig, callback: r.callbackSig }, pendingClaim: r.pendingClaim, readFeeLamports: r.readFeeLamports ?? readFeeLamports };
  } catch (error) {
    if (error?.cancelled) return { cancelled: true };
    if (/InsufficientFunds/.test(String(error?.message ?? ""))) return noFunds;
    if (error?.gate) return { denied: error.gate.reason, gate: error.gate, ...error.pendingClaim ? { pendingClaim: error.pendingClaim } : {} };
    if (error?.code === "gate-timeout" || /no gate callback in time/.test(String(error?.message ?? ""))) {
      const computation = typeof error.computation === "string" ? error.computation : error.computation?.toBase58?.() ?? error.pendingClaim?.computation ?? null;
      const pendingClaim = claimForResult(error.pendingClaim ?? (computation ? { reader, computation, rentLamports: null } : null));
      return { pendingClaim, gateTimeout: { computation, computationOffset: error.computationOffset != null ? String(error.computationOffset) : pendingClaim?.computationOffset ?? null, queueSig: error.queueSig ?? null, readFeeLamports: error.readFeeLamports ?? readFeeLamports, pendingClaim } };
    }
    throw error;
  }
}
export async function tier1Reclaim(cfg, { wallet, web3, connection, reclaim, onSent = null, onWait = null }) {
  const senders = walletSenders(wallet, connection);
  if (!senders) return { error: "no wallet" };
  const L = await loadTier1Lib();
  const sendTx = async (...args) => {
    const sig = await senders.sendTx(...args);
    if (onSent && sig) onSent({ signature: typeof sig === "string" ? sig : sig.signature ?? sig, op: "claim-rent" });
    return sig;
  };
  const r = await L.gate.reclaimRent({ web3, sha256: sha256Of(L), connection: httpsConfirm(connection, { onWait }), clusterOffset: cfg.clusterOffset, computationOffset: BigInt(reclaim.computationOffset), reader: reclaim.reader, sendTx });
  if (r.declined) return { cancelled: true };
  return r.error ? { error: r.error } : { ok: true, sig: r.sig };
}
export async function tier1PendingClaims(cfg, { web3, connection, reader, storage = null }) {
  const L = await loadTier1Lib();
  const { forgetPendingClaim, savePendingClaim, storedPendingClaims } = await import("./read-rent.js");
  const gates = [cfg.programId];
  if (LEGACY_GATE && LEGACY_GATE.clusterOffset === cfg.clusterOffset && LEGACY_GATE.programId !== cfg.programId) gates.push(LEGACY_GATE.programId);
  const found = [];
  for (const programId of gates) found.push(...await L.gate.findUnclaimedReads({ web3, sha256: sha256Of(L), connection, programId, clusterOffset: cfg.clusterOffset, reader }));
  const byOffset = new Map(found.map((c) => [String(c.computationOffset), c]));
  for (const c of storedPendingClaims(storage, reader)) {
    if (byOffset.has(c.computationOffset)) continue;
    const info = await connection.getAccountInfo(new web3.PublicKey(c.computation), "confirmed").catch(() => void 0);
    if (info === null) forgetPendingClaim(storage, reader, c.computationOffset);
    else byOffset.set(c.computationOffset, { ...c, computationOffset: BigInt(c.computationOffset), rentLamports: info?.lamports ?? c.rentLamports ?? null });
  }
  const all = [...byOffset.values()];
  for (const c of all) savePendingClaim(storage, c);
  return all;
}
export async function readCost(connection, reader, signatures, { tries = 3, pauseMs = 1500 } = {}) {
  let cost = 0;
  for (const signature of signatures.filter(Boolean)) {
    let tx = null;
    for (let i = 0; i < tries && !tx?.meta; i++) {
      if (i) await new Promise((r) => setTimeout(r, pauseMs));
      tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
    }
    const index = (tx?.transaction?.message?.staticAccountKeys ?? []).findIndex((k) => k.toBase58() === reader);
    if (!tx?.meta || index < 0) return null;
    cost += tx.meta.preBalances[index] - tx.meta.postBalances[index];
  }
  return cost;
}
export async function wrapK2(cfg, args) {
  if (!cfg?.tier1) throw new Error("this page does not create notes for this gate");
  return tier1Wrap(cfg.tier1, args);
}
export async function requestK2(gate, args) {
  if (!gate) throw new Error("this page does not read notes for this gate");
  return tier1Request(gate, args);
}
export function injectedWallet(scope = globalThis) {
  const p = scope.phantom?.solana ?? scope.solana;
  const canSign = p && ["signAndSendTransaction", "signTransaction"].some((m) => typeof p[m] === "function");
  return canSign && typeof p.connect === "function" ? p : null;
}
