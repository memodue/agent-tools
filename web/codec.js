import { PROGRAM_ID, programRoute } from "./program-id.js";
export const NOTE_TAG = 78;
export const HEADER_LEN = 93;
export const QUICKNET_GENESIS = 1692803367;
export const QUICKNET_PERIOD = 3;
export const IV_LEN = 12;
export const MIN_CIPHERTEXT = 16;
export const MAX_CIPHERTEXT = 4608;
export const MAX_PLAINTEXT_BYTES = 4096;
export const MAX_SEALED_INNER_BYTES = MAX_PLAINTEXT_BYTES + 1;
export const CHUNK_LEN = 736;
export const STATE_COMPLETE = 0;
export const STATE_INCOMPLETE = 1;
export const CREATE_FEE_LAMPORTS = 1e4;
export const TREASURY = "GJgPDoCQuiDyKUzqQwYb1TaigdJT6akr72kbFqx8wFRz";
export const MAX_CREATE_FEE_LAMPORTS = 1e9;
export const FEE_CONFIG_SEED = "fee_config";
export const FEE_CONFIG_TAG = 70;
export const FEE_CONFIG_LEN = 105;
export const HANDOVER_SEED = "handover";
export const HANDOVER_TAG = 72;
export const HANDOVER_LEN = 74;
export const TOMB_SEED = "tomb";
export const INCOMPLETE_REFUND_DELAY = 86400;
export const IX_BEGIN = 0;
export const IX_APPEND = 1;
export const IX_CLOSE = 2;
export const IX_INIT_FEE_CONFIG = 3;
export const IX_UPDATE_FEE_CONFIG = 4;
export const IX_PROPOSE_FEE_AUTHORITY = 5;
export const IX_ACCEPT_FEE_AUTHORITY = 6;
export const IX_CANCEL_FEE_AUTHORITY = 7;
export const IX_SET_FEE_TABLE = 8;
export const IX_INIT_COMPLIANCE = 9;
export const IX_SET_LIST = 10;
export const IX_SET_LIST_SOURCE = 11;
export const IX_SET_BLOCKED = 12;
export const IX_PROPOSE_COMPLIANCE_AUTHORITY = 13;
export const IX_ACCEPT_COMPLIANCE_AUTHORITY = 14;
export const IX_CANCEL_COMPLIANCE_AUTHORITY = 15;
export const IX_SET_TAKEDOWN = 16;
export const IX_SET_GATE_STATE = 17;
export const IX_PROPOSE_TREASURY = 18;
export const IX_ACCEPT_TREASURY = 19;
export const IX_CANCEL_TREASURY = 20;
export const IX_COUNT = 21;
export const IX_NAMES = Object.freeze(["begin", "append", "close", "init_fee_config", "update_fee_config", "propose_fee_authority", "accept_fee_authority", "cancel_fee_authority", "set_fee_table", "init_compliance", "set_list", "set_list_source", "set_blocked", "propose_compliance_authority", "accept_compliance_authority", "cancel_compliance_authority", "set_takedown", "set_gate_state", "propose_treasury", "accept_treasury", "cancel_treasury"]);
export const ROUND_NOT_DUE = 1;
export const REFUND_NOT_DUE = 2;
export const FEE_TOO_HIGH = 3;
export const CLOSE_NOT_DUE = 4;
export const NOT_UPGRADE_AUTHORITY = 5;
export const NO_PENDING_HANDOVER = 6;
export const NOT_PROPOSED_AUTHORITY = 7;
export const HANDOVER_STALE = 8;
export const ADDRESS_BLOCKED = 9;
export const BLOCKLIST_ACCOUNTS_MISSING = 10;
export const NOT_LIST_UPDATER = 11;
export const NOT_COMPLIANCE_AUTHORITY = 12;
export const LIST_IN_USE = 13;
export const RECIPIENT_SANCTIONED = 14;
export const TAKEDOWN_FINAL_ERR = 15;
export const GATE_RETIRED = 16;
export const GATE_PAUSED = 17;
export const EXPIRY_INVALID = 18;
export const EXPIRY_TOO_FAR = 19;
export const FEE_TABLE_MISSING = 20;
export const UNLOCK_TOO_FAR = 21;
export const TOMBSTONED = 22;
export const FEE_ABOVE_MAX = 23;
export const CAP_BELOW_FLOOR = 24;
export const UNLOCK_TOO_SOON = 25;
export const TLOCK_HEADER_INVALID = 26;
export const TLOCK_ROUND_MISMATCH = 27;
export const ERROR_NAMES = Object.freeze({ 1: "RoundNotDue", 2: "RefundNotDue", 3: "FeeTooHigh", 4: "CloseNotDue", 5: "NotUpgradeAuthority", 6: "NoPendingHandover", 7: "NotProposedAuthority", 8: "HandoverStale", 9: "AddressBlocked", 10: "BlocklistAccountsMissing", 11: "NotListUpdater", 12: "NotComplianceAuthority", 13: "ListInUse", 14: "RecipientSanctioned", 15: "TakedownFinal", 16: "GateRetired", 17: "GatePaused", 18: "ExpiryInvalid", 19: "ExpiryTooFar", 20: "FeeTableMissing", 21: "UnlockTooFar", 22: "Tombstoned", 23: "FeeAboveMax", 24: "CapBelowFloor", 25: "UnlockTooSoon", 26: "TlockHeaderInvalid", 27: "TlockRoundMismatch" });
export function accountLen(ciphertextLength) {
  return HEADER_LEN + ciphertextLength;
}
function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function pidOf(web3, programId) {
  return programId instanceof web3.PublicKey ? programId : new web3.PublicKey(programId);
}
export function tombstoneAddress(web3, note, programId = PROGRAM_ID) {
  const n = note instanceof web3.PublicKey ? note : new web3.PublicKey(note);
  return web3.PublicKey.findProgramAddressSync([new TextEncoder().encode(TOMB_SEED), n.toBytes()], pidOf(web3, programId))[0];
}
export function feeConfigAddress(programId, web3) {
  return web3.PublicKey.findProgramAddressSync([new TextEncoder().encode(FEE_CONFIG_SEED)], pidOf(web3, programId))[0];
}
export function handoverAddress(programId, web3) {
  return web3.PublicKey.findProgramAddressSync([new TextEncoder().encode(HANDOVER_SEED), feeConfigAddress(programId, web3).toBytes()], pidOf(web3, programId))[0];
}
export function encodeProposeFeeAuthority(proposed) {
  const out = new Uint8Array(33);
  out[0] = IX_PROPOSE_FEE_AUTHORITY;
  out.set(pubkeyBytes(proposed), 1);
  return out;
}
export function encodeProposeTreasury(proposed) {
  const out = new Uint8Array(33);
  out[0] = IX_PROPOSE_TREASURY;
  out.set(pubkeyBytes(proposed), 1);
  return out;
}
export function decodeHandover(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length !== HANDOVER_LEN || bytes[0] !== HANDOVER_TAG) throw new Error("not a pending handover account");
  return { bump: bytes[1], proposed: encodeBase58Pubkey(bytes.slice(2, 34)), proposer: encodeBase58Pubkey(bytes.slice(34, 66)), proposedAt: Number(viewOf(bytes).getBigInt64(66, true)) };
}
function checkFee(createFeeLamports) {
  if (!Number.isSafeInteger(createFeeLamports) || createFeeLamports < 0) {
    throw new Error("create fee must be a non-negative integer");
  }
  if (createFeeLamports > MAX_CREATE_FEE_LAMPORTS) {
    throw new Error("create fee exceeds the 1 SOL hard cap");
  }
}
const ZERO32 = new Uint8Array(32);
const isZero = (b) => b.every((x) => x === 0);
export function encodeFeeConfig({ createFeeLamports, treasury, feeAuthority, pendingTreasury = null }) {
  checkFee(createFeeLamports);
  const out = new Uint8Array(FEE_CONFIG_LEN);
  out[0] = FEE_CONFIG_TAG;
  viewOf(out).setBigUint64(1, BigInt(createFeeLamports), true);
  out.set(pubkeyBytes(treasury), 9);
  out.set(pubkeyBytes(feeAuthority), 41);
  out.set(pendingTreasury ? pubkeyBytes(pendingTreasury) : ZERO32, 73);
  return out;
}
export function decodeFeeConfig(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length !== FEE_CONFIG_LEN) throw new Error("fee config account length");
  if (bytes[0] !== FEE_CONFIG_TAG) throw new Error("fee config tag");
  const createFeeLamports = Number(viewOf(bytes).getBigUint64(1, true));
  if (createFeeLamports > MAX_CREATE_FEE_LAMPORTS) {
    throw new Error("create fee exceeds the 1 SOL hard cap");
  }
  const pending = bytes.slice(73, 105);
  return { createFeeLamports, treasury: encodeBase58Pubkey(bytes.slice(9, 41)), feeAuthority: encodeBase58Pubkey(bytes.slice(41, 73)), pendingTreasury: isZero(pending) ? null : encodeBase58Pubkey(pending) };
}
function pubkeyBytes(value) {
  if (value instanceof Uint8Array) {
    if (value.length !== 32) throw new Error("pubkey must be 32 bytes");
    return value;
  }
  if (value && typeof value.toBytes === "function") return value.toBytes();
  if (typeof value === "string") return decodeBase58Pubkey(value);
  throw new Error("pubkey required");
}
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function decodeBase58Pubkey(str) {
  if (typeof str !== "string" || str.length < 32 || str.length > 44) {
    throw new Error("bad pubkey");
  }
  let num = 0n;
  for (const ch of str) {
    const idx = BASE58_ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error("bad pubkey");
    num = num * 58n + BigInt(idx);
  }
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(num & 0xffn);
    num >>= 8n;
  }
  if (num !== 0n) throw new Error("bad pubkey");
  return out;
}
export function encodeBase58Pubkey(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) {
    throw new Error("pubkey must be 32 bytes");
  }
  let num = 0n;
  for (const b of bytes) num = (num << 8n) + BigInt(b);
  let out = "";
  while (num > 0n) {
    const rem = Number(num % 58n);
    num /= 58n;
    out = BASE58_ALPHABET[rem] + out;
  }
  for (const b of bytes) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}
export function encodeInitFeeConfig(createFeeLamports, treasury) {
  checkFee(createFeeLamports);
  const out = new Uint8Array(41);
  out[0] = IX_INIT_FEE_CONFIG;
  viewOf(out).setBigUint64(1, BigInt(createFeeLamports), true);
  out.set(pubkeyBytes(treasury), 9);
  return out;
}
export function encodeUpdateFeeConfig(createFeeLamports) {
  checkFee(createFeeLamports);
  const out = new Uint8Array(9);
  out[0] = IX_UPDATE_FEE_CONFIG;
  viewOf(out).setBigUint64(1, BigInt(createFeeLamports), true);
  return out;
}
function assertReveal(revealUnix) {
  if (!Number.isSafeInteger(revealUnix) || revealUnix < 0) {
    throw new Error("reveal time must be a non-negative unix second");
  }
}
export function alignToQuicknetGrid(unix) {
  assertReveal(unix);
  if (unix <= QUICKNET_GENESIS) return QUICKNET_GENESIS;
  return QUICKNET_GENESIS + Math.ceil((unix - QUICKNET_GENESIS) / QUICKNET_PERIOD) * QUICKNET_PERIOD;
}
export function onQuicknetGrid(unix) {
  return Number.isSafeInteger(unix) && unix >= QUICKNET_GENESIS && (unix - QUICKNET_GENESIS) % QUICKNET_PERIOD === 0;
}
export function quicknetRound(revealUnix) {
  assertReveal(revealUnix);
  if (revealUnix < QUICKNET_GENESIS) {
    throw new Error("reveal time is before quicknet genesis");
  }
  const delta = revealUnix - QUICKNET_GENESIS;
  if (delta % QUICKNET_PERIOD !== 0) {
    throw new Error("reveal time is not a quicknet round");
  }
  return delta / QUICKNET_PERIOD + 1;
}
function assertIv(iv) {
  if (!(iv instanceof Uint8Array) || iv.length !== IV_LEN) {
    throw new Error("IV must be 12 bytes");
  }
}
function assertCreator(creator) {
  if (!(creator instanceof Uint8Array) || creator.length !== 32) {
    throw new Error("creator must be 32 bytes");
  }
}
function assertChunk(chunk) {
  if (!(chunk instanceof Uint8Array) || chunk.length < 1 || chunk.length > CHUNK_LEN) {
    throw new Error("ciphertext chunk out of range");
  }
}
export function encodeAppend(offset, chunk) {
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("bad chunk offset");
  }
  assertChunk(chunk);
  const out = new Uint8Array(5 + chunk.length);
  const view = viewOf(out);
  out[0] = IX_APPEND;
  view.setUint32(1, offset, true);
  out.set(chunk, 5);
  return out;
}
export function encodeClose() {
  return Uint8Array.of(IX_CLOSE);
}
export function splitCiphertext(ciphertext, chunkLen = CHUNK_LEN, firstLen = chunkLen) {
  if (!(ciphertext instanceof Uint8Array)) {
    throw new Error("ciphertext must be bytes");
  }
  if (ciphertext.length < MIN_CIPHERTEXT || ciphertext.length > MAX_CIPHERTEXT) {
    throw new Error("ciphertext length out of range");
  }
  if (!Number.isInteger(chunkLen) || chunkLen < 1 || chunkLen > CHUNK_LEN) {
    throw new Error("bad chunk length");
  }
  if (!Number.isInteger(firstLen) || firstLen < 1 || firstLen > CHUNK_LEN) {
    throw new Error("bad chunk length");
  }
  const chunks = [{ offset: 0, bytes: ciphertext.slice(0, firstLen) }];
  for (let offset = firstLen; offset < ciphertext.length; offset += chunkLen) {
    chunks.push({ offset, bytes: ciphertext.slice(offset, offset + chunkLen) });
  }
  return chunks;
}
export const NOTE_FLAG_READER_BOUND = 1;
export const NOTE_FLAG_ALLOW_EARLY_CLOSE = 2;
export const CLASS_HUMAN = 0;
export const CLASS_AGENT = 1;
export const TAKEDOWN_NONE = 0;
export const TAKEDOWN_PENDING = 1;
export const TAKEDOWN_FINAL = 2;
export function encodeAccount(revealUnix, iv, creator, ciphertext, gate = {}) {
  assertReveal(revealUnix);
  assertIv(iv);
  assertCreator(creator);
  if (!(ciphertext instanceof Uint8Array)) {
    throw new Error("ciphertext must be bytes");
  }
  if (ciphertext.length < MIN_CIPHERTEXT || ciphertext.length > MAX_CIPHERTEXT) {
    throw new Error("ciphertext length out of range");
  }
  const g = { class: CLASS_HUMAN, flags: 0, takedown: TAKEDOWN_NONE, createdUnix: revealUnix - 60, expiryUnix: revealUnix + 86400, takedownAt: 0, ...gate };
  const out = new Uint8Array(accountLen(ciphertext.length));
  const view = viewOf(out);
  out[0] = NOTE_TAG;
  out[1] = STATE_COMPLETE;
  view.setBigInt64(2, BigInt(revealUnix), true);
  out.set(iv, 10);
  out.set(creator, 22);
  view.setUint32(54, ciphertext.length, true);
  view.setBigUint64(58, BigInt(quicknetRound(revealUnix)), true);
  out[66] = g.class;
  out[67] = g.flags;
  out[68] = g.takedown;
  view.setBigInt64(69, BigInt(g.createdUnix), true);
  view.setBigInt64(77, BigInt(g.expiryUnix), true);
  view.setBigInt64(85, BigInt(g.takedownAt), true);
  out.set(ciphertext, HEADER_LEN);
  return out;
}
export function decodeGateFields(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < HEADER_LEN || bytes[0] !== NOTE_TAG) {
    throw new Error("unrecognized sealed account");
  }
  const view = viewOf(bytes);
  const gate = { class: bytes[66], flags: bytes[67], takedown: bytes[68], createdUnix: Number(view.getBigInt64(69, true)), expiryUnix: Number(view.getBigInt64(77, true)), takedownAt: Number(view.getBigInt64(85, true)) };
  if (gate.class > CLASS_AGENT || (gate.flags & ~(NOTE_FLAG_READER_BOUND | NOTE_FLAG_ALLOW_EARLY_CLOSE)) !== 0 || gate.takedown > TAKEDOWN_FINAL || gate.expiryUnix <= 0 || gate.createdUnix < 0 || gate.takedownAt < 0) {
    throw new Error("unrecognized sealed account");
  }
  gate.readerBound = (gate.flags & NOTE_FLAG_READER_BOUND) !== 0;
  gate.allowEarlyClose = (gate.flags & NOTE_FLAG_ALLOW_EARLY_CLOSE) !== 0;
  return gate;
}
export function decodeOwnedNote(owner, bytes) {
  const route = programRoute(owner);
  if (!route) throw new Error("account is not owned by the sealed-note program");
  if (!(bytes instanceof Uint8Array)) throw new Error("account data must be bytes");
  if (bytes[0] !== NOTE_TAG) throw new Error("unrecognized sealed account");
  return { ...decodeAccount(bytes), programId: route.programId };
}
export function decodeAccount(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error("account data must be bytes");
  }
  const gate = decodeGateFields(bytes);
  const view = viewOf(bytes);
  const revealUnix = Number(view.getBigInt64(2, true));
  const iv = bytes.slice(10, 22);
  const creator = bytes.slice(22, 54);
  const round = Number(view.getBigUint64(58, true));
  if (!Number.isSafeInteger(round) || round !== quicknetRound(revealUnix)) {
    throw new Error("unrecognized sealed account");
  }
  const written = view.getUint32(54, true);
  if (bytes[1] === STATE_INCOMPLETE) {
    const capacity = bytes.length - HEADER_LEN;
    if (capacity < MIN_CIPHERTEXT || capacity > MAX_CIPHERTEXT || written === 0 || written >= capacity) {
      throw new Error("unrecognized sealed account");
    }
    return { complete: false, round, revealUnix, iv, creator, ciphertext: bytes.slice(HEADER_LEN, HEADER_LEN + written), bytesWritten: written, ciphertextLength: capacity, gate };
  }
  if (bytes[1] !== STATE_COMPLETE) throw new Error("unrecognized sealed account");
  if (written < MIN_CIPHERTEXT || written > MAX_CIPHERTEXT) {
    throw new Error("ciphertext length out of range");
  }
  if (bytes.length !== HEADER_LEN + written) {
    throw new Error("account length does not match ciphertext");
  }
  return { complete: true, round, revealUnix, iv, creator, ciphertext: bytes.slice(HEADER_LEN), gate };
}
export function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export function hexToBytes(hex) {
  if (hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) {
    throw new Error("bad hex");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
export function includesBytes(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}
