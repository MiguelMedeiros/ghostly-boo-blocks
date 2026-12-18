/**
 * The kinds of block: their ids, which go in storage and on the wire, and what the picture and the hotbar make of
 * them.
 */
import { describe, expect, it } from "vitest";
import { AIR, BEDROCK, BLOCKS, GLASS, LANTERN, LEAVES, PALETTE, STONE } from "../src/blocks.ts";
import type { BlockSource } from "../src/render/mesher.ts";
import { FLOATS_PER_VERTEX, meshSection } from "../src/render/mesher.ts";

/** A world of air with these blocks in section 0. */
const worldOf = (blocks: [number, number, number, number][]): BlockSource => ({
  get: (x, y, z) => blocks.find(([bx, by, bz]) => bx === x && by === y && bz === z)?.[3] ?? AIR,
});
const quads = (world: BlockSource): number => meshSection(world, 0).solid.indices.length / 6;

describe("blocks", () => {
  it("keep their ids: a world stored or sent by one Boo Blocks shows the same blocks in another", () => {
    const ids = Object.fromEntries(BLOCKS.flatMap((kind) => (kind ? [[kind.key, kind.id]] : [])));
    expect(ids).toEqual({
      grass: 1, dirt: 2, stone: 3, cobble: 4, sand: 5, log: 6, planks: 7, leaves: 8,
      glass: 9, brick: 10, snow: 11, water: 12, lantern: 13, clay: 14, bedrock: 15,
    });
  });

  it("show what is behind glass and leaves", () => {
    for (const block of [GLASS, LEAVES]) {
      // A stone and, against its +x face, a see-through block: the stone keeps all 6 faces, the other block loses the
      // face it turns to the stone.
      expect(quads(worldOf([[1, 1, 1, STONE], [2, 1, 1, block]])), String(block)).toBe(6 + 5);
    }
    expect(quads(worldOf([[1, 1, 1, STONE], [2, 1, 1, STONE]]))).toBe(5 + 5);
  });

  it("draw a lantern at full brightness on every face, in a corner too", () => {
    const { vertices } = meshSection(worldOf([[1, 1, 1, LANTERN], [2, 1, 1, STONE], [1, 2, 1, STONE], [1, 1, 2, STONE]]), 0).solid;
    // Each face is 4 vertices in a row; the lantern's are the ones with every corner on the lantern's cell.
    const lantern: number[] = [];
    for (let at = 0; at < vertices.length; at += 4 * FLOATS_PER_VERTEX) {
      const corners = [0, 1, 2, 3].map((c) => [...vertices.slice(at + c * FLOATS_PER_VERTEX, at + (c + 1) * FLOATS_PER_VERTEX)]);
      if (corners.every(([x, y, z]) => x >= 1 && x <= 2 && y >= 1 && y <= 2 && z >= 1 && z <= 2)) lantern.push(...corners.map((c) => c[5]));
    }
    // The three faces the stones do not hide.
    expect(lantern.length).toBe(3 * 4);
    expect(lantern.every((light) => light === 1)).toBe(true);
  });

  it("put every block a person may place in the hotbar, once, and not bedrock", () => {
    const placeable = BLOCKS.flatMap((kind) => (kind && kind.id !== BEDROCK ? [kind.id] : [])).sort((a, b) => a - b);
    expect([...PALETTE].sort((a, b) => a - b)).toEqual(placeable);
  });
});
