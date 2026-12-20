/**
 * The frames Boo Blocks sends to the same app on the contact's side (`apps/1` data frames, WISP 1200), and the checks on
 * what arrives: everything from the contact is untrusted, and a frame that fails a check is dropped whole.
 *
 *   hello  {t: "hello", p: 1, v, n?, w: [generator, seed, epoch], h: [256 section hashes], a?: 1}
 *          Sent when both sides have the app open (and again whenever the contact opens it again). Says which world
 *          this side has and a hash of each section's edits. `a: 1` asks the contact to answer with its own hello
 *          (sent after a frame found no room in the channel, to find what did not go).
 *   sec    {t: "sec", w, k: section, e: records}
 *          One section's edits (or part of them), sent for each section whose hash differs from the contact's.
 *   tick   {t: "tick", w, p?: [x, y, z, yaw, pitch], e?: records}
 *          Up to ten a second: where this side's person is, and the edits made since the last tick.
 *
 * See docs/protocol.md. Unknown keys are ignored, so a later version can add some; a later version that changes the
 * meaning of a frame raises `p`.
 */
import type { MiniAppJson } from "./vendor/miniApp.ts";
import { decodePage, decodeSection, RECORDS_PER_FRAME } from "./codec.ts";
import { SECTION_COUNT, type WorldId } from "./world.ts";
import { SIZE_X, SIZE_Y, SIZE_Z } from "./terrain.ts";
import { wrapAngle } from "./render/math.ts";

export const PROTOCOL = 1;
/** A name as shown over the contact's head: at most this many characters. */
export const NAME_CHARS = 32;

export type WorldTag = [number, number, number];
export type Pose = [number, number, number, number, number];

export interface Hello {
  t: "hello";
  p: number;
  v: string;
  n?: string;
  w: WorldTag;
  h: number[];
}
export interface SectionFrame {
  t: "sec";
  w: WorldTag;
  k: number;
  e: string;
}
export interface Tick {
  t: "tick";
  w: WorldTag;
  p?: Pose;
  e?: string;
}

export const tagOf = (id: WorldId): WorldTag => [id.generator, id.seed, id.epoch];
export const idOf = (tag: WorldTag): WorldId => ({ generator: tag[0], seed: tag[1], epoch: tag[2] });

/** What arrived, checked: a hello, a section's edits (as [index in section, stamp]), or a tick (edits as [cell, stamp]). */
export type Incoming =
  | { t: "hello"; protocol: number; version: string; name?: string; world: WorldId; hashes: number[]; ask?: boolean }
  | { t: "sec"; world: WorldId; section: number; edits: [number, number][] }
  | { t: "tick"; world: WorldId; pose?: Pose; edits: [number, number][] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isUint32 = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffff;

function worldOf(v: unknown): WorldId | null {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(isUint32)) return null;
  return idOf(v as WorldTag);
}

/**
 * A name as sent by a contact: NFC, then no character of Unicode's "Other" classes (controls, formatting, a lone
 * surrogate, private use, unassigned), no line or paragraph separator and no blank that is not a space (the Hangul
 * fillers, the Braille blank, the object replacement character), spaces folded, kept to NAME_CHARS (fitName). None
 * when no letter, digit, punctuation or symbol is left: a name nobody could see, so the tag says "your contact" instead.
 */
export function cleanName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const clean = name.normalize("NFC").replace(/[\p{C}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0\u2800\ufffc]/gu, "").replace(/\s+/g, " ").trim();
  return fitName(clean, NAME_CHARS) || undefined;
}

const visible = (text: string) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(text);

/**
 * A cleaned name in at most `max` code points: the name itself when it fits; else the words that fit in max - 1, cut
 * before a space or a hyphen, and "…", so a long name reads as shortened rather than misspelt. When that would keep
 * less than half once the spaces and dashes in front of the "…" are gone (one long word, Chinese or Japanese written
 * without spaces, a run of dashes), it is cut between two characters as
 * the person sees them (Intl.Segmenter's graphemes where the browser has it), never inside a surrogate pair, an
 * accent or a flag. Running it again on its own result changes nothing, so the name is the same on both sides.
 */
function fitName(clean: string, max: number): string {
  const points = [...clean];
  if (points.length <= max) return visible(clean) ? clean : "";
  const room = max - 1;
  let at = room;
  while (at > 0 && points[at] !== " " && points[at] !== "-") at--;
  // Before a word, the spaces and dashes between it and the last word kept go too ("Souza - Team" ends "Souza…").
  let head = at >= room / 2 ? points.slice(0, at).join("").replace(/[\s\p{Pd}]+$/u, "") : "";
  // Half is checked after that trim, which can leave far less ("Ana -------- Word") or nothing to see (a run of
  // dashes): then the cut goes between two characters instead.
  if ([...head].length < room / 2 || !visible(head)) {
    head = "";
    let used = 0;
    const segments: Iterable<string> = typeof Intl.Segmenter === "function" ? graphemes(clean) : points;
    for (const segment of segments) {
      used += [...segment].length;
      if (used > room) break;
      head += segment;
    }
    // One character carrying more marks than fit: cut by code points rather than drop the name.
    if (!head) head = points.slice(0, room).join("");
    head = head.trimEnd();
  }
  return visible(head) ? `${head}\u2026` : "";
}

/** A text's graphemes one at a time, so a cut that stops early never segments the rest of a very long name. */
function* graphemes(text: string): Generator<string> {
  for (const s of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) yield s.segment;
}

function poseOf(v: unknown): Pose | null {
  if (!Array.isArray(v) || v.length !== 5 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const [x, y, z, yaw, pitch] = v as Pose;
  const margin = 4;
  if (x < -margin || z < -margin || x > SIZE_X + margin || z > SIZE_Z + margin || y < -margin || y > SIZE_Y + 32) return null;
  if (Math.abs(pitch) > 2) return null;
  // Whole turns face the same way: Boo Blocks 1.0.1 and earlier sent the yaw as it added up, past any bound.
  return [x, y, z, wrapAngle(yaw), pitch];
}

/** A frame from the contact, checked; null for anything malformed. */
export function parseFrame(data: MiniAppJson): Incoming | null {
  if (!isObject(data)) return null;
  if (data.t === "hello") {
    const world = worldOf(data.w);
    if (!Number.isInteger(data.p) || (data.p as number) < 1 || typeof data.v !== "string" || data.v.length > 64 || !world) return null;
    if (!Array.isArray(data.h) || data.h.length !== SECTION_COUNT || !data.h.every((n) => Number.isInteger(n) && (n as number) >= -0x80000000 && (n as number) <= 0x7fffffff)) return null;
    const name = cleanName(data.n);
    return { t: "hello", protocol: data.p as number, version: data.v, ...(name ? { name } : {}), world, hashes: data.h as number[], ...(data.a === 1 ? { ask: true } : {}) };
  }
  if (data.t === "sec") {
    const world = worldOf(data.w);
    if (!world || !Number.isInteger(data.k) || (data.k as number) < 0 || (data.k as number) >= SECTION_COUNT || typeof data.e !== "string") return null;
    const edits = decodeSection(data.e);
    return edits ? { t: "sec", world, section: data.k as number, edits } : null;
  }
  if (data.t === "tick") {
    const world = worldOf(data.w);
    if (!world) return null;
    let pose: Pose | undefined;
    if (data.p !== undefined) {
      const p = poseOf(data.p);
      if (!p) return null;
      pose = p;
    }
    let edits: [number, number][] = [];
    if (data.e !== undefined) {
      if (typeof data.e !== "string") return null;
      const decoded = decodePage(data.e);
      if (!decoded || decoded.length > RECORDS_PER_FRAME) return null;
      edits = decoded;
    }
    return { t: "tick", world, ...(pose ? { pose } : {}), edits };
  }
  return null;
}
