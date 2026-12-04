export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
export const PACKET_DATA_SIZE = 1232;
export const COMPUTE_UNIT_LIMITS = Object.freeze({ create: 6e4, append: 2e4, close: 4e4, keeper: 6e4 });
export const DEFAULT_PRIORITY_MICROLAMPORTS = 0;
export const MAX_PRIORITY_MICROLAMPORTS = 1e6;
export function checkPriorityMicroLamports(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_PRIORITY_MICROLAMPORTS) {
    throw new Error(`priority fee must be an integer from 0 to ${MAX_PRIORITY_MICROLAMPORTS} micro-lamports per compute unit`);
  }
  return n;
}
function u32le(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}
function u64le(value) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value), true);
  return out;
}
function asBytes(bytes) {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes);
  return bytes;
}
export function setComputeUnitLimitData(units) {
  if (!Number.isInteger(units) || units < 1 || units > 14e5) throw new Error("compute unit limit out of range");
  return Uint8Array.of(2, ...u32le(units));
}
export function setComputeUnitPriceData(microLamports) {
  return Uint8Array.of(3, ...u64le(checkPriorityMicroLamports(microLamports)));
}
export function computeBudgetInstructions(web3, { units, microLamports = 0 }) {
  const programId = new web3.PublicKey(COMPUTE_BUDGET_PROGRAM_ID);
  const out = [new web3.TransactionInstruction({ programId, keys: [], data: asBytes(setComputeUnitLimitData(units)) })];
  if (checkPriorityMicroLamports(microLamports) > 0) {
    out.push(new web3.TransactionInstruction({ programId, keys: [], data: asBytes(setComputeUnitPriceData(microLamports)) }));
  }
  return out;
}
function compactLen(n) {
  return n < 128 ? 1 : n < 16384 ? 2 : 3;
}
export function transactionSize(transaction) {
  const message = transaction.compileMessage();
  const signatures = message.header.numRequiredSignatures;
  return compactLen(signatures) + 64 * signatures + message.serialize().length;
}
export function applyComputeBudget(web3, transaction, { units, microLamports = 0 }) {
  if (!units) return "none";
  const original = transaction.instructions.slice();
  const options = checkPriorityMicroLamports(microLamports) > 0 ? [microLamports, 0] : [0];
  for (const price of options) {
    transaction.instructions = [...computeBudgetInstructions(web3, { units, microLamports: price }), ...original];
    if (transactionSize(transaction) <= PACKET_DATA_SIZE) return price > 0 ? "limit+price" : "limit";
  }
  transaction.instructions = original;
  return "none";
}
export function networkFeeLamports({ signatures = 1, units = 0, microLamports = 0 }) {
  return 5e3 * signatures + Math.ceil(units * microLamports / 1e6);
}
