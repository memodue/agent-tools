import { encodeBase58Pubkey, MAX_CIPHERTEXT, MIN_CIPHERTEXT, quicknetRound } from "./codec.js";
import { ACTIVE_NETWORK } from "./network-config.js";
export const LEGACY_GATE = ACTIVE_NETWORK.legacy?.gate ?? null;
export const LEGACY_HEADER_LEN = 110;
export const LEGACY_READ_WINDOW_SECS = 60;
const CLASS_NAMES = ["HUMAN", "AGENT"];
export function decodeLegacyGateNote(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < LEGACY_HEADER_LEN || bytes[0] !== 5 || bytes[1] > 1 || bytes[82] !== 3) throw new Error("not a legacy Tier 1 note");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const gate = { class: bytes[83], flags: bytes[84], takedown: bytes[85], createdUnix: Number(dv.getBigInt64(86, true)), expiryUnix: Number(dv.getBigInt64(94, true)), takedownAt: Number(dv.getBigInt64(102, true)) };
  if (gate.class > 1 || (gate.flags & ~1) !== 0 || gate.takedown > 2 || gate.expiryUnix <= 0) throw new Error("not a legacy Tier 1 note");
  gate.readerBound = (gate.flags & 1) !== 0;
  gate.className = CLASS_NAMES[gate.class];
  return { state: bytes[1], complete: bytes[1] === 0, revealUnix: Number(dv.getBigInt64(2, true)), creator: encodeBase58Pubkey(bytes.slice(22, 54)), storedLength: dv.getUint32(54, true), round: Number(dv.getBigUint64(58, true)), gate, legacy: true };
}
export function decodeLegacyNote(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const note = decodeLegacyGateNote(bytes);
  if (!note.complete) throw new Error("unfinished note");
  const len = note.storedLength;
  if (len < MIN_CIPHERTEXT || len > MAX_CIPHERTEXT || bytes.length !== LEGACY_HEADER_LEN + len) throw new Error("account length does not match ciphertext");
  if (note.round !== quicknetRound(note.revealUnix)) throw new Error("unrecognized sealed account");
  return { complete: true, round: note.round, revealUnix: note.revealUnix, iv: bytes.slice(10, 22), creator: bytes.slice(22, 54), ciphertext: bytes.slice(LEGACY_HEADER_LEN), gate: note.gate, legacy: true };
}
export function legacyRetired(complianceData) {
  const bytes = complianceData instanceof Uint8Array ? complianceData : new Uint8Array(complianceData ?? []);
  return bytes.length === 747 && bytes[0] === 67 && (bytes[35] & 8) !== 0;
}
