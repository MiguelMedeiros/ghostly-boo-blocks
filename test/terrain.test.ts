import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AIR, BEDROCK, BLOCKS, WATER } from "../src/blocks.ts";
import { fnv, World } from "../src/world.ts";
import { GROUND_HEX } from "./ground.ts";
import { CELLS, DEFAULT_SEED, SEA_LEVEL, SIZE_X, SIZE_Y, SIZE_Z, cellIndex, generate, hash3, heightAt, spawnPoint } from "../src/terrain.ts";

describe("terrain", () => {
  it("makes the same ground for a seed, pinned: a change here changes every world already built on", () => {
    const cells = generate(DEFAULT_SEED);
    expect(cells.length).toBe(CELLS);
    // Pinned: if this changes, the generator changed, and GENERATOR must be raised with the old one kept.
    expect(createHash("sha256").update(cells).digest("base64url")).toMatchInlineSnapshot(`"WYCNp-p4FNqEJj8KQXow9vOH3YdHLUxtAX5w86s2-Ko"`);
    // Buffer.compare, not toEqual: a deep compare of a million cells takes seconds.
    expect(Buffer.compare(generate(DEFAULT_SEED), cells)).toBe(0);
    // The page shows this as data-ground; test/browser checks Chromium and WebKit make the same.
    expect(new World().groundHash).toBe(fnv(cells));
    expect(fnv(cells).toString(16)).toBe(GROUND_HEX);
  });

  it("makes the same ground for a new world's seed, pinned: mountains at the height cap, snow, a tree at the far edge", () => {
    // New world picks a random seed, so the ground must not change for any seed. 783 has what the default world has
    // not: columns that would rise past the cap (SIZE_Y - 10), a column topped at exactly the snow line, and a tree's
    // patch past the far z edge.
    const cells = generate(783);
    expect(createHash("sha256").update(cells).digest("base64url")).toMatchInlineSnapshot(`"RWKVSBs7Z8qq4lfmzHiK9q-Jpyra0GGv3fjifu24f8c"`);
  });

  it("hashes integers with integer math only", () => {
    expect(hash3(1, 2, 3, 4)).toBe(hash3(1, 2, 3, 4));
    expect(hash3(1, 2, 3, 4)).not.toBe(hash3(1, 2, 3, 5));
    expect(Number.isInteger(hash3(-5, -6, 7, 8))).toBe(true);
  });

  it("has a bedrock floor, ground under the sea level filled with water, and only known blocks", () => {
    const cells = generate(12345);
    for (let z = 0; z < SIZE_Z; z += 7) {
      for (let x = 0; x < SIZE_X; x += 7) {
        expect(cells[cellIndex(x, 0, z)]).toBe(BEDROCK);
        const h = heightAt(12345, x, z);
        expect(h).toBeGreaterThanOrEqual(3);
        expect(h).toBeLessThan(SIZE_Y - 8);
        for (let y = h + 1; y <= SEA_LEVEL; y++) expect(cells[cellIndex(x, y, z)]).toBe(WATER);
      }
    }
    for (const id of new Set(cells)) expect(id === AIR || BLOCKS[id] !== undefined).toBe(true);
  });

  it("starts a person in the middle, standing on something", () => {
    const cells = generate(DEFAULT_SEED);
    const [x, y, z] = spawnPoint(cells);
    expect(x).toBe(SIZE_X / 2 + 0.5);
    expect(cells[cellIndex(Math.floor(x), y - 1, Math.floor(z))]).not.toBe(AIR);
    expect(cells[cellIndex(Math.floor(x), y, Math.floor(z))]).toBe(AIR);
  });

  it("starts a person the step aside they picked, along both x and z", () => {
    const cells = generate(DEFAULT_SEED);
    const [x, , z] = spawnPoint(cells, 3, -2);
    expect([x, z]).toEqual([SIZE_X / 2 + 3.5, SIZE_Z / 2 - 1.5]);
  });

  it("differs from one seed to another", () => {
    expect(generate(1)).not.toEqual(generate(2));
  });
});
