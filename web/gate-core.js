import { CAP_BELOW_FLOOR, CLASS_AGENT, CLASS_HUMAN, decodeBase58Pubkey, encodeBase58Pubkey, decodeGateFields, EXPIRY_INVALID, EXPIRY_TOO_FAR, FEE_TOO_HIGH, feeConfigAddress, IX_BEGIN, IX_SET_FEE_TABLE, IX_SET_GATE_STATE, IX_SET_TAKEDOWN, MAX_CIPHERTEXT, MIN_CIPHERTEXT, CHUNK_LEN, QUICKNET_GENESIS, QUICKNET_PERIOD, TAKEDOWN_FINAL, TAKEDOWN_PENDING, tombstoneAddress, UNLOCK_TOO_FAR, UNLOCK_TOO_SOON } from "./codec.js";
import { PROGRAM_ID } from "./program-id.js";
export { CAP_BELOW_FLOOR, CLASS_AGENT, CLASS_HUMAN, EXPIRY_INVALID, EXPIRY_TOO_FAR, FEE_TOO_HIGH, IX_BEGIN, IX_SET_FEE_TABLE, IX_SET_GATE_STATE, IX_SET_TAKEDOWN, TAKEDOWN_FINAL, TAKEDOWN_PENDING, UNLOCK_TOO_FAR, UNLOCK_TOO_SOON };
export { ADDRESS_BLOCKED, FEE_ABOVE_MAX, FEE_TABLE_MISSING, GATE_PAUSED, GATE_RETIRED, HEADER_LEN, NOTE_FLAG_READER_BOUND, RECIPIENT_SANCTIONED, TAKEDOWN_FINAL_ERR, TAKEDOWN_NONE, TLOCK_HEADER_INVALID, TLOCK_ROUND_MISMATCH, TOMBSTONED } from "./codec.js";
export const CLASS_NAMES = Object.freeze(["HUMAN", "AGENT"]);
export const TAKEDOWN_ACTION_CLEAR = 0;
export const TAKEDOWN_ACTION_PENDING = 1;
export const TAKEDOWN_ACTION_FINAL = 2;
export const CREATE_FLAG_READER_BOUND = 1;
export const CREATE_FLAG_MAX_FEE = 2;
export const CREATE_FLAG_ALLOW_EARLY_CLOSE = 4;
export const DEFAULT_MAX_UNLOCK_SECS = 604800;
export const DEFAULT_MAX_GRACE_SECS = 604800;
export const DEFAULT_MAX_EXPIRY_SECS = DEFAULT_MAX_UNLOCK_SECS + DEFAULT_MAX_GRACE_SECS;
export const MAX_CAP_CEILING_SECS = 31536e4;
export const MIN_LOCK_FLOOR_SECS = 10;
export const MIN_GRACE_FLOOR_SECS = 60;
export const DEFAULT_MIN_LOCK_SECS = 60;
export const DEFAULT_MIN_GRACE_SECS = 3600;
export const MIN_READ_WINDOW_SECS = DEFAULT_MIN_GRACE_SECS;
export const MIN_UNLOCK_DELAY_SECS = DEFAULT_MIN_LOCK_SECS;
export const COMPLIANCE_LEN = 715;
export const GATE_STATE_OFFSET = 34;
export const GATE_STATE_PAUSED = 1;
export const GATE_STATE_RETIRED = 2;
export const FEE_TABLE_SEED = "fee_table";
export const FEE_TABLE_TAG = 84;
export const FEE_TABLE_LEGACY_LEN = 26;
export const FEE_TABLE_LEN = 42;
export const SET_FEE_TABLE_LEN = 41;
export const MAX_READ_FEE_LAMPORTS = 1e9;
export const MIN_UNLOCK_CAP_SECS = MIN_LOCK_FLOOR_SECS;
export const MIN_GRACE_CAP_SECS = MIN_GRACE_FLOOR_SECS;
export const MAX_SETTABLE_CAP_SECS = 365 * 86400;
export const BEGIN_PREFIX_LEN = 39;
export const CREATE_TX_CIPHERTEXT = 616;
export const FIRST_CHUNK_LEN = 588;
const enc = new TextEncoder();
function asBytes(data) {
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(data);
}
function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function keyOf(web3, key) {
  return key instanceof web3.PublicKey ? key : new web3.PublicKey(key);
}
function encodeKey(bytes) {
  return encodeBase58Pubkey(new Uint8Array(bytes));
}
function keyBytes(key) {
  if (key instanceof Uint8Array) return key;
  if (typeof key === "string") return decodeBase58Pubkey(key);
  if (key && typeof key.toBytes === "function") return key.toBytes();
  throw new Error("expected a public key");
}
function u64(dv, offset) {
  return Number(dv.getBigUint64(offset, true));
}
function i64(dv, offset) {
  return Number(dv.getBigInt64(offset, true));
}
function putI64(out, offset, value) {
  view(out).setBigInt64(offset, BigInt(value), true);
}
function putU64(out, offset, value) {
  view(out).setBigUint64(offset, BigInt(value), true);
}
export function feeTableAddress(web3, programId = PROGRAM_ID) {
  const pid = keyOf(web3, programId);
  return web3.PublicKey.findProgramAddressSync([enc.encode(FEE_TABLE_SEED), feeConfigAddress(pid, web3).toBytes()], pid)[0];
}
export function decodeGateNote(data) {
  const bytes = asBytes(data);
  const gate = decodeGateFields(bytes);
  gate.className = CLASS_NAMES[gate.class];
  const dv = view(bytes);
  const state = bytes[1];
  if (state > 1) throw new Error("bad state byte");
  return { state, complete: state === 0, revealUnix: i64(dv, 2), creator: encodeKey(bytes.subarray(22, 54)), storedLength: dv.getUint32(54, true), round: u64(dv, 58), gate };
}
export function decodeGateState(data) {
  const bytes = asBytes(data);
  if (bytes.length !== COMPLIANCE_LEN || bytes[0] !== 67) throw new Error("not a compliance config");
  const b = bytes[GATE_STATE_OFFSET];
  return { retired: (b & GATE_STATE_RETIRED) !== 0, paused: (b & GATE_STATE_PAUSED) !== 0 };
}
export function decodeFeeTable(data) {
  const bytes = asBytes(data);
  const legacy = bytes.length === FEE_TABLE_LEGACY_LEN;
  if (bytes.length !== FEE_TABLE_LEN && !legacy || bytes[0] !== FEE_TABLE_TAG) throw new Error("not a fee table");
  const dv = view(bytes);
  const maxUnlockSecs = u64(dv, 2);
  const maxGraceSecs = u64(dv, 10);
  const readFee = u64(dv, 18);
  let minLockSecs;
  let minGraceSecs;
  if (legacy) {
    if (maxUnlockSecs < MIN_LOCK_FLOOR_SECS || maxGraceSecs < MIN_GRACE_FLOOR_SECS || maxUnlockSecs > MAX_CAP_CEILING_SECS || maxGraceSecs > MAX_CAP_CEILING_SECS) {
      throw new Error("not a fee table");
    }
    minLockSecs = Math.min(DEFAULT_MIN_LOCK_SECS, maxUnlockSecs);
    minGraceSecs = Math.min(DEFAULT_MIN_GRACE_SECS, maxGraceSecs);
  } else {
    minLockSecs = u64(dv, 26);
    minGraceSecs = u64(dv, 34);
  }
  if (readFee > MAX_READ_FEE_LAMPORTS || maxGraceSecs > MAX_CAP_CEILING_SECS || maxUnlockSecs > MAX_CAP_CEILING_SECS || minLockSecs > MAX_CAP_CEILING_SECS || minGraceSecs > MAX_CAP_CEILING_SECS || minLockSecs < MIN_LOCK_FLOOR_SECS || minGraceSecs < MIN_GRACE_FLOOR_SECS || minLockSecs > maxUnlockSecs || minGraceSecs > maxGraceSecs) throw new Error("not a fee table");
  return { bump: bytes[1], maxUnlockSecs, maxGraceSecs, readFee, minLockSecs, minGraceSecs, legacy };
}
export function encodeFeeTable({ bump = 255, maxUnlockSecs = DEFAULT_MAX_UNLOCK_SECS, maxGraceSecs = DEFAULT_MAX_GRACE_SECS, readFee = 0, minLockSecs = DEFAULT_MIN_LOCK_SECS, minGraceSecs = DEFAULT_MIN_GRACE_SECS } = {}) {
  const out = new Uint8Array(FEE_TABLE_LEN);
  out[0] = FEE_TABLE_TAG;
  out[1] = bump;
  putU64(out, 2, maxUnlockSecs);
  putU64(out, 10, maxGraceSecs);
  putU64(out, 18, readFee);
  putU64(out, 26, minLockSecs);
  putU64(out, 34, minGraceSecs);
  return out;
}
export function tier1Caps(feeTable = null) {
  const maxUnlockSecs = Math.min(feeTable?.maxUnlockSecs ?? DEFAULT_MAX_UNLOCK_SECS, MAX_CAP_CEILING_SECS);
  const maxGraceSecs = Math.min(feeTable?.maxGraceSecs ?? DEFAULT_MAX_GRACE_SECS, MAX_CAP_CEILING_SECS);
  const minLockSecs = Math.max(feeTable?.minLockSecs ?? DEFAULT_MIN_LOCK_SECS, MIN_LOCK_FLOOR_SECS);
  const minGraceSecs = Math.max(feeTable?.minGraceSecs ?? DEFAULT_MIN_GRACE_SECS, MIN_GRACE_FLOOR_SECS);
  return { maxUnlockSecs, maxGraceSecs, minLockSecs, minGraceSecs, maxExpirySecs: Math.min(maxUnlockSecs + maxGraceSecs, MAX_CAP_CEILING_SECS) };
}
export function setFeeTableError({ maxUnlockSecs, maxGraceSecs, readFee, minLockSecs, minGraceSecs }) {
  for (const v of [maxUnlockSecs, maxGraceSecs, readFee, minLockSecs, minGraceSecs]) {
    if (!Number.isSafeInteger(v) || v < 0) throw new Error("fee table values must be whole numbers");
  }
  if (readFee > MAX_READ_FEE_LAMPORTS) return FEE_TOO_HIGH;
  if (maxUnlockSecs > MAX_CAP_CEILING_SECS || maxGraceSecs > MAX_CAP_CEILING_SECS || minLockSecs > MAX_CAP_CEILING_SECS || minGraceSecs > MAX_CAP_CEILING_SECS) return EXPIRY_TOO_FAR;
  if (minLockSecs < MIN_LOCK_FLOOR_SECS || minGraceSecs < MIN_GRACE_FLOOR_SECS) return CAP_BELOW_FLOOR;
  if (minLockSecs > maxUnlockSecs || minGraceSecs > maxGraceSecs) return CAP_BELOW_FLOOR;
  if (maxUnlockSecs > MAX_SETTABLE_CAP_SECS || minLockSecs > MAX_SETTABLE_CAP_SECS) return UNLOCK_TOO_FAR;
  if (maxGraceSecs > MAX_SETTABLE_CAP_SECS || minGraceSecs > MAX_SETTABLE_CAP_SECS) return EXPIRY_TOO_FAR;
  return null;
}
export function setFeeTableErrorText(code) {
  if (code === FEE_TOO_HIGH) return "The read fee is over 1 SOL.";
  if (code === CAP_BELOW_FLOOR) return "A minimum is under its floor (min lock 10 s, min grace 60 s), or a minimum is above its maximum.";
  if (code === UNLOCK_TOO_FAR) return "The max lock or the min lock is over 365 days.";
  if (code === EXPIRY_TOO_FAR) return "The max grace or the min grace is over 365 days.";
  return null;
}
export function encodeSetFeeTable({ maxUnlockSecs = DEFAULT_MAX_UNLOCK_SECS, maxGraceSecs = DEFAULT_MAX_GRACE_SECS, readFee = 0, minLockSecs = DEFAULT_MIN_LOCK_SECS, minGraceSecs = DEFAULT_MIN_GRACE_SECS } = {}) {
  const code = setFeeTableError({ maxUnlockSecs, maxGraceSecs, readFee, minLockSecs, minGraceSecs });
  if (code != null) throw new Error(setFeeTableErrorText(code));
  const out = new Uint8Array(SET_FEE_TABLE_LEN);
  out[0] = IX_SET_FEE_TABLE;
  putU64(out, 1, maxUnlockSecs);
  putU64(out, 9, maxGraceSecs);
  putU64(out, 17, readFee);
  putU64(out, 25, minLockSecs);
  putU64(out, 33, minGraceSecs);
  return out;
}
export function encodeSetGateState({ retire = false, paused = false } = {}) {
  return new Uint8Array([IX_SET_GATE_STATE, retire ? 1 : 0, paused ? 1 : 0]);
}
export function encodeSetTakedown(action, reason = new Uint8Array(32)) {
  if (![TAKEDOWN_ACTION_CLEAR, TAKEDOWN_ACTION_PENDING, TAKEDOWN_ACTION_FINAL].includes(action)) throw new Error("bad takedown action");
  const r = asBytes(reason);
  if (r.length !== 32) throw new Error("reason must be 32 bytes");
  const out = new Uint8Array(34);
  out[0] = IX_SET_TAKEDOWN;
  out[1] = action;
  out.set(r, 2);
  return out;
}
const U64_MAX = (1n << 64n) - 1n;
function maxFeeOf(spec) {
  const v = spec.maxFeeLamports;
  if (v == null) throw new Error("maxFeeLamports is required (the most the creator agreed to pay as the create fee)");
  if (!(typeof v === "bigint" || Number.isSafeInteger(v))) throw new Error("maxFeeLamports must be a whole number of lamports");
  const b = BigInt(v);
  if (b < 0n || b > U64_MAX) throw new Error("maxFeeLamports out of range");
  return b;
}
export function encodeBegin(spec, totalLength, chunk) {
  const c = asBytes(chunk);
  if (!Number.isSafeInteger(totalLength) || totalLength < MIN_CIPHERTEXT || totalLength > MAX_CIPHERTEXT) throw new Error("total length must be 16-4608");
  if (c.length < 1 || c.length > CHUNK_LEN || c.length > totalLength) throw new Error("bad first chunk");
  const { klass, revealUnix, expiryUnix, iv } = spec;
  if (![CLASS_HUMAN, CLASS_AGENT].includes(klass)) throw new Error("bad class");
  if (!Number.isSafeInteger(expiryUnix) || expiryUnix <= 0) throw new Error("every note needs an expiry");
  if (!(iv instanceof Uint8Array) || iv.length !== 12) throw new Error("iv must be 12 bytes");
  const maxFee = maxFeeOf(spec);
  const out = new Uint8Array(BEGIN_PREFIX_LEN + 4 + c.length);
  out[0] = IX_BEGIN;
  out[1] = klass;
  out[2] = (spec.readerBound ? CREATE_FLAG_READER_BOUND : 0) | (spec.allowEarlyClose ? CREATE_FLAG_ALLOW_EARLY_CLOSE : 0) | CREATE_FLAG_MAX_FEE;
  putI64(out, 3, revealUnix);
  putI64(out, 11, expiryUnix);
  out.set(iv, 19);
  putU64(out, 31, maxFee);
  view(out).setUint32(BEGIN_PREFIX_LEN, totalLength, true);
  out.set(c, BEGIN_PREFIX_LEN + 4);
  return out;
}
export function createNoteKeys(web3, { programId = PROGRAM_ID, note, creator, treasury, blocklistKeys }) {
  const pid = keyOf(web3, programId);
  return [{ pubkey: keyOf(web3, note), isSigner: true, isWritable: true }, { pubkey: keyOf(web3, creator), isSigner: true, isWritable: true }, { pubkey: feeConfigAddress(pid, web3), isSigner: false, isWritable: false }, { pubkey: keyOf(web3, treasury), isSigner: false, isWritable: true }, { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false }, ...blocklistKeys(web3, keyOf(web3, creator), pid), { pubkey: feeTableAddress(web3, pid), isSigner: false, isWritable: false }, { pubkey: tombstoneAddress(web3, keyOf(web3, note), pid), isSigner: false, isWritable: false }];
}
export function setTakedownKeys(web3, { programId = PROGRAM_ID, authority, note, complianceAddress }) {
  return [{ pubkey: complianceAddress(web3, programId), isSigner: false, isWritable: false }, { pubkey: keyOf(web3, authority), isSigner: true, isWritable: false }, { pubkey: keyOf(web3, note), isSigner: false, isWritable: true }];
}
export function setGateStateKeys(web3, { programId = PROGRAM_ID, authority, complianceAddress }) {
  return [{ pubkey: complianceAddress(web3, programId), isSigner: false, isWritable: true }, { pubkey: keyOf(web3, authority), isSigner: true, isWritable: false }];
}
export function setFeeTableKeys(web3, { programId = PROGRAM_ID, feeAuthority }) {
  const pid = keyOf(web3, programId);
  return [{ pubkey: feeConfigAddress(pid, web3), isSigner: false, isWritable: false }, { pubkey: keyOf(web3, feeAuthority), isSigner: true, isWritable: true }, { pubkey: feeTableAddress(web3, pid), isSigner: false, isWritable: true }, { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false }];
}
export function spanText(secs) {
  if (secs % 86400 === 0 && secs > 2 * 86400) return `${secs / 86400} days`;
  if (secs % 3600 === 0 && secs >= 3600) return secs === 3600 ? "1 hour" : `${secs / 3600} hours`;
  if (secs % 60 === 0 && secs >= 60) return secs === 60 ? "1 minute" : `${secs / 60} minutes`;
  return `${secs} seconds`;
}
export function newExpiryError({ revealUnix, expiryUnix, nowUnix, maxUnlockSecs = DEFAULT_MAX_UNLOCK_SECS, maxGraceSecs = DEFAULT_MAX_GRACE_SECS, minLockSecs = DEFAULT_MIN_LOCK_SECS, minGraceSecs = DEFAULT_MIN_GRACE_SECS }) {
  const minLock = Math.max(minLockSecs, MIN_LOCK_FLOOR_SECS);
  const minGrace = Math.max(minGraceSecs, MIN_GRACE_FLOOR_SECS);
  if (revealUnix < nowUnix + minLock) return UNLOCK_TOO_SOON;
  if (revealUnix > nowUnix + Math.min(maxUnlockSecs, MAX_CAP_CEILING_SECS)) return UNLOCK_TOO_FAR;
  if (expiryUnix <= revealUnix) return EXPIRY_INVALID;
  if (expiryUnix < revealUnix + minGrace) return EXPIRY_INVALID;
  if (expiryUnix > revealUnix + Math.min(maxGraceSecs, MAX_CAP_CEILING_SECS) || expiryUnix > nowUnix + MAX_CAP_CEILING_SECS) return EXPIRY_TOO_FAR;
  return null;
}
export function tier1Bounds(nowUnix, marginSecs = 120, caps = tier1Caps(null), revealUnix = null) {
  const maxUnlock = nowUnix + caps.maxUnlockSecs - marginSecs;
  const snapped = maxUnlock - (maxUnlock - QUICKNET_GENESIS) % QUICKNET_PERIOD;
  const from = revealUnix ?? snapped;
  return { maxUnlockUnix: snapped, maxExpiryUnix: Math.min(from + caps.maxGraceSecs, nowUnix + MAX_CAP_CEILING_SECS) - marginSecs };
}
export function gateDecision({ account, programId = PROGRAM_ID, retired = false, nowUnix, decode = decodeGateNote, readWindowSecs = MIN_GRACE_FLOOR_SECS }) {
  void retired;
  if (!account) return { release: false, reason: "not found (closed or never created)" };
  if (account.owner !== String(programId)) return { release: false, reason: "not a MemoDue note" };
  let note;
  try {
    note = decode(account.data);
  } catch (err) {
    return { release: false, reason: `malformed note: ${err.message}` };
  }
  if (!note.complete) return { release: false, reason: "unfinished note" };
  const g = note.gate;
  if (g.takedown === TAKEDOWN_FINAL) return { release: false, reason: "taken down" };
  if (g.takedown === TAKEDOWN_PENDING) return { release: false, reason: "suspended pending review" };
  if (note.revealUnix - g.createdUnix > MAX_CAP_CEILING_SECS || g.expiryUnix - g.createdUnix > MAX_CAP_CEILING_SECS || g.expiryUnix < note.revealUnix + readWindowSecs) {
    return { release: false, reason: "outside Tier 1 caps" };
  }
  if (nowUnix >= g.expiryUnix) return { release: false, reason: "expired" };
  if (nowUnix < note.revealUnix) return { release: false, reason: "before unlock", secondsToGo: note.revealUnix - nowUnix };
  return { release: true, reason: "released", readerBound: g.readerBound, note };
}
export function gateIdentity(note, reader = null) {
  const n = keyBytes(note);
  if (!reader) return new Uint8Array(n);
  const out = new Uint8Array(64);
  out.set(n, 0);
  out.set(keyBytes(reader), 32);
  return out;
}
export async function combineKeys(k1, k2, note, subtle = globalThis.crypto.subtle) {
  const a = asBytes(k1);
  const b = asBytes(k2);
  if (a.length !== 32 || b.length !== 32) throw new Error("k1 and k2 must be 32 bytes");
  const ikm = new Uint8Array(64);
  ikm.set(a, 0);
  ikm.set(b, 32);
  const base = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: keyBytes(note), info: enc.encode("memodue-gate-v1") }, base, 256);
  return new Uint8Array(bits);
}
