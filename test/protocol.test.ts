import { describe, expect, it } from "vitest";
import { encodePage, encodeSection, RECORDS_PER_FRAME } from "../src/codec.ts";
import { cleanName, NAME_CHARS, parseFrame } from "../src/protocol.ts";
import { SIZE_X, SIZE_Y, SIZE_Z } from "../src/terrain.ts";
import { SECTION_COUNT, stampOf } from "../src/world.ts";

const w = [1, 27404, 0];
const h = Array(SECTION_COUNT).fill(0);

describe("protocol", () => {
  it("reads the three frames", () => {
    expect(parseFrame({ t: "hello", p: 1, v: "0.1.0", n: "Ana", w, h })).toEqual({ t: "hello", protocol: 1, version: "0.1.0", name: "Ana", world: { generator: 1, seed: 27404, epoch: 0 }, hashes: h });
    expect(parseFrame({ t: "sec", w, k: 3, e: encodeSection([[5, stampOf(2, 9)]]) })).toMatchObject({ t: "sec", section: 3, edits: [[5, stampOf(2, 9)]] });
    expect(parseFrame({ t: "tick", w, p: [1, 2, 3, 0.5, -0.2], e: encodePage([[70, stampOf(4, 1)]]) })).toMatchObject({ t: "tick", pose: [1, 2, 3, 0.5, -0.2], edits: [[70, stampOf(4, 1)]] });
    expect(parseFrame({ t: "tick", w, extra: true })).toMatchObject({ t: "tick", edits: [] });
  });

  it("reads a yaw of any number of whole turns as the same direction", () => {
    const frame = parseFrame({ t: "tick", w, p: [1, 2, 3, -200 * 2 * Math.PI - 0.5, 0.25], e: encodePage([[70, stampOf(4, 1)]]) });
    expect(frame).toMatchObject({ t: "tick", edits: [[70, stampOf(4, 1)]] });
    const pose = (frame as { pose: number[] }).pose;
    expect(pose.slice(0, 3)).toEqual([1, 2, 3]);
    expect(pose[3]).toBeCloseTo(-0.5, 9);
    expect(pose[4]).toBe(0.25);
  });

  it("drops what a hostile or broken contact might send", () => {
    const bad: unknown[] = [
      null, 5, "hello", [], { t: "nope" },
      { t: "hello", p: 1, v: "0.1.0", w, h: h.slice(1) },
      { t: "hello", p: 0, v: "0.1.0", w, h },
      { t: "hello", p: 1, v: "x".repeat(65), w, h },
      { t: "hello", p: 1, v: "0.1.0", w: [1, -1, 0], h },
      { t: "hello", p: 1, v: "0.1.0", w, h: [...h.slice(1), 1.5] },
      { t: "sec", w, k: SECTION_COUNT, e: "" },
      { t: "sec", w, k: 0, e: "!!!!" },
      { t: "sec", w, k: 0, e: 7 },
      { t: "tick", w, p: [1, 2, 3, 4] },
      { t: "tick", w, p: [1, 2, 3, 4, Number.NaN] },
      { t: "tick", w, p: [1e9, 2, 3, 0, 0] },
      { t: "tick", w, e: "abc" },
      { t: "tick", w: [1, 2] },
      { t: "hello", p: 1, v: "0.1.0", w: [...w, 0], h },
      { t: "hello", p: 1, v: "0.1.0", w, h: [...h, 0] },
      { t: "sec", w: [1, 2], k: 0, e: "" },
      { t: "tick", w, e: 7 },
      { t: "tick", w, p: [1, 2, 3, 0, 0, 0] },
      { t: "tick", w, e: encodePage(Array.from({ length: RECORDS_PER_FRAME + 1 }, (_, i): [number, number] => [i, stampOf(1, 1)])) },
    ];
    for (const frame of bad) expect(parseFrame(frame as never)).toBeNull();
  });

  it("takes frames at the very edge of every bound, so no honest contact is dropped", () => {
    // The largest seed and epoch a world can have (a seed is any 32-bit number), the longest version, both ends of a hash.
    const top = [1, 0xffffffff, 0xffffffff];
    const hashes = [0x7fffffff, -0x80000000, ...h.slice(2)];
    expect(parseFrame({ t: "hello", p: 1, v: "x".repeat(64), w: top, h: hashes })).toMatchObject({ world: { generator: 1, seed: 0xffffffff, epoch: 0xffffffff }, hashes });
    // The first and the last section.
    for (const k of [0, SECTION_COUNT - 1]) expect(parseFrame({ t: "sec", w, k, e: encodeSection([[0, stampOf(1, 9)]]) })).toMatchObject({ section: k });
    // A tick as full as this side sends one.
    const full = Array.from({ length: RECORDS_PER_FRAME }, (_, i): [number, number] => [i, stampOf(i + 1, 3)]);
    expect((parseFrame({ t: "tick", w, e: encodePage(full) }) as { edits: unknown[] }).edits).toHaveLength(RECORDS_PER_FRAME);
    // A contact at a corner just outside the ground, high over the top, looking straight up or down: its tick and the
    // edits in it are taken.
    for (const p of [[-3.9, 70, -3.9, 0, 1.57], [SIZE_X + 3.9, -3.9, SIZE_Z + 3.9, 0, -1.57], [64, SIZE_Y + 31, 64, 0, 0]]) {
      expect(parseFrame({ t: "tick", w, p, e: encodePage([[70, stampOf(4, 1)]]) }), `pose ${p}`).toMatchObject({ pose: p, edits: [[70, stampOf(4, 1)]] });
    }
  });

  it("cleans a contact's name", () => {
    expect(cleanName("  Ana‮ \n Maria\u0000 ")).toBe("Ana Maria");
    expect(cleanName("x".repeat(40))).toBe(`${"x".repeat(31)}…`);
    expect(cleanName("​")).toBeUndefined();
    expect(cleanName(42)).toBeUndefined();
    // Combining marks alone draw nothing.
    expect(cleanName("́̈")).toBeUndefined();
  });

  it("takes a name of blank-looking characters as no name, so the tag says your contact", () => {
    // Hangul fillers, the Braille blank, the object replacement character, private use, a lone surrogate: nothing to see.
    for (const blank of ["\u3164", "\u115f\u1160", "\uffa0", "\u2800\u2800", "\ufffc", "\ue000", "\ud800"]) expect(cleanName(blank)).toBeUndefined();
    expect(cleanName("Ana\u3164Maria")).toBe("AnaMaria");
    expect(cleanName("Ana \u2800")).toBe("Ana");
    expect(cleanName("👻 Boo")).toBe("👻 Boo");
  });

  it("cuts a long name before a word and ends it with \"…\", inside the 32", () => {
    // 33 code points: "Bartholomew Montgomery-Fitzgeral" read like a typo; the words that fit in 31, then "…".
    expect(cleanName("Bartholomew Montgomery-Fitzgerald")).toBe("Bartholomew Montgomery…");
    expect(parseFrame({ t: "hello", p: 1, v: "1.2.0", n: "Bartholomew Montgomery-Fitzgerald", w, h })).toMatchObject({ name: "Bartholomew Montgomery…" });
    expect(cleanName("Maria Eduarda dos Santos Oliveira Lima")).toBe("Maria Eduarda dos Santos…");
    // Right-to-left names with spaces are cut at a word the same way.
    expect(cleanName(Array.from({ length: 8 }, () => "محمد").join(" "))).toBe(`${Array.from({ length: 6 }, () => "محمد").join(" ")}…`);
    // A name of 32 or fewer stays whole, with no "…".
    const full = "Ana Maria Silva Souza Lima Costa";
    expect([...full]).toHaveLength(NAME_CHARS);
    expect(cleanName(full)).toBe(full);
    expect(cleanName(`${"x".repeat(31)} b`)).toBe(`${"x".repeat(31)}…`);
    // The spaces and dashes before the word cut go too, so no "-" or "–" is left in front of the "…".
    expect(cleanName("Maria Fernanda Souza - Engenharia")).toBe("Maria Fernanda Souza…");
    expect(cleanName("Maria Fernanda Souza – Engenharia")).toBe("Maria Fernanda Souza…");
    expect(cleanName("Jean-Pierre Fernandes--Albuquerque")).toBe("Jean-Pierre Fernandes…");
    expect(cleanName("Ana Souza Lima Costa -- Desenvolvimento")).toBe("Ana Souza Lima Costa…");
    // Half is counted after those go: a run of dashes leaves nothing, a short word and dashes too little, so the
    // name is cut between characters instead (never dropped to "your contact", never just "Ana…").
    expect(cleanName(`${"-".repeat(20)} ${"x".repeat(30)}`)).toBe(`${"-".repeat(20)} ${"x".repeat(10)}…`);
    expect(cleanName(`Ana ${"-".repeat(14)} ${"z".repeat(20)}`)).toBe(`Ana ${"-".repeat(14)} ${"z".repeat(12)}…`);
  });

  it("segments only the start of a very long name with no space to cut at", () => {
    const Real = Intl.Segmenter;
    let read = 0;
    class Counting {
      segment(text: string): Iterable<Intl.SegmentData> {
        const all = new Real(undefined, { granularity: "grapheme" }).segment(text);
        return {
          *[Symbol.iterator]() {
            for (const s of all) {
              read++;
              yield s;
            }
          },
        };
      }
    }
    try {
      (Intl as { Segmenter?: unknown }).Segmenter = Counting;
      expect(cleanName("王".repeat(100_000))).toBe(`${"王".repeat(31)}…`);
    } finally {
      (Intl as { Segmenter?: unknown }).Segmenter = Real;
    }
    expect(read).toBeLessThanOrEqual(NAME_CHARS);
  });

  it("cuts a name with no space to keep between two characters as one sees them", () => {
    // Chinese or Japanese written without spaces, or one very long word: cut at the limit, "…" in it.
    expect(cleanName("王".repeat(40))).toBe(`${"王".repeat(31)}…`);
    // A first word shorter than half the room is not all that is kept.
    expect(cleanName(`Al ${"b".repeat(40)}`)).toBe(`Al ${"b".repeat(28)}…`);
    // An emoji's surrogate pair, a flag, a skin tone and a letter with an accent no precomposed form has stay whole.
    expect(cleanName(`a${"😀".repeat(40)}`)).toBe(`a${"😀".repeat(30)}…`);
    expect(cleanName("🇧🇷".repeat(20))).toBe(`${"🇧🇷".repeat(15)}…`);
    expect(cleanName("👍🏽".repeat(20))).toBe(`${"👍🏽".repeat(15)}…`);
    expect(cleanName("q\u0307".repeat(20))).toBe(`${"q\u0307".repeat(15)}…`);
  });

  it("without Intl.Segmenter still cuts between code points, never inside a surrogate pair", () => {
    const segmenter = Intl.Segmenter;
    try {
      (Intl as { Segmenter?: unknown }).Segmenter = undefined;
      expect(cleanName(`a${"😀".repeat(40)}`)).toBe(`a${"😀".repeat(30)}…`);
      expect(cleanName("王".repeat(40))).toBe(`${"王".repeat(31)}…`);
    } finally {
      (Intl as { Segmenter?: unknown }).Segmenter = segmenter;
    }
  });

  it("gives back a cut name unchanged, so both sides show the same, and never more than 32", () => {
    const names = ["Bartholomew Montgomery-Fitzgerald", "王".repeat(40), "🇧🇷".repeat(20), `a${"😀".repeat(40)}`, "a\u0301".repeat(40), "word ".repeat(20), "x-".repeat(30), "Maria Fernanda Souza - Engenharia", `${"-".repeat(20)} ${"x".repeat(30)}`, `Ana ${"-".repeat(14)} ${"z".repeat(20)}`];
    for (const name of names) {
      const once = cleanName(name)!;
      expect(cleanName(once), name).toBe(once);
      expect([...once].length, name).toBeLessThanOrEqual(NAME_CHARS);
      expect(once.endsWith("…"), name).toBe(true);
    }
  });
});
