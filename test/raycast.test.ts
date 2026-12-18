/**
 * What Q, E and a click point at: the first block along the ray within reach, and the cell in front of the face the
 * ray entered by (where a placed block goes). Water and air are passed through, and so is the cell the eye is in.
 */
import { describe, expect, it } from "vitest";
import { AIR, LEAVES, STONE, WATER } from "../src/blocks.ts";
import { raycast, REACH } from "../src/raycast.ts";
import type { BlockSource } from "../src/render/mesher.ts";
import { normalize, type Vec3 } from "../src/render/math.ts";

/** A world of air with these blocks in it. */
function worldOf(blocks: [Vec3, number][]): BlockSource {
  const at = new Map(blocks.map(([[x, y, z], block]) => [`${x},${y},${z}`, block]));
  return { get: (x, y, z) => at.get(`${x},${y},${z}`) ?? AIR };
}

describe("raycast", () => {
  it("reaches a block whose face is REACH away, and not one past it", () => {
    expect(REACH).toBe(8);
    // From the middle of cell 0, the near face of cell n is n - 0.5 away.
    const near = raycast(worldOf([[[8, 0, 0], STONE]]), [0.5, 0.5, 0.5], [1, 0, 0]);
    expect(near).toEqual({ cell: [8, 0, 0], before: [7, 0, 0] });
    // Face exactly REACH away.
    expect(raycast(worldOf([[[8, 0, 0], STONE]]), [0, 0.5, 0.5], [1, 0, 0])).toEqual({ cell: [8, 0, 0], before: [7, 0, 0] });
    expect(raycast(worldOf([[[9, 0, 0], STONE]]), [0.5, 0.5, 0.5], [1, 0, 0])).toBeNull();
    expect(raycast(worldOf([[[3, 0, 0], STONE]]), [0.5, 0.5, 0.5], [1, 0, 0], 2)).toBeNull();
    // Off a cell's middle, the distance counts from the eye itself, going either way: the face of cell 1 is 7.2 from
    // x = 9.2 looking back, and 7.8 from x = 0.2 looking forward at cell 8.
    expect(raycast(worldOf([[[1, 0, 0], STONE]]), [9.2, 0.5, 0.5], [-1, 0, 0], 7.5)).toEqual({ cell: [1, 0, 0], before: [2, 0, 0] });
    expect(raycast(worldOf([[[8, 0, 0], STONE]]), [0.2, 0.5, 0.5], [1, 0, 0], 7.5)).toBeNull();
  });

  it("passes through water and air, and stops at leaves (drawn with holes, but solid)", () => {
    const hit = raycast(worldOf([[[2, 0, 0], WATER], [[3, 0, 0], WATER], [[4, 0, 0], LEAVES]]), [0.5, 0.5, 0.5], [1, 0, 0]);
    expect(hit).toEqual({ cell: [4, 0, 0], before: [3, 0, 0] });
  });

  it("passes over a block id this version does not know, as it draws it: as air", () => {
    expect(raycast(worldOf([[[2, 0, 0], 200], [[5, 0, 0], STONE]]), [0.5, 0.5, 0.5], [1, 0, 0])).toEqual({ cell: [5, 0, 0], before: [4, 0, 0] });
  });

  it("does not point at the block the eye is in, but at the next one", () => {
    const hit = raycast(worldOf([[[0, 0, 0], STONE], [[2, 0, 0], STONE]]), [0.5, 0.5, 0.5], [1, 0, 0]);
    expect(hit).toEqual({ cell: [2, 0, 0], before: [1, 0, 0] });
  });

  it("gives the cell in front of the face the ray entered by, along each axis and both ways", () => {
    const block: Vec3 = [5, 5, 5];
    const world = worldOf([[block, STONE]]);
    for (const axis of [0, 1, 2]) {
      for (const sign of [1, -1]) {
        const origin: Vec3 = [5.5, 5.5, 5.5];
        origin[axis] -= sign * 3;
        const dir: Vec3 = [0, 0, 0];
        dir[axis] = sign;
        const before: Vec3 = [5, 5, 5];
        before[axis] -= sign;
        expect(raycast(world, origin, dir), `axis ${axis}, ${sign > 0 ? "+" : "-"}`).toEqual({ cell: block, before });
      }
    }
  });

  it("from an eye exactly on a cell's edge looking back, enters the cell behind at once", () => {
    expect(raycast(worldOf([[[2, 0, 0], STONE]]), [3, 0.5, 0.5], [-1, 0, 0])).toEqual({ cell: [2, 0, 0], before: [3, 0, 0] });
  });

  it("a slanted ray finds the block it crosses first, and the cell before it shares a face with it", () => {
    const world = worldOf([[[3, 2, 0], STONE], [[6, 4, 0], STONE]]);
    const hit = raycast(world, [0.5, 0.5, 0.5], normalize([1, 0.5, 0]))!;
    expect(hit.cell).toEqual([3, 2, 0]);
    expect(hit.before).toEqual([3, 1, 0]);
    const apart = hit.cell.map((v, i) => Math.abs(v - hit.before[i]));
    expect(apart.reduce((a, b) => a + b)).toBe(1);
  });

  it("finds nothing with no direction or a direction that is not a number", () => {
    const world = worldOf([[[2, 0, 0], STONE]]);
    expect(raycast(world, [0.5, 0.5, 0.5], [0, 0, 0])).toBeNull();
    expect(raycast(world, [0.5, 0.5, 0.5], [Number.NaN, 0, 0])).toBeNull();
  });
});
