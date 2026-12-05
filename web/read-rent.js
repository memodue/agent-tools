export const PENDING_RENT_PREFIX = "memodue:pending-rent:";
export const READ_RENT_ACCOUNT_LEN = 591;
export const RENT_ESTIMATE_LAMPORTS = 3652520;
export const READ_FEE_LAMPORTS_AT_WRITING = 1e7;
export const DEFAULT_MAX_READ_LAMPORTS = READ_FEE_LAMPORTS_AT_WRITING + RENT_ESTIMATE_LAMPORTS;
export const WALLET_RENT_EXEMPT_LAMPORTS = 890880;
const keyOf = (reader) => `${PENDING_RENT_PREFIX}${reader}`;
function read(storage, reader) {
  if (!storage || !reader) return [];
  try {
    const list = JSON.parse(storage.getItem(keyOf(reader)) ?? "[]");
    return Array.isArray(list) ? list.filter((c) => c && /^\d{1,20}$/.test(String(c.computationOffset)) && typeof c.computation === "string") : [];
  } catch {
    return [];
  }
}
function write(storage, reader, list) {
  if (!storage) return;
  try {
    if (list.length) storage.setItem(keyOf(reader), JSON.stringify(list));
    else storage.removeItem(keyOf(reader));
  } catch {
  }
}
export function storedPendingClaims(storage, reader) {
  return read(storage, reader).map((c) => ({ reader, computationOffset: String(c.computationOffset), computation: c.computation, rentLamports: Number.isSafeInteger(c.rentLamports) ? c.rentLamports : null, note: typeof c.note === "string" ? c.note : null }));
}
export function savePendingClaim(storage, claim) {
  if (!claim?.reader) return;
  const offset = String(claim.computationOffset);
  const old = read(storage, claim.reader);
  const note = claim.note ?? old.find((c) => String(c.computationOffset) === offset)?.note ?? null;
  const list = old.filter((c) => String(c.computationOffset) !== offset);
  list.push({ computationOffset: offset, computation: String(claim.computation), rentLamports: claim.rentLamports ?? null, ...note ? { note: String(note) } : {} });
  write(storage, claim.reader, list);
}
export function pendingClaimsForNote(storage, note) {
  if (!storage || !note) return [];
  const out = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(PENDING_RENT_PREFIX)) continue;
      out.push(...storedPendingClaims(storage, key.slice(PENDING_RENT_PREFIX.length)).filter((c) => c.note === String(note)));
    }
  } catch {
  }
  return out;
}
export function heldReadText(claim) {
  const r = String(claim.reader);
  const n = rentSol(claim.rentLamports);
  const held = n ? `, and about ${n} devnet SOL of Solana rent from it is still held` : ", and Solana rent from it is still held";
  return `A read of this note was already made in this browser with wallet ${r.slice(0, 4)}…${r.slice(-4)}${held}. Claim it back below. Reading again would charge the read fee again.`;
}
export async function chainRentLamports(connection, space) {
  try {
    const v = await connection?.getMinimumBalanceForRentExemption?.(space);
    return Number.isSafeInteger(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}
export async function readRentFromChain(connection) {
  const lamports = await chainRentLamports(connection, READ_RENT_ACCOUNT_LEN);
  return lamports == null ? { lamports: RENT_ESTIMATE_LAMPORTS, source: "fallback" } : { lamports, source: "chain" };
}
export function forgetPendingClaim(storage, reader, computationOffset) {
  const offset = String(computationOffset);
  write(storage, reader, read(storage, reader).filter((c) => String(c.computationOffset) !== offset));
}
export function rentKnown(lamports) {
  return Number.isSafeInteger(lamports) && lamports > 0;
}
export function rentSol(lamports) {
  return rentKnown(lamports) ? String(Number((lamports / 1e9).toFixed(4))) : null;
}
export function claimRentButtonText(lamports) {
  const n = rentSol(lamports);
  return n ? `Claim back Solana rent (~${n} devnet SOL)` : "Claim back Solana rent";
}
export function pendingTotalText(claims) {
  if (!claims.length) return "No Solana rent to claim back for this wallet.";
  const known = claims.every((c) => rentKnown(c.rentLamports));
  const count = `${claims.length} read${claims.length === 1 ? "" : "s"} with Solana rent to claim back`;
  const total = known ? `: about ${rentSol(claims.reduce((n, c) => n + c.rentLamports, 0))} devnet SOL in all` : "";
  return `${count}${total}. Each claim is one wallet approval; only the network fee is spent.`;
}
export const RENT_EXPLAINER = "Solana requires this rent for any new account, here the gate's computation account for your read. It is not a MemoDue fee. You can claim the rent back once that account is closed. The read fee and network fees are not returned.";
export const TIER1_GATE_FEE_NOTE = "Fees charged by the Tier 1 gate network are set by that third-party network, are not controlled, received or set by MemoDue, may change without notice, and are separate from MemoDue's own create and read fees.";
export const NETWORK_AND_GATE_FEE_UPPER_LAMPORTS = 1e5;
export function assertReadFeeWithinCap(readFeeLamports, rentLamports, maxFee) {
  let cap;
  if (maxFee == null || maxFee === "") cap = BigInt(DEFAULT_MAX_READ_LAMPORTS);
  else {
    const text = typeof maxFee === "bigint" ? maxFee.toString() : String(maxFee);
    if (!/^\d{1,20}$/.test(text)) throw new Error("max fee must be a whole number of lamports");
    cap = BigInt(text);
    if (cap > (1n << 64n) - 1n) throw new Error("max fee is out of range");
  }
  const cost = BigInt(readFeeLamports) + BigInt(rentLamports);
  if (cost > cap) {
    const error = new Error(`read fee plus rent is ${cost} lamports, above your max fee of ${cap} lamports. Nothing was signed or paid.`);
    error.code = "FEE_ABOVE_MAX";
    throw error;
  }
  return cap;
}
