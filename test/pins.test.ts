/**
 * Rules of the person's motion, the wheel, the camera's maths and the mesher that one-line slips could change while the
 * rest of the suite stays green (a mutation sweep of src/player.ts, src/wheel.ts, src/render/math.ts and
 * src/render/mesher.ts left them uncaught).
 */
import { describe, expect, it } from "vitest";
import { AIR, BLOCKS, GLASS, GRASS, LANTERN, STONE, WATER } from "../src/blocks.ts";
import { HALF_WIDTH, HEIGHT, Player } from "../src/player.ts";
import { ATLAS_TILES } from "../src/render/atlas.ts";
import { forward, multiply, perspective, placeAt, project, rayThrough, right, view, type Mat4, type Vec3 } from "../src/render/math.ts";
import { FLOATS_PER_VERTEX, ghostMesh, meshSection, tileUv, type BlockSource } from "../src/render/mesher.ts";
import { SIZE_X, SIZE_Y, SIZE_Z } from "../src/terrain.ts";
import { createWheelStepper } from "../src/wheel.ts";

const idle = { forward: 0, strafe: 0, jump: false, down: false };
/** A stone floor, its top at y = 10. */
const flat: BlockSource = { get: (_x, y) => (y < 10 ? STONE : AIR) };
/** Water from y = 10 up to y = 30 over a stone floor. */
const deep: BlockSource = { get: (_x, y) => (y < 10 ? STONE : y < 30 ? WATER : AIR) };
const speed = (p: Player) => Math.hypot(p.vx, p.vz);

describe("the person's box", () => {
  it("overlaps a cell only past touching it", () => {
    const p = new Player([11 + HALF_WIDTH, 12 - HEIGHT, 10.5]);
    // Its left side, and its top, lie exactly on a cell's face.
    expect(p.x - HALF_WIDTH).toBe(11);
    expect(p.y + HEIGHT).toBe(12);
    expect(p.overlaps(11, 11, 10)).toBe(true);
    expect(p.overlaps(10, 11, 10)).toBe(false);
    expect(p.overlaps(11, 12, 10)).toBe(false);
  });

  it("jumps under a ceiling 2 blocks up: the head stops at it, the person lands and walks on", () => {
    const tunnel: BlockSource = { get: (_x, y) => (y < 10 || y === 12 ? STONE : AIR) };
    const p = new Player([10.5, 10, 10.5]);
    p.update(tunnel, idle, 0.1);
    let top = p.y;
    p.update(tunnel, { ...idle, jump: true }, 0.02);
    for (let i = 0; i < 10; i++) {
      p.update(tunnel, idle, 0.02);
      top = Math.max(top, p.y);
    }
    expect(top).toBeGreaterThan(12 - HEIGHT - 0.1);
    expect(top).toBeLessThanOrEqual(12 - HEIGHT);
    p.update(tunnel, idle, 1);
    expect(p.y).toBe(10);
    expect(p.onGround).toBe(true);
    p.yaw = -Math.PI / 2;
    p.update(tunnel, { ...idle, forward: 1 }, 1);
    expect(p.x).toBeGreaterThan(13);
    // The head right on the ceiling's face: it walks on under it too.
    const touching = new Player([10.5, 12 - HEIGHT, 10.5]);
    touching.yaw = -Math.PI / 2;
    touching.update(tunnel, { ...idle, forward: 1 }, 0.02);
    expect(touching.x).toBeGreaterThan(10.5);
  });

  it("flies over the world's top, up to 20 above it, whatever the source says is there", () => {
    const capped: BlockSource = { get: (_x, y) => (y < 10 || y >= SIZE_Y ? STONE : AIR) };
    const p = new Player([10.5, SIZE_Y - 3, 10.5]);
    p.flying = true;
    p.update(capped, { ...idle, jump: true }, 5);
    expect(p.y).toBe(SIZE_Y + 20);
  });

  it("stops at each of the world's four edges with its side on it", () => {
    const p = new Player([SIZE_X / 2, 10, SIZE_Z / 2]);
    for (const [yaw, axis, edge] of [
      [0, "z", HALF_WIDTH],
      [Math.PI, "z", SIZE_Z - HALF_WIDTH],
      [Math.PI / 2, "x", HALF_WIDTH],
      [-Math.PI / 2, "x", SIZE_X - HALF_WIDTH],
    ] as const) {
      p.yaw = yaw;
      p.update(flat, { ...idle, forward: 1 }, 40);
      expect(p[axis], `yaw ${yaw}`).toBeCloseTo(edge, 9);
    }
  });

  it("rises out of a column of four blocks placed on it", () => {
    const column: BlockSource = { get: (x, y, z) => (y < 10 || (x === 10 && z === 10 && y < 14) ? STONE : AIR) };
    const p = new Player([10.5, 10, 10.5]);
    p.unstick(column);
    expect(p.y).toBe(14);
  });
});

describe("the person's steps", () => {
  it("takes the same steps for one long frame as for frames of 20 ms", () => {
    const a = new Player([10.5, 20, 10.5]);
    const b = new Player([10.5, 20, 10.5]);
    const walk = { ...idle, forward: 1, strafe: 0.5 };
    a.update(flat, walk, 0.1);
    for (let i = 0; i < 5; i++) b.update(flat, walk, 0.02);
    expect(a.y).toBeCloseTo(b.y, 9);
    expect(a.z).toBeCloseTo(b.z, 9);
    expect(a.vy).toBeCloseTo(b.vy, 9);
  });

  it("walks no faster forward and sideways at once than forward alone", () => {
    const p = new Player([10.5, 10, 10.5]);
    p.update(flat, { ...idle, forward: 1, strafe: 1 }, 1);
    expect(speed(p)).toBeCloseTo(4.4, 3);
  });

  it("strafes right along the camera's right at any yaw", () => {
    for (const yaw of [0.3, Math.PI / 2, 2, -1]) {
      const p = new Player([64.5, 10, 64.5]);
      p.yaw = yaw;
      p.update(flat, { ...idle, strafe: 1 }, 1);
      const [rx, , rz] = right(yaw);
      expect(p.vx / speed(p), `yaw ${yaw}`).toBeCloseTo(rx, 5);
      expect(p.vz / speed(p), `yaw ${yaw}`).toBeCloseTo(rz, 5);
    }
  });

  it("stands still on the ground and against a wall: no speed kept into either", () => {
    const wall: BlockSource = { get: (x, y) => (y < 10 || x === 20 ? STONE : AIR) };
    const p = new Player([10.5, 10, 10.5]);
    p.update(wall, idle, 1);
    expect(p.vy).toBe(0);
    p.yaw = -Math.PI / 2;
    p.update(wall, { ...idle, forward: 1 }, 5);
    expect(Math.abs(p.vx)).toBeLessThan(1e-6);
  });

  it("turns slowly in the air and in water, faster on the ground", () => {
    // From rest, 0.1 s of walking: the ground takes the full speed, water half as quick, the air a quarter.
    const air = new Player([10.5, 50, 10.5]);
    air.update(flat, { ...idle, forward: 1 }, 0.1);
    expect(speed(air)).toBeCloseTo(4.4 * (1 - (1 - 0.02 * 12 * 0.25) ** 5), 5);
    const swim = new Player([10.5, 20, 10.5]);
    swim.update(deep, { ...idle, forward: 1 }, 0.1);
    expect(speed(swim)).toBeCloseTo(4.4 * 0.6 * (1 - (1 - 0.02 * 12 * 0.5) ** 5), 5);
  });

  it("walks 0.6 as fast in water as on land", () => {
    const shallow: BlockSource = { get: (_x, y) => (y < 10 ? STONE : y === 10 ? WATER : AIR) };
    const p = new Player([10.5, 10, 10.5]);
    p.update(shallow, { ...idle, forward: 1 }, 1);
    expect(p.inWater).toBe(true);
    expect(speed(p)).toBeCloseTo(4.4 * 0.6, 3);
  });

  it("sinks slowly in water and no faster than 3.6 blocks a second", () => {
    const p = new Player([10.5, 25, 10.5]);
    p.update(deep, idle, 0.2);
    expect(p.vy).toBeCloseTo(-28 * 0.25 * 0.2, 5);
    p.update(deep, idle, 2);
    expect(p.vy).toBeCloseTo(-3.6, 5);
  });

  it("swimming up in open water stays at the surface, the feet under it", () => {
    const sea: BlockSource = { get: (_x, y) => (y < 10 ? STONE : y < 21 ? WATER : AIR) };
    const p = new Player([10.5, 15, 10.5]);
    let top = 0;
    for (let i = 0; i < 600; i++) {
      p.update(sea, { ...idle, jump: true }, 1 / 60);
      top = Math.max(top, p.y);
    }
    expect(top).toBeGreaterThan(20.5);
    expect(top).toBeLessThan(21);
  });

  it("swims out onto a shore one block up along z too", () => {
    // Sea for z >= 10, shore at z < 10, its top at y = 21.
    const sea: BlockSource = { get: (_x, y, z) => (z >= 10 ? (y < 20 ? STONE : y < 21 ? WATER : AIR) : y < 21 ? STONE : AIR) };
    const p = new Player([10.5, 21, 15.5]);
    for (let i = 0; i < 300; i++) p.update(sea, { ...idle, forward: 1, jump: true }, 1 / 60);
    p.update(sea, idle, 1);
    expect(p.z).toBeLessThan(9);
    expect(p.y).toBeCloseTo(21, 5);
  });

  it("falls no faster than 50 blocks a second", () => {
    const p = new Player([10.5, SIZE_Y + 19, 10.5]);
    let fastest = 0;
    for (let i = 0; i < 120; i++) {
      p.update(flat, idle, 1 / 60);
      fastest = Math.min(fastest, p.vy);
    }
    expect(fastest).toBe(-50);
  });

  it("counts footsteps only on the ground, not flying", () => {
    const p = new Player([10.5, 15, 10.5]);
    p.flying = true;
    p.update(flat, { ...idle, forward: 1 }, 1);
    expect(p.walked).toBe(0);
  });
});

describe("the wheel", () => {
  const stepper = () => {
    let now = 1000;
    const step = createWheelStepper({ now: () => now });
    return (deltaY: number) => {
      now += 20;
      return step({ deltaX: 0, deltaY, deltaMode: 0 });
    };
  };

  it("keeps a remainder under a slot for the next event", () => {
    const send = stepper();
    expect([30, 30, 30, 40].map(send)).toEqual([1, 0, 1, 1]);
  });

  it("drops what one event brings past a slot", () => {
    const send = stepper();
    expect([30, 130, 10].map(send)).toEqual([1, 1, 0]);
  });
});

describe("the camera's maths", () => {
  const apply = (m: Mat4, [x, y, z]: Vec3): Vec3 => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]) as Vec3;

  it("puts what the camera looks at straight ahead, wherever the camera is", () => {
    const eye: Vec3 = [3, 4, 5];
    const f = forward(0.7, 0.2);
    expect(apply(view(eye, 0.7, 0.2), [eye[0] + 5 * f[0], eye[1] + 5 * f[1], eye[2] + 5 * f[2]]).map((v) => +v.toFixed(5))).toEqual([0, 0, -5]);
  });

  it("turns a model to face its yaw", () => {
    for (const yaw of [0.4, 2, -1.3]) {
      const m = placeAt([0, 0, 0], yaw);
      const front = apply(m, [0, 0, -1]);
      const side = apply(m, [1, 0, 0]);
      forward(yaw, 0).forEach((v, i) => expect(front[i]).toBeCloseTo(v, 5));
      right(yaw).forEach((v, i) => expect(side[i]).toBeCloseTo(v, 5));
    }
  });

  it("projects up as up, and nothing at the camera's own plane", () => {
    const vp = multiply(perspective(1.2, 1.5, 0.001, 100), view([0, 0, 0], 0, 0));
    expect(project(vp, [0, 1, -5], 300, 200)![1]).toBeLessThan(100);
    expect(project(vp, [0, 0, -0.005], 300, 200)).toBeNull();
  });

  it("sends the ray through the screen's edge to the edge, on a wide screen", () => {
    const vp = multiply(perspective(1.2, 1.5, 0.05, 100), view([0, 0, 0], 0.5, 0.1));
    const ray = rayThrough(0.5, 0.1, 1.2, 1.5, 1, 0);
    const [x, y] = project(vp, [ray[0] * 10, ray[1] * 10, ray[2] * 10], 300, 200)!;
    expect(x).toBeCloseTo(300, 3);
    expect(y).toBeCloseTo(100, 3);
  });
});

describe("the mesher", () => {
  /** A section's quads: each its 4 vertices [x, y, z, u, v, light] and its 6 indices less its first vertex. */
  const quads = (mesh: { vertices: Float32Array; indices: Uint32Array }) =>
    Array.from({ length: mesh.indices.length / 6 }, (_, q) => ({
      corners: [0, 1, 2, 3].map((c) => [...mesh.vertices.slice((q * 4 + c) * FLOATS_PER_VERTEX, (q * 4 + c + 1) * FLOATS_PER_VERTEX)]),
      indices: [...mesh.indices.slice(q * 6, q * 6 + 6)].map((i) => i - q * 4),
    }));

  it("keeps a tile's corners inside its own square of the atlas, a little in from its edges", () => {
    const tile = ATLAS_TILES + 2;
    const [u0, v0] = tileUv(tile, 0, 0);
    const [u1, v1] = tileUv(tile, 1, 1);
    expect(u0 * ATLAS_TILES).toBeGreaterThan(2);
    expect(v0 * ATLAS_TILES).toBeGreaterThan(1);
    expect(u1 * ATLAS_TILES).toBeLessThan(3);
    expect(v1 * ATLAS_TILES).toBeLessThan(2);
    expect(u1 * ATLAS_TILES).toBeGreaterThan(2.99);
  });

  it("splits each quad along its lighter diagonal, into triangles of its own corners", () => {
    // A stone at (1, 1, 1) and stones above its top's corners and edges: corners shaded unevenly.
    const lumpy: BlockSource = { get: (x, y, z) => ((x === 1 && y === 1 && z === 1) || (y === 2 && ((x === 0 && z === 0) || (x === 2 && z === 1) || (x === 1 && z === 2))) ? STONE : AIR) };
    let uneven = 0;
    for (const { corners, indices } of quads(meshSection(lumpy, 0).solid)) {
      expect(indices.every((i) => i >= 0 && i < 4)).toBe(true);
      const shared = indices.slice(0, 3).filter((i) => indices.slice(3).includes(i));
      const other = [0, 1, 2, 3].filter((i) => !shared.includes(i));
      const sum = (ids: number[]) => ids.reduce((s, i) => s + corners[i][5], 0);
      if (sum(shared) !== sum(other)) uneven++;
      expect(sum(shared)).toBeGreaterThanOrEqual(sum(other));
    }
    expect(uneven).toBeGreaterThan(0);
  });

  it("shades a corner by its two sides, as dark as can be when both are shut", () => {
    const top = (world: BlockSource) => quads(meshSection(world, 0).solid).find((q) => q.corners.every((c) => c[1] === 2))!;
    const light = (world: BlockSource, x: number, z: number) => top(world).corners.find((c) => c[0] === x && c[2] === z)![5];
    // Both sides of the top's corner (1, 2, 1) shut, the diagonal open.
    const sides: BlockSource = { get: (x, y, z) => ((x === 1 && y === 1 && z === 1) || (y === 2 && ((x === 0 && z === 1) || (x === 1 && z === 0))) ? STONE : AIR) };
    expect(light(sides, 1, 1)).toBeCloseTo(0.45, 5);
    // Only the diagonal shut.
    const diagonal: BlockSource = { get: (x, y, z) => ((x === 1 && y === 1 && z === 1) || (x === 0 && y === 2 && z === 0) ? STONE : AIR) };
    expect(light(diagonal, 1, 1)).toBeCloseTo(0.45 + (2 / 3) * 0.55, 5);
  });

  it("lights a lone block's faces by their direction, and shows its top tile on top", () => {
    const one: BlockSource = { get: (x, y, z) => (x === 1 && y === 1 && z === 1 ? GRASS : AIR) };
    const all = quads(meshSection(one, 0).solid);
    const face = (axis: number, at: number) => all.find((q) => q.corners.every((c) => c[axis] === at))!;
    expect(face(1, 1).corners.map((c) => c[5])).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(face(1, 2).corners.map((c) => c[5])).toEqual([1, 1, 1, 1]);
    const [u, v] = tileUv(BLOCKS[GRASS]!.tiles[0], 0, 0);
    expect(face(1, 2).corners[0][3]).toBeCloseTo(u, 6);
    expect(face(1, 2).corners[0][4]).toBeCloseTo(v, 6);
  });

  it("draws no face between two waters, nor between two glasses", () => {
    for (const [block, side] of [[WATER, "water"], [GLASS, "solid"]] as const) {
      const pair: BlockSource = { get: (x, y, z) => ((x === 1 || x === 2) && y === 1 && z === 1 ? block : AIR) };
      expect(meshSection(pair, 0)[side].indices.length, side).toBe(10 * 6);
    }
  });

  it("lowers the water's top only when no water lies on it", () => {
    const tops = (world: BlockSource) => [...new Set(quads(meshSection(world, 0).water).flatMap((q) => q.corners.map((c) => +c[1].toFixed(5))))].sort();
    expect(tops({ get: (x, y, z) => (x === 1 && y === 1 && z === 1 ? WATER : AIR) })).toEqual([1, 1.88]);
  });

  it("lights a lantern fully, however shut in it is", () => {
    const lantern: BlockSource = { get: (x, y, z) => (x === 1 && y === 1 && z === 1 ? LANTERN : y === 2 ? STONE : AIR) };
    for (const { corners } of quads(meshSection(lantern, 0).solid)) if (corners.some((c) => c[1] < 2)) expect(corners.every((c) => c[5] === 1)).toBe(true);
  });

  it("shows the ghost's face tile on its front (-z) only", () => {
    const FACE = 5;
    const BODY = 6;
    const [u0] = tileUv(FACE, 0, 0);
    const [u1] = tileUv(FACE, 1, 1);
    const mesh = ghostMesh(FACE, BODY);
    const inFace = (u: number) => u >= u0 - 1e-6 && u <= u1 + 1e-6;
    let front = 0;
    for (const { corners } of quads(mesh)) {
      const isFront = corners.every((c) => Math.abs(c[2] + 0.4) < 1e-6) && corners.some((c) => c[1] > 0.4);
      if (isFront && corners.every((c) => c[1] >= 0.35 - 1e-6)) {
        expect(corners.every((c) => inFace(c[3]))).toBe(true);
        front++;
      } else expect(corners.every((c) => inFace(c[3]))).toBe(false);
    }
    expect(front).toBe(1);
  });
});
