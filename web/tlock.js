import { MAX_CIPHERTEXT } from "./codec.js";
import { decryptNote, encryptNote } from "./crypto.js";
import { isMarkedIv, openFormat2Inner } from "./sealed-format.js";
export const QUICKNET_URL = "https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
export const QUICKNET_HASH = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
export const QUICKNET_PUBLIC_KEY = "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a";
export const QUICKNET_PERIOD = 3;
export const QUICKNET_GENESIS = 1692803367;
export const QUICKNET_SCHEME = "bls-unchained-g1-rfc9380";
export const QUICKNET_BEACON_ID = "quicknet";
const AGE_MAGIC = "age-encryption.org/v1\n";
const ARMOR_HEADER = "-----BEGIN AGE ENCRYPTED FILE-----";
const ARMOR_FOOTER = "-----END AGE ENCRYPTED FILE-----";
let libPromise;
let clientPromise;
function loadLib() {
  if (!libPromise) {
    libPromise = (async () => {
      if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
        return import("./tlock-lib.js");
      }
      const [tlock, drand] = await Promise.all([import("tlock-js"), import("drand-client")]);
      return { timelockEncrypt: tlock.timelockEncrypt, timelockDecrypt: tlock.timelockDecrypt, HttpCachingChain: tlock.HttpCachingChain, HttpChainClient: tlock.HttpChainClient, Buffer: tlock.Buffer, defaultChainOptions: drand.defaultChainOptions };
    })();
  }
  return libPromise;
}
async function quiet(fn) {
  const original = console.log;
  console.log = (...args) => {
    if (typeof args[0] === "string" && args[0].startsWith("beacon received:")) return;
    original.apply(console, args);
  };
  try {
    return await fn();
  } finally {
    console.log = original;
  }
}
function quicknetClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const { HttpCachingChain, HttpChainClient, defaultChainOptions } = await loadLib();
      const opts = { ...defaultChainOptions, chainVerificationParams: { chainHash: QUICKNET_HASH, publicKey: QUICKNET_PUBLIC_KEY } };
      const chain = new HttpCachingChain(QUICKNET_URL, opts);
      return new HttpChainClient(chain, opts, {});
    })();
  }
  return clientPromise;
}
export async function assertQuicknetInfo(info = null) {
  const resolved = info ?? await (await quicknetClient()).chain().info();
  if (resolved.hash !== QUICKNET_HASH || resolved.public_key !== QUICKNET_PUBLIC_KEY || resolved.period !== QUICKNET_PERIOD || resolved.genesis_time !== QUICKNET_GENESIS || resolved.schemeID !== QUICKNET_SCHEME || resolved.metadata?.beaconID !== QUICKNET_BEACON_ID) {
    throw new Error("The time-lock network info did not match the pinned parameters");
  }
  return resolved;
}
export function roundForRevealUnix(revealUnix) {
  if (!Number.isSafeInteger(revealUnix)) {
    throw new Error("reveal time must be a unix second");
  }
  if (revealUnix < QUICKNET_GENESIS) {
    throw new Error("reveal time is before quicknet genesis");
  }
  const delta = revealUnix - QUICKNET_GENESIS;
  const periods = Math.floor((delta + QUICKNET_PERIOD - 1) / QUICKNET_PERIOD);
  const round = periods + 1;
  if (!Number.isSafeInteger(round) || round < 1) {
    throw new Error("round is out of range");
  }
  return round;
}
export function roundPublicationUnix(round) {
  if (!Number.isSafeInteger(round) || round < 1) {
    throw new Error("bad round");
  }
  return QUICKNET_GENESIS + (round - 1) * QUICKNET_PERIOD;
}
function latin1ToBytes(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 255;
  return out;
}
function bytesToLatin1(bytes) {
  let out = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}
function armorToBytes(armor) {
  const trimmed = armor.trim();
  if (!trimmed.startsWith(ARMOR_HEADER) || !trimmed.endsWith(ARMOR_FOOTER)) {
    throw new Error("tlock armor is not an age file");
  }
  const body = trimmed.slice(ARMOR_HEADER.length, trimmed.length - ARMOR_FOOTER.length);
  const b64 = body.replace(/\s+/g, "");
  return latin1ToBytes(atob(b64));
}
export function readTlockMeta(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < AGE_MAGIC.length) {
    throw new Error("not a tlock ciphertext");
  }
  const head = bytesToLatin1(bytes.subarray(0, Math.min(bytes.length, 512)));
  if (!head.startsWith(AGE_MAGIC)) {
    throw new Error("not a tlock ciphertext");
  }
  const match = head.match(/-> tlock (\d+) ([0-9a-f]{64})\n/);
  if (!match) throw new Error("missing tlock stanza");
  const round = Number(match[1]);
  if (!Number.isSafeInteger(round) || String(round) !== match[1]) {
    throw new Error("bad tlock round");
  }
  const published = roundPublicationUnix(round);
  return { round, chainHash: match[2], published };
}
export async function fetchQuicknetSignature(round) {
  if (!Number.isSafeInteger(round) || round < 1) {
    throw new Error("bad quicknet round");
  }
  await assertQuicknetInfo();
  const client = await quicknetClient();
  const beacon = await client.get(round);
  if (beacon.round !== round) {
    throw new Error("quicknet beacon round mismatch");
  }
  const hex = beacon.signature;
  if (typeof hex !== "string" || !/^[0-9a-fA-F]{96}$/.test(hex)) {
    throw new Error("quicknet signature is not 48 bytes");
  }
  const out = new Uint8Array(48);
  for (let i = 0; i < 48; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
export async function sealNote(plaintext, rawKey, revealUnix, opts = {}) {
  const round = roundForRevealUnix(revealUnix);
  const unlockUnix = roundPublicationUnix(round);
  if (unlockUnix < revealUnix || unlockUnix - revealUnix >= QUICKNET_PERIOD) {
    throw new Error("round mapping failed");
  }
  const { iv, ciphertext: aes } = opts.iv ? await encryptNote(plaintext, rawKey, opts.iv) : await encryptNote(plaintext, rawKey);
  const lib = await loadLib();
  const client = await quicknetClient();
  await assertQuicknetInfo();
  const armored = await lib.timelockEncrypt(round, lib.Buffer.from(aes), client);
  const ciphertext = armorToBytes(armored);
  const meta = readTlockMeta(ciphertext);
  if (meta.round !== round || meta.chainHash !== QUICKNET_HASH || meta.published !== unlockUnix) {
    throw new Error("tlock ciphertext does not match quicknet");
  }
  if (ciphertext.length < 16 || ciphertext.length > MAX_CIPHERTEXT) {
    throw new Error("time-lock ciphertext is too large");
  }
  return { iv, ciphertext, round, unlockUnix };
}
export async function decryptHybridDetailed(ciphertext, rawKey, iv, { note = null } = {}) {
  const aes = await openTimeLock(ciphertext);
  if (isMarkedIv(iv)) {
    const { text, ...sealed } = await openFormat2Inner({ aes, key: rawKey, iv, note });
    return { plaintext: text, sealed };
  }
  return { plaintext: await decryptNote(aes, rawKey, iv), sealed: null };
}
async function openTimeLock(ciphertext) {
  const meta = readTlockMeta(ciphertext);
  if (meta.chainHash !== QUICKNET_HASH) {
    throw new Error("Refusing a time-lock ciphertext for a different time-lock chain");
  }
  if (Date.now() < meta.published * 1e3) {
    throw new Error(`too early to decrypt the ciphertext - decryptable at round ${meta.round}`);
  }
  const lib = await loadLib();
  const client = await quicknetClient();
  await assertQuicknetInfo();
  const opened = await quiet(() => lib.timelockDecrypt(bytesToLatin1(ciphertext), client));
  return opened instanceof Uint8Array ? new Uint8Array(opened) : latin1ToBytes(String(opened));
}
export async function decryptHybrid(ciphertext, rawKey, iv, opts = {}) {
  return (await decryptHybridDetailed(ciphertext, rawKey, iv, opts)).plaintext;
}
export async function openHybridNote({ ciphertext, iv, rawKey, revealUnix, nowUnix, note = null }) {
  if (!Number.isFinite(revealUnix) || !Number.isFinite(nowUnix)) {
    throw new Error("clock must be a finite unix second");
  }
  const meta = readTlockMeta(ciphertext);
  if (meta.chainHash !== QUICKNET_HASH) {
    throw new Error("Refusing a time-lock ciphertext for a different time-lock chain");
  }
  if (meta.published < revealUnix) {
    throw new Error("tlock round opens before the published reveal time");
  }
  const openAt = Math.max(revealUnix, meta.published);
  if (nowUnix < openAt) {
    return { status: "sealed", secondsRemaining: openAt - nowUnix, round: meta.round, openAt };
  }
  const { plaintext, sealed } = await decryptHybridDetailed(ciphertext, rawKey, iv, { note });
  return { status: "revealed", plaintext, round: meta.round, openAt, ...sealed ? { sealed } : {} };
}
