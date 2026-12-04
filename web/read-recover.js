import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
export const TIER1_NETWORK_PROGRAM_ID = "Arcj82pX7HxYKLR92qvgZUAd7vGS1k4hQvAFcPATFdEQ";
export const COMPUTATION_TTL_SLOTS = 180;
export const INVALID_COMPUTATION_STATUS = 6206;
const COMPUTATION_DISC = Uint8Array.from([136, 34, 167, 71, 41, 174, 103, 77]);
const RECLAIM_EXPIRED_DISC = Uint8Array.from([146, 230, 72, 249, 217, 144, 70, 33]);
const PAYER_OFFSET = 8;
const SLOT_OFFSET = 100;
const STATUS_OFFSET = 110;
const STATUS_NAME = Object.freeze(["queued", "finalized"]);
const enc = new TextEncoder();
function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, Number(n), true);
  return b;
}
function u64(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
export function decodeComputationAccount(data) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data ?? []);
  if (b.length < STATUS_OFFSET + 1) return null;
  for (let i = 0; i < COMPUTATION_DISC.length; i++) if (b[i] !== COMPUTATION_DISC[i]) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const slot = Number(view.getBigUint64(SLOT_OFFSET, true));
  const status = STATUS_NAME[b[STATUS_OFFSET]] ?? "unknown";
  const payer = new PublicKey(b.subarray(PAYER_OFFSET, PAYER_OFFSET + 32)).toBase58();
  return { status, slot, payer };
}
export function computationAccountBytes({ payer, slot = 0, status = "queued" }) {
  const out = new Uint8Array(STATUS_OFFSET + 1);
  out.set(COMPUTATION_DISC, 0);
  out.set(new PublicKey(payer).toBytes(), PAYER_OFFSET);
  new DataView(out.buffer).setBigUint64(SLOT_OFFSET, BigInt(slot), true);
  const code = STATUS_NAME.indexOf(status);
  if (code < 0) throw new Error("status must be queued or finalized");
  out[STATUS_OFFSET] = code;
  return out;
}
export function readRecoveryPlan({ status, slot, currentSlot }) {
  if (status === "finalized") return { action: "claim-rent" };
  if (status === "queued") {
    const readySlot = Number(slot) + COMPUTATION_TTL_SLOTS;
    if (Number(currentSlot) >= readySlot) return { action: "reclaim-expired", readySlot };
    return { action: "wait", readySlot, message: `still queued, try after ${readySlot}` };
  }
  return { action: "unknown", message: "unrecognized computation status. Nothing was sent." };
}
function pda(seeds, network) {
  return PublicKey.findProgramAddressSync(seeds, network)[0];
}
export function derivedComputationAddress({ clusterOffset, computationOffset }) {
  const network = new PublicKey(TIER1_NETWORK_PROGRAM_ID);
  return pda([enc.encode(String.fromCharCode(67,111,109,112,117,116,97,116,105,111,110,65,99,99,111,117,110,116)), u32(clusterOffset), u64(computationOffset)], network).toBase58();
}
export function reclaimExpiredComputationFeeIx({ gateProgramId, clusterOffset, computationOffset, reader }) {
  const network = new PublicKey(TIER1_NETWORK_PROGRAM_ID);
  const gate = new PublicKey(gateProgramId);
  const cl = u32(clusterOffset);
  const off = u64(computationOffset);
  const readerKey = new PublicKey(reader);
  const computation = new PublicKey(derivedComputationAddress({ gateProgramId, clusterOffset, computationOffset }));
  const key = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isSigner, isWritable });
  return new TransactionInstruction({ programId: network, keys: [key(readerKey, true, true), key(pda([enc.encode(String.fromCharCode(77,88,69,65,99,99,111,117,110,116)), gate.toBytes()], network)), key(pda([enc.encode("Cluster"), cl], network)), key(computation, true), key(pda([enc.encode("Execpool"), cl], network), true), key(pda([enc.encode("FeePool")], network), true), key(SystemProgram.programId)], data: concat(RECLAIM_EXPIRED_DISC, off, gate.toBytes()) });
}
