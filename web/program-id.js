import { ACTIVE_NETWORK } from "./network-config.js";
export const PROGRAM_ID = ACTIVE_NETWORK.programId;
const asId = (key) => typeof key === "string" ? key : key && typeof key.toBase58 === "function" ? key.toBase58() : String(key);
export function programRoute(owner) {
  const id = asId(owner);
  if (id === PROGRAM_ID) return Object.freeze({ programId: id });
  return null;
}
export const LEGACY_PROGRAM_IDS = Object.freeze([...ACTIVE_NETWORK.legacy?.programIds ?? []]);
export function isLegacyProgram(owner) {
  return LEGACY_PROGRAM_IDS.includes(asId(owner));
}
export function isMemoDueProgram(owner) {
  return programRoute(owner) !== null;
}
export function createProgramId(override = null) {
  if (override == null || override === "") return PROGRAM_ID;
  const id = asId(override);
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)) throw new Error(`bad program id "${id}"`);
  if (isLegacyProgram(id)) throw new Error(`program ${id} is a legacy MemoDue program: its notes are read only, it takes no new notes`);
  return id;
}
