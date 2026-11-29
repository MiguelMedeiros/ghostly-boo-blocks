import { describe, expect, it } from "vitest";
import { AIR, BRICK, STONE, WATER } from "../src/blocks.ts";
import { Player } from "../src/player.ts";
import { raycast } from "../src/raycast.ts";
import { forward, project, multiply, perspective, view } from "../src/render/math.ts";
import type { BlockSource } from "../src/render/mesher.ts";
import { FLOATS_PER_VERTEX, ghostMesh, meshSection } from "../src/render/mesher.ts";
import { FOV, ghostInView } from "../src/render/renderer.ts";
import { drawAtlas } from "../src/render/atlas.ts";
import { World } from "../src/world.ts";

/** A flat floor of stone at y = 9 (its top at y = 10), and a wall at x = 20. */
const flat: BlockSource = { get: (x, y) => (y < 10 || (x === 20 && y < 14) ? STONE : AIR) };
const idle = { forward: 0, strafe: 0, jump: false, down: false };

describe("the person", () => {
  it("falls to the ground and stands on it", () => {
    const p = new Player([10.5, 20, 10.5]);
    p.update(flat, idle, 2);
    expect(p.y).toBeCloseTo(10, 5);
    expect(p.onGround).toBe(true);
  });

  it("jumps a little over one block high", () => {
    const p = new Player([10.5, 10, 10.5]);
    p.update(flat, idle, 0.1);
    let top = p.y;
    p.update(flat, { ...idle, jump: true }, 0.02);
    for (let i = 0; i < 60; i++) {
      p.update(flat, idle, 0.02);
      top = Math.max(top, p.y);
    }
    expect(top - 10).toBeGreaterThan(1.1);
    expect(top - 10).toBeLessThan(1.6);
  });

  it("walks forward (-z at yaw 0) and stops at a wall", () => {
    const p = new Player([10.5, 10, 10.5]);
    p.update(flat, { ...idle, forward: 1 }, 1);
    expect(p.z).toBeLessThan(8);
    expect(p.x).toBeCloseTo(10.5, 3);
    p.yaw = -Math.PI / 2;
    p.update(flat, { ...idle, forward: 1 }, 5);
    expect(p.x).toBeLessThan(20 - 0.3 + 1e-3);
    expect(p.x).toBeGreaterThan(19.5);
  });

  it("flies up and down when flying", () => {
    const p = new Player([10.5, 10, 10.5]);
    p.flying = true;
    p.update(flat, { ...idle, jump: true }, 1);
    expect(p.y).toBeGreaterThan(15);
    p.update(flat, { ...idle, down: true }, 5);
    expect(p.y).toBeCloseTo(10, 3);
  });

  /** A sea for x < 20 (its floor's top at y = 20, water up to y = 21), and a shore at x >= 20 `shore` blocks above it. */
  const sea = (shore: number): BlockSource => ({ get: (x, y) => (x < 20 ? (y < 20 ? STONE : y < 21 ? WATER : AIR) : y < 21 + shore - 1 ? STONE : AIR) });

  it("swims out of the sea onto a shore one block up, at any frame rate", () => {
    for (const fps of [10, 30, 60, 144, 240]) {
      const p = new Player([15.5, 21, 10.5]);
      p.yaw = -Math.PI / 2;
      for (let i = 0; i < fps * 5; i++) p.update(sea(1), { ...idle, forward: 1, jump: true }, 1 / fps);
      p.update(sea(1), idle, 1);
      expect(p.x, `${fps} fps`).toBeGreaterThan(21);
      expect(p.y, `${fps} fps`).toBeCloseTo(21, 5);
    }
  });

  it("does not climb a shore two blocks above the water, nor faster up a wall under it", () => {
    const p = new Player([15.5, 21, 10.5]);
    p.yaw = -Math.PI / 2;
    for (let i = 0; i < 300; i++) p.update(sea(2), { ...idle, forward: 1, jump: true }, 1 / 60);
    expect(p.x).toBeLessThan(20);
    const deep: BlockSource = { get: (x, y) => (y < 10 || x >= 20 ? STONE : y < 21 ? WATER : AIR) };
    const diver = new Player([19.5, 10, 10.5]);
    diver.yaw = -Math.PI / 2;
    let fastest = 0;
    for (let i = 0; i < 120; i++) {
      const y = diver.y;
      diver.update(deep, { ...idle, forward: 1, jump: true }, 1 / 60);
      if (diver.y < 18) fastest = Math.max(fastest, (diver.y - y) * 60);
    }
    expect(fastest).toBeGreaterThan(2);
    expect(fastest).toBeLessThanOrEqual(2.4 + 1e-6);
  });

  it("rises out of a block placed on it", () => {
    const world = new World();
    const p = new Player([10.5, 30, 10.5]);
    world.edit(10, 30, 10, BRICK);
    world.edit(10, 31, 10, BRICK);
    p.unstick(world);
    expect(p.y).toBe(32);
  });
});

describe("pointing", () => {
  it("hits the first block along the ray, with the cell before it", () => {
    const hit = raycast(flat, [10.5, 11.6, 10.5], forward(0, -Math.PI / 2 + 0.01))!;
    expect(hit.cell).toEqual([10, 9, 10]);
    expect(hit.before).toEqual([10, 10, 10]);
    const wall = raycast(flat, [15.5, 11.5, 10.5], [1, 0, 0])!;
    expect(wall.cell).toEqual([20, 11, 10]);
    expect(wall.before).toEqual([19, 11, 10]);
    expect(raycast(flat, [15.5, 11.5, 10.5], [-1, 0, 0])).toBeNull();
  });

  it("projects what is ahead to the middle of the screen", () => {
    const vp = multiply(perspective(1.2, 1.5, 0.1, 100), view([0, 0, 0], 0, 0));
    const [x, y] = project(vp, [0, 0, -5], 300, 200)!;
    expect(x).toBeCloseTo(150, 3);
    expect(y).toBeCloseTo(100, 3);
    expect(project(vp, [0, 0, 5], 300, 200)).toBeNull();
  });

  it("sees a ghost ahead, at the edge and far off, and not one behind, beside or past the far plane", () => {
    const vp = multiply(perspective(FOV, 1.5, 0.05, 160), view([0, 1.6, 0], 0, 0));
    const at = (x: number, y: number, z: number) => ({ at: [x, y, z] as [number, number, number], yaw: 0.7, tint: [1, 1, 1] as [number, number, number] });
    expect(ghostInView(vp, at(0, 0, -8))).toBe(true);
    expect(ghostInView(vp, at(0, 0, -150))).toBe(true);
    // Its middle just past the right edge: its side shows still.
    const edge = Math.tan(FOV / 2) * 1.5 * 8;
    expect(ghostInView(vp, at(edge + 0.5, 0.8, -8))).toBe(true);
    expect(ghostInView(vp, at(0, 0, 8))).toBe(false);
    expect(ghostInView(vp, at(edge + 2, 0.8, -8))).toBe(false);
    expect(ghostInView(vp, at(0, 0, -170))).toBe(false);
    // Under the feet of a camera looking up.
    expect(ghostInView(multiply(perspective(FOV, 1.5, 0.05, 160), view([0, 1.6, 0], 0, 1.4)), at(0, -4, -1))).toBe(false);
  });

  it("the ghost's mesh fits in the ball ghostInView tests, at any yaw", () => {
    const { vertices } = ghostMesh(0, 0);
    for (let i = 0; i < vertices.length; i += FLOATS_PER_VERTEX) {
      expect(Math.hypot(vertices[i], vertices[i + 1] - 0.8, vertices[i + 2])).toBeLessThanOrEqual(1);
    }
  });
});

describe("drawing", () => {
  it("draws the same atlas every time", () => {
    expect(drawAtlas()).toEqual(drawAtlas());
  });

  it("meshes only the faces that show", () => {
    const one: BlockSource = { get: (x, y, z) => (x === 1 && y === 1 && z === 1 ? STONE : AIR) };
    const mesh = meshSection(one, 0);
    expect(mesh.solid.indices.length).toBe(6 * 6);
    const two: BlockSource = { get: (x, y, z) => ((x === 1 || x === 2) && y === 1 && z === 1 ? STONE : AIR) };
    expect(meshSection(two, 0).solid.indices.length).toBe(10 * 6);
  });

  it("darkens a face's corners by the blocks around them", () => {
    // A stone floor at y = 0 and a stone on it at x = 2: the top of (1, 0, 1) is shaded on its side by x = 2 only.
    const floor: BlockSource = { get: (x, y, z) => (y === 0 || (x === 2 && y === 1 && z === 1) ? STONE : AIR) };
    const { vertices } = meshSection(floor, 0).solid;
    // Each face is 4 vertices in a row: the one whose corners are all at y = 1 within x 1-2, z 1-2.
    const quads: number[][][] = [];
    for (let i = 0; i < vertices.length; i += 4 * FLOATS_PER_VERTEX) {
      quads.push([0, 1, 2, 3].map((c) => [...vertices.slice(i + c * FLOATS_PER_VERTEX, i + (c + 1) * FLOATS_PER_VERTEX)]));
    }
    const top = quads.find((q) => q.every(([x, y, z]) => y === 1 && x >= 1 && x <= 2 && z >= 1 && z <= 2))!;
    expect(top.map(([x, , z, , , light]) => [x, z, light]).sort()).toEqual([
      [1, 1, 1],
      [1, 2, 1],
      [2, 1, expect.closeTo(0.45 + (2 / 3) * 0.55, 5)],
      [2, 2, expect.closeTo(0.45 + (2 / 3) * 0.55, 5)],
    ]);
  });

  // Opening a world meshes all of it in one go: a lone block reads its cells, its 6 neighbours, and for each face the
  // 8 cells around the one in front of it, once each, not once for each of the face's 4 corners (3 x 4).
  it("reads each cell that shades a face once", () => {
    let reads = 0;
    const one: BlockSource = { get: (x, y, z) => (reads++, x === 1 && y === 1 && z === 1 ? STONE : AIR) };
    meshSection(one, 0);
    expect(reads).toBe(16 * 16 * 16 + 6 + 6 * 8);
  });
});
