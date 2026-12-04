import { decodeBase58Pubkey, encodeBase58Pubkey, feeConfigAddress } from "./codec.js";
import { PROGRAM_ID } from "./program-id.js";
export const COMPLIANCE_SEED = "compliance";
export const BLOCKED_SEED = "blocked";
export const COMPLIANCE_TAG = 67;
export const BLOCKED_TAG = 66;
export const MAX_LISTS = 8;
export const LIST_ID_LEN = 8;
export const LIST_ENTRY_LEN = 85;
export const LIST_ENABLED = 1;
export const MANUAL_SLOT = 0;
export const MANUAL_LIST_ID = "MANUAL";
export const OFAC_SDN_LIST_ID = "OFAC_SDN";
export const REASON_LEN = 32;
export const COMPLIANCE_HANDOVER_SEED = "compliance-handover";
export const COMPLIANCE_HANDOVER_TAG = 99;
export const COMPLIANCE_HANDOVER_LEN = 74;
const errorText = (n) => ({ [n]: "ADDRESS_BLOCKED (the wallet is flagged by an enabled list)", [n + 1]: "BLOCKLIST_ACCOUNTS_MISSING (blocked PDA and compliance config accounts missing or wrong)", [n + 2]: "NOT_LIST_UPDATER (only this list's updater can set its bit)", [n + 3]: "NOT_COMPLIANCE_AUTHORITY (only the compliance authority can change lists)", [n + 4]: "LIST_IN_USE (a list that still flags wallets cannot be removed or renamed)", [n + 5]: "RECIPIENT_SANCTIONED (the lamports would go to a flagged wallet; they stay frozen)" });
export const COMPLIANCE_LAYOUTS = Object.freeze({ v1: Object.freeze({ name: "v1", off: 0, complianceLen: 715, listsAt: 35, blockedLen: 75, opcodes: Object.freeze({ init: 9, setList: 10, setListSource: 11, setBlocked: 12, propose: 13, accept: 14, cancel: 15 }), firstError: 9, errors: Object.freeze(errorText(9)) }), legacy: Object.freeze({ name: "legacy", off: 1, complianceLen: 747, listsAt: 67, blockedLen: 76, opcodes: Object.freeze({ init: 15, setList: 16, setBlocked: 17, propose: 18, accept: 19, setListSource: 20, cancel: 21 }), firstError: 17, errors: Object.freeze(errorText(17)) }) });
const V1 = COMPLIANCE_LAYOUTS.v1;
export const COMPLIANCE_LEN = V1.complianceLen;
export const COMPLIANCE_HEADER_LEN = V1.listsAt;
export const BLOCKED_LEN = V1.blockedLen;
export const IX_INIT_COMPLIANCE = V1.opcodes.init;
export const IX_SET_LIST = V1.opcodes.setList;
export const IX_SET_LIST_SOURCE = V1.opcodes.setListSource;
export const IX_SET_BLOCKED = V1.opcodes.setBlocked;
export const IX_PROPOSE_COMPLIANCE_AUTHORITY = V1.opcodes.propose;
export const IX_ACCEPT_COMPLIANCE_AUTHORITY = V1.opcodes.accept;
export const IX_CANCEL_COMPLIANCE_AUTHORITY = V1.opcodes.cancel;
export const COMPLIANCE_OPCODES = new Set(Object.values(V1.opcodes));
export const ADDRESS_BLOCKED = 9;
export const BLOCKLIST_ACCOUNTS_MISSING = 10;
export const NOT_LIST_UPDATER = 11;
export const NOT_COMPLIANCE_AUTHORITY = 12;
export const LIST_IN_USE = 13;
export const RECIPIENT_SANCTIONED = 14;
export const COMPLIANCE_ERRORS = V1.errors;
export const BLOCKED_TEXT = "The MemoDue program refused this transaction for the connected wallet (compliance blocklist). Nothing was changed.";
export const BLOCKED_PRECHECK_TEXT = "The MemoDue program would refuse this transaction for the connected wallet (compliance blocklist). Nothing was signed or sent.";
export const LAYOUT_TEXT = "This page is out of date for the MemoDue program (blocklist accounts missing). Reload the page and try again. Nothing was changed.";
export const FROZEN_TEXT = "Frozen: recipient is on a sanctions list";
export const FROZEN_DETAIL = "The rent stays in the note account. Closing works again if the wallet is cleared. Reading the note is not affected.";
export const FROZEN_REFUSED_TEXT = `${FROZEN_TEXT}. No close transaction was built or sent.`;
export const BLOCKED_TAG_BASE58 = "29";
const ZERO_KEY = "11111111111111111111111111111111";
const enc = new TextEncoder();
const dec = new TextDecoder();
function keyOf(web3, value) {
  return value instanceof web3.PublicKey ? value : new web3.PublicKey(value);
}
function bytes32(value) {
  if (value instanceof Uint8Array) {
    if (value.length !== 32) throw new Error("pubkey must be 32 bytes");
    return value;
  }
  if (value && typeof value.toBytes === "function") return value.toBytes();
  if (typeof value === "string") return decodeBase58Pubkey(value);
  throw new Error("pubkey required");
}
function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function asBytes(data) {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}
export function complianceAddress(web3, programId = PROGRAM_ID) {
  const pid = keyOf(web3, programId);
  return web3.PublicKey.findProgramAddressSync([enc.encode(COMPLIANCE_SEED), feeConfigAddress(pid, web3).toBytes()], pid)[0];
}
export function complianceHandoverAddress(web3, programId = PROGRAM_ID) {
  const pid = keyOf(web3, programId);
  return web3.PublicKey.findProgramAddressSync([enc.encode(COMPLIANCE_HANDOVER_SEED), complianceAddress(web3, pid).toBytes()], pid)[0];
}
export function blockedAddress(web3, wallet, programId = PROGRAM_ID) {
  const pid = keyOf(web3, programId);
  return web3.PublicKey.findProgramAddressSync([enc.encode(BLOCKED_SEED), bytes32(keyOf(web3, wallet))], pid)[0];
}
export function blocklistKeys(web3, wallet, programId = PROGRAM_ID) {
  return [{ pubkey: blockedAddress(web3, wallet, programId), isSigner: false, isWritable: false }, { pubkey: complianceAddress(web3, programId), isSigner: false, isWritable: false }];
}
export function validListId(text) {
  return typeof text === "string" && /^[A-Z0-9_]{1,8}$/.test(text);
}
export function listIdBytes(text) {
  if (!validListId(text)) throw new Error("list id must be 1-8 characters of A-Z, 0-9 and _");
  const out = new Uint8Array(LIST_ID_LEN);
  out.set(enc.encode(text));
  return out;
}
export function listIdText(bytes) {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return dec.decode(bytes.subarray(0, end));
}
export function reasonBytes(text = "") {
  const raw = enc.encode(String(text));
  if (raw.length > REASON_LEN) throw new Error(`reason must be at most ${REASON_LEN} bytes`);
  const out = new Uint8Array(REASON_LEN);
  out.set(raw);
  return out;
}
export function reasonText(bytes) {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return dec.decode(bytes.subarray(0, end));
}
function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function checkVersion(bytes, layout) {
  return layout.off === 0 || bytes[1] === 1;
}
export function decodeCompliance(data, layout = V1) {
  const bytes = asBytes(data);
  if (bytes.length !== layout.complianceLen || bytes[0] !== COMPLIANCE_TAG || !checkVersion(bytes, layout)) {
    throw new Error("not a compliance config account");
  }
  const lists = [];
  let enabledMask = 0;
  for (let slot = 0; slot < MAX_LISTS; slot++) {
    const o = layout.listsAt + slot * LIST_ENTRY_LEN;
    const empty = bytes[o] === 0;
    const flags = bytes[o + 40];
    const enabled = !empty && (flags & LIST_ENABLED) !== 0;
    if (enabled) enabledMask |= 1 << slot;
    const sourceHash = bytes.slice(o + 53, o + 85);
    lists.push({ slot, empty, id: empty ? "" : listIdText(bytes.subarray(o, o + 8)), updater: empty ? null : encodeBase58Pubkey(bytes.slice(o + 8, o + 40)), enabled, flags, count: view(bytes).getUint32(o + 41, true), updatedAt: Number(view(bytes).getBigInt64(o + 45, true)), sourceHash: sourceHash.some((b) => b !== 0) ? hex(sourceHash) : null });
  }
  return { bump: bytes[1 + layout.off], authority: encodeBase58Pubkey(bytes.slice(2 + layout.off, 34 + layout.off)), lists, enabledMask };
}
export function decodeComplianceHandover(data) {
  const bytes = asBytes(data);
  if (bytes.length !== COMPLIANCE_HANDOVER_LEN || bytes[0] !== COMPLIANCE_HANDOVER_TAG) {
    throw new Error("not a compliance handover account");
  }
  return { bump: bytes[1], proposed: encodeBase58Pubkey(bytes.slice(2, 34)), proposer: encodeBase58Pubkey(bytes.slice(34, 66)), proposedAt: Number(view(bytes).getBigInt64(66, true)) };
}
export function decodeBlocked(data, layout = V1) {
  const bytes = asBytes(data);
  if (bytes.length !== layout.blockedLen || bytes[0] !== BLOCKED_TAG || !checkVersion(bytes, layout)) {
    throw new Error("not a blocked address account");
  }
  const o = layout.off;
  return { bump: bytes[1 + o], mask: bytes[2 + o], wallet: encodeBase58Pubkey(bytes.slice(3 + o, 35 + o)), updatedAt: Number(view(bytes).getBigInt64(35 + o, true)), reason: reasonText(bytes.subarray(43 + o, 75 + o)) };
}
export function isBlocked(mask, enabledMask) {
  return (mask & enabledMask) !== 0;
}
export function flaggingLists(blocked, compliance) {
  if (!blocked || !compliance) return [];
  return compliance.lists.filter((list) => !list.empty && (blocked.mask & 1 << list.slot) !== 0).map((list) => ({ slot: list.slot, id: list.id, enabled: list.enabled }));
}
export function encodeInitCompliance(layout = V1) {
  return Uint8Array.of(layout.opcodes.init);
}
function slotByte(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_LISTS) throw new Error(`list slot must be 0-${MAX_LISTS - 1}`);
  return slot;
}
export function encodeSetList({ slot, id, updater, enabled, layout = V1 }) {
  const out = new Uint8Array(43);
  out[0] = layout.opcodes.setList;
  out[1] = slotByte(slot);
  if (id !== "") out.set(listIdBytes(id), 2);
  out.set(bytes32(updater), 10);
  out[42] = enabled ? LIST_ENABLED : 0;
  return out;
}
export function encodeSetBlocked({ slot, set, wallet, reason = "", layout = V1 }) {
  const out = new Uint8Array(67);
  out[0] = layout.opcodes.setBlocked;
  out[1] = slotByte(slot);
  out[2] = set ? 1 : 0;
  out.set(bytes32(wallet), 3);
  out.set(reason instanceof Uint8Array ? reason : reasonBytes(reason), 35);
  return out;
}
export function encodeProposeComplianceAuthority(proposed, layout = V1) {
  const out = new Uint8Array(33);
  out[0] = layout.opcodes.propose;
  out.set(bytes32(proposed), 1);
  return out;
}
export function encodeAcceptComplianceAuthority(layout = V1) {
  return Uint8Array.of(layout.opcodes.accept);
}
export function encodeCancelComplianceAuthority(layout = V1) {
  return Uint8Array.of(layout.opcodes.cancel);
}
export function encodeSetListSource({ slot, hash, layout = V1 }) {
  const raw = typeof hash === "string" ? Uint8Array.from(hash.match(/../g) ?? [], (h) => parseInt(h, 16)) : hash;
  if (!(raw instanceof Uint8Array) || raw.length !== 32) throw new Error("source hash must be 32 bytes (64 hex characters)");
  const out = new Uint8Array(34);
  out[0] = layout.opcodes.setListSource;
  out[1] = slotByte(slot);
  out.set(raw, 2);
  return out;
}
function ix(web3, programId, keys, data) {
  return new web3.TransactionInstruction({ programId: keyOf(web3, programId), keys, data: typeof Buffer !== "undefined" ? Buffer.from(data) : data });
}
export function buildInitComplianceIx(web3, { feeAuthority, programId = PROGRAM_ID, layout = V1 }) {
  const pid = keyOf(web3, programId);
  return ix(web3, pid, [{ pubkey: feeConfigAddress(pid, web3), isSigner: false, isWritable: false }, { pubkey: keyOf(web3, feeAuthority), isSigner: true, isWritable: true }, { pubkey: complianceAddress(web3, pid), isSigner: false, isWritable: true }, { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false }], encodeInitCompliance(layout));
}
export function buildSetListIx(web3, { authority, slot, id, updater, enabled, programId = PROGRAM_ID, layout = V1 }) {
  return ix(web3, programId, [{ pubkey: complianceAddress(web3, programId), isSigner: false, isWritable: true }, { pubkey: keyOf(web3, authority), isSigner: true, isWritable: false }], encodeSetList({ slot, id, updater: keyOf(web3, updater), enabled, layout }));
}
export function buildSetBlockedIx(web3, { signer, slot, set, wallet, reason = "", programId = PROGRAM_ID, layout = V1 }) {
  return ix(web3, programId, [{ pubkey: complianceAddress(web3, programId), isSigner: false, isWritable: true }, { pubkey: keyOf(web3, signer), isSigner: true, isWritable: true }, { pubkey: blockedAddress(web3, wallet, programId), isSigner: false, isWritable: true }, { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false }], encodeSetBlocked({ slot, set, wallet: keyOf(web3, wallet), reason, layout }));
}
export function buildProposeComplianceAuthorityIx(web3, { authority, proposed, programId = PROGRAM_ID }) {
  const pid = keyOf(web3, programId);
  return ix(web3, pid, [{ pubkey: complianceAddress(web3, pid), isSigner: false, isWritable: false }, { pubkey: keyOf(web3, authority), isSigner: true, isWritable: true }, { pubkey: complianceHandoverAddress(web3, pid), isSigner: false, isWritable: true }, { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false }], encodeProposeComplianceAuthority(keyOf(web3, proposed)));
}
export function buildAcceptComplianceAuthorityIx(web3, { proposed, proposer, programId = PROGRAM_ID }) {
  const pid = keyOf(web3, programId);
  return ix(web3, pid, [{ pubkey: complianceAddress(web3, pid), isSigner: false, isWritable: true }, { pubkey: complianceHandoverAddress(web3, pid), isSigner: false, isWritable: true }, { pubkey: keyOf(web3, proposed), isSigner: true, isWritable: false }, { pubkey: keyOf(web3, proposer), isSigner: false, isWritable: true }], encodeAcceptComplianceAuthority());
}
export function buildCancelComplianceAuthorityIx(web3, { authority, proposer, programId = PROGRAM_ID }) {
  const pid = keyOf(web3, programId);
  const same = keyOf(web3, authority).equals(keyOf(web3, proposer));
  return ix(web3, pid, [{ pubkey: complianceAddress(web3, pid), isSigner: false, isWritable: false }, { pubkey: keyOf(web3, authority), isSigner: true, isWritable: same }, { pubkey: complianceHandoverAddress(web3, pid), isSigner: false, isWritable: true }, { pubkey: keyOf(web3, proposer), isSigner: same, isWritable: true }], encodeCancelComplianceAuthority());
}
export function buildSetListSourceIx(web3, { updater, slot, hash, programId = PROGRAM_ID, layout = V1 }) {
  return ix(web3, programId, [{ pubkey: complianceAddress(web3, programId), isSigner: false, isWritable: true }, { pubkey: keyOf(web3, updater), isSigner: true, isWritable: false }], encodeSetListSource({ slot, hash, layout }));
}
export async function readCompliance(web3, connection, programId = PROGRAM_ID, layout = V1) {
  const pid = keyOf(web3, programId);
  const address = complianceAddress(web3, pid);
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info) return { address: address.toBase58(), exists: false };
  if (!info.owner.equals(pid)) throw new Error(`compliance account ${address.toBase58()} is not owned by the program`);
  return { address: address.toBase58(), exists: true, lamports: info.lamports, ...decodeCompliance(info.data, layout) };
}
export async function readComplianceHandover(web3, connection, programId = PROGRAM_ID) {
  const pid = keyOf(web3, programId);
  const address = complianceHandoverAddress(web3, pid);
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info || !info.owner.equals(pid) || info.data.length === 0) return { address: address.toBase58(), exists: false };
  return { address: address.toBase58(), exists: true, lamports: info.lamports, ...decodeComplianceHandover(info.data) };
}
export async function fetchBlockedAccounts(web3, connection, programId = PROGRAM_ID, layout = V1) {
  const pid = keyOf(web3, programId);
  const accounts = await connection.getProgramAccounts(pid, { commitment: "confirmed", filters: [{ dataSize: layout.blockedLen }, { memcmp: { offset: 0, bytes: BLOCKED_TAG_BASE58 } }] });
  const out = [];
  for (const { pubkey, account } of accounts) {
    try {
      out.push({ address: pubkey.toBase58(), lamports: account.lamports, ...decodeBlocked(account.data, layout) });
    } catch {
    }
  }
  return out.sort((a, b) => a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0);
}
export async function checkBlockedOnChain(web3, connection, wallet, programId = PROGRAM_ID) {
  try {
    if (!connection || typeof connection.getMultipleAccountsInfo !== "function") return { blocked: false, unknown: true };
    const pid = keyOf(web3, programId);
    const [blockedInfo, complianceInfo] = await connection.getMultipleAccountsInfo([blockedAddress(web3, wallet, pid), complianceAddress(web3, pid)], "confirmed");
    if (!blockedInfo || !blockedInfo.owner.equals(pid) || !blockedInfo.data.length) return { blocked: false };
    if (!complianceInfo || !complianceInfo.owner.equals(pid)) return { blocked: false, unknown: true };
    const blocked = decodeBlocked(blockedInfo.data);
    const compliance = decodeCompliance(complianceInfo.data);
    if (!isBlocked(blocked.mask, compliance.enabledMask)) return { blocked: false };
    return { blocked: true, lists: flaggingLists(blocked, compliance).filter((l) => l.enabled).map((l) => l.id) };
  } catch {
    return { blocked: false, unknown: true };
  }
}
export async function frozenCreators(web3, connection, creators, programId = PROGRAM_ID) {
  const frozen = /* @__PURE__ */ new Set();
  const wallets = [...new Set([...creators].map((c) => keyOf(web3, c instanceof Uint8Array ? new web3.PublicKey(c) : c).toBase58()))];
  if (!wallets.length) return { frozen, unknown: false };
  try {
    const pid = keyOf(web3, programId);
    const complianceInfo = (await connection.getMultipleAccountsInfo([complianceAddress(web3, pid)], "confirmed"))[0];
    if (!complianceInfo || !complianceInfo.owner.equals(pid)) return { frozen, unknown: false };
    const { enabledMask } = decodeCompliance(complianceInfo.data);
    for (let i = 0; i < wallets.length; i += 99) {
      const batch = wallets.slice(i, i + 99);
      const infos = await connection.getMultipleAccountsInfo(batch.map((w) => blockedAddress(web3, w, pid)), "confirmed");
      infos.forEach((info, j) => {
        if (!info || !info.owner.equals(pid) || !info.data.length) return;
        if (isBlocked(decodeBlocked(info.data).mask, enabledMask)) frozen.add(batch[j]);
      });
    }
    return { frozen, unknown: false };
  } catch {
    return { frozen: /* @__PURE__ */ new Set(), unknown: true };
  }
}
export async function isCreatorFrozen(web3, connection, creator, programId = PROGRAM_ID) {
  const { frozen } = await frozenCreators(web3, connection, [creator], programId);
  return frozen.size > 0;
}
export function firstFreeSlot(compliance) {
  if (!compliance || !compliance.lists) return null;
  const free = compliance.lists.find((list) => list.slot !== MANUAL_SLOT && list.empty);
  return free ? free.slot : null;
}
export function overrideSigner({ kind, me, actor, updater, authority }) {
  if (me && me === updater) return { signer: me, viaAuthorityActor: false };
  if (actor && actor === updater) return { signer: actor, viaAuthorityActor: actor !== me };
  if (kind !== "block" && actor && actor === authority) return { signer: actor, viaAuthorityActor: actor !== me };
  return null;
}
export function validateNewList(compliance, { id, updater }, web3) {
  const fail = (error) => ({ ok: false, error });
  const name = String(id ?? "").trim();
  if (!compliance || !compliance.exists) return fail("Initialize the compliance config first.");
  if (!validListId(name)) return fail("List id: 1-8 characters of A-Z, 0-9 and _ (for example OFAC_SDN).");
  if (compliance.lists.some((list) => !list.empty && list.id === name)) return fail(`A list called ${name} already exists.`);
  const slot = firstFreeSlot(compliance);
  if (slot == null) return fail(`All ${MAX_LISTS - 1} list slots are in use. Remove an empty list first.`);
  const value = String(updater ?? "").trim();
  let key;
  try {
    key = new web3.PublicKey(value);
  } catch {
    return fail("Updater: not a valid Solana address.");
  }
  if (key.toBase58() !== value) return fail("Updater: not a valid Solana address.");
  if (value === ZERO_KEY) return fail("Updater: the all-zero address cannot sign.");
  if (!web3.PublicKey.isOnCurve(key.toBytes())) return fail("Updater: off-curve (program-derived) address; no wallet can sign for it.");
  return { ok: true, error: null, slot, id: name, updater: value };
}
export function listRows(compliance, { nowUnix = Math.floor(Date.now() / 1e3) } = {}) {
  if (!compliance || !compliance.exists) return [];
  return compliance.lists.filter((list) => !list.empty).map((list) => ({ slot: list.slot, id: list.id, name: list.slot === MANUAL_SLOT ? "Manual override" : list.id, updater: list.updater, enabled: list.enabled, count: list.count, updated: list.updatedAt ? `${new Date(list.updatedAt * 1e3).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC")}` : "never", ageSecs: list.updatedAt ? Math.max(0, nowUnix - list.updatedAt) : null, sourceHash: list.sourceHash, removable: list.slot !== MANUAL_SLOT && list.count === 0 }));
}
