import { describe, expect, it } from "vitest";
import { AIR, BEDROCK, BRICK, GLASS, STONE } from "../src/blocks.ts";
import { CELLS, cellIndex, SIZE_X, SIZE_Y, SIZE_Z } from "../src/terrain.ts";
import { cellOfLocal, localOf, MAX_EDITS, newerWorld, sameWorld, sectionOf, SECTION_COUNT, stampOf, World } from "../src/world.ts";

describe("world", () => {
  it("maps cells to sections and back", () => {
    for (const [x, y, z] of [[0, 0, 0], [15, 15, 15], [16, 0, 0], [127, 63, 127], [33, 47, 90]]) {
      const cell = cellIndex(x, y, z);
      expect(cellOfLocal(sectionOf(cell), localOf(cell))).toBe(cell);
    }
    expect(sectionOf(cellIndex(SIZE_X - 1, SIZE_Y - 1, SIZE_Z - 1))).toBe(SECTION_COUNT - 1);
  });

  it("keeps the higher stamp of a cell whatever the order, the higher block on equal clocks", () => {
    const cell = cellIndex(10, 30, 10);
    const stamps = [stampOf(3, BRICK), stampOf(5, GLASS), stampOf(5, STONE), stampOf(4, AIR)];
    const results = new Set<number>();
    for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1], [1, 3, 0, 2]]) {
      const world = new World();
      for (const i of order) world.apply(cell, stamps[i]);
      for (const i of order) world.apply(cell, stamps[i]);
      results.add(world.edits.get(cell)!);
      expect(world.cells[cell]).toBe(GLASS > STONE ? GLASS : STONE);
      expect(world.clock).toBe(5);
    }
    expect(results.size).toBe(1);
  });

  it("stamps a local edit above every clock seen, and ignores one that changes nothing", () => {
    const world = new World();
    world.apply(cellIndex(1, 40, 1), stampOf(41, BRICK));
    const done = world.edit(2, 40, 2, GLASS)!;
    expect(done.stamp).toBe(stampOf(42, GLASS));
    expect(world.edit(2, 40, 2, GLASS)).toBeNull();
    expect(world.edit(-1, 40, 2, GLASS)).toBeNull();
  });

  it("hashes a section by its edits only, the same whatever order they came in", () => {
    const a = new World();
    const b = new World();
    expect(a.hashes32().every((h) => h === 0)).toBe(true);
    const edits: [number, number][] = [[cellIndex(1, 40, 1), stampOf(1, BRICK)], [cellIndex(2, 40, 1), stampOf(2, GLASS)], [cellIndex(3, 41, 1), stampOf(3, AIR)]];
    for (const [c, s] of edits) a.apply(c, s);
    for (const [c, s] of [...edits].reverse()) b.apply(c, s);
    expect(a.hashes32()).toEqual(b.hashes32());
    expect(a.sectionHash(sectionOf(edits[0][0]))).not.toBe(0);
    b.apply(edits[0][0], stampOf(9, STONE));
    expect(a.sectionHash(sectionOf(edits[0][0]))).not.toBe(b.sectionHash(sectionOf(edits[0][0])));
  });

  it("takes no new cell past MAX_EDITS, but still changes cells it has", () => {
    const world = new World();
    for (let cell = 0; cell < MAX_EDITS; cell++) world.edits.set(cell, stampOf(1, STONE));
    expect(world.full).toBe(true);
    expect(world.apply(MAX_EDITS + 5, stampOf(2, BRICK))).toBe("full");
    expect(world.apply(5, stampOf(2, BRICK))).toBe(true);
  });

  it("picks the same world from two on both sides", () => {
    const a = { generator: 1, seed: 7, epoch: 2 };
    const b = { generator: 1, seed: 9, epoch: 1 };
    const c = { generator: 1, seed: 3, epoch: 2 };
    expect(newerWorld(a, b)).toBe(a);
    expect(newerWorld(b, a)).toBe(a);
    expect(newerWorld(a, c)).toBe(a);
    expect(newerWorld(c, a)).toBe(a);
    // The same seed and epoch on a later generator: both sides keep the later one.
    const later = { generator: 2, seed: 7, epoch: 2 };
    expect(newerWorld(a, later)).toBe(later);
    expect(newerWorld(later, a)).toBe(later);
  });

  it("tells two worlds apart by generator, seed or epoch alone", () => {
    const a = { generator: 1, seed: 7, epoch: 2 };
    expect(sameWorld(a, { ...a })).toBe(true);
    expect(sameWorld(a, { ...a, generator: 2 })).toBe(false);
    expect(sameWorld(a, { ...a, seed: 8 })).toBe(false);
    expect(sameWorld(a, { ...a, epoch: 3 })).toBe(false);
  });

  it("edits every cell up to the world's edges, and none past them", () => {
    const world = new World();
    for (const [x, y, z] of [[0, 30, 5], [5, 0, 5], [5, 30, 0], [SIZE_X - 1, 30, 5], [5, SIZE_Y - 1, 5], [5, 30, SIZE_Z - 1]]) {
      expect(world.edit(x, y, z, GLASS), `${x},${y},${z}`).not.toBeNull();
      expect(world.get(x, y, z)).toBe(GLASS);
    }
    // One past an edge is not the cell on the other side of the world, nor the next row.
    for (const [x, y, z] of [[-1, 30, 5], [5, -1, 5], [5, 30, -1], [SIZE_X, 30, 5], [5, SIZE_Y, 5], [5, 30, SIZE_Z]]) {
      expect(world.edit(x, y, z, BRICK), `${x},${y},${z}`).toBeNull();
    }
    expect(world.edits.size).toBe(6);
  });

  it("is air beside and above the world, and bedrock under it", () => {
    const world = new World();
    expect(world.get(-1, 0, 5)).toBe(AIR);
    expect(world.get(SIZE_X, 0, 5)).toBe(AIR);
    expect(world.get(5, 0, SIZE_Z)).toBe(AIR);
    expect(world.get(5, SIZE_Y, 5)).toBe(AIR);
    expect(world.get(5, -1, 5)).toBe(BEDROCK);
  });

  it("refuses a cell outside the world from storage or the contact, and one that is no cell", () => {
    const world = new World();
    for (const cell of [-1, CELLS, 1.5, NaN]) expect(world.apply(cell, stampOf(2, BRICK)), String(cell)).toBe("outside");
    expect(world.edits.size).toBe(0);
    expect(world.apply(CELLS - 1, stampOf(2, BRICK))).toBe(true);
  });

  it("stores an edit it already has once, and redraws only the blocks that change", () => {
    const world = new World();
    const stored: number[] = [];
    const drawn: [number, number][] = [];
    world.onEdit = (cell) => stored.push(cell);
    world.onChange = (cell, block) => drawn.push([cell, block]);
    const cell = cellIndex(10, 40, 10);
    expect(world.apply(cell, stampOf(3, BRICK))).toBe(true);
    // The contact sends it back in its catch-up: nothing to store again.
    expect(world.apply(cell, stampOf(3, BRICK))).toBe("older");
    // A later stamp with the same block is stored, but nothing changed on screen.
    expect(world.apply(cell, stampOf(4, BRICK))).toBe(true);
    expect(stored).toEqual([cell, cell]);
    expect(drawn).toEqual([[cell, BRICK]]);
  });

  it("makes its last edit at the 32-bit clock's last value, and then none", () => {
    const world = new World();
    world.apply(cellIndex(1, 40, 1), stampOf(0xfffffffe, BRICK));
    expect(world.edit(2, 40, 1, GLASS)?.stamp).toBe(stampOf(0xffffffff, GLASS));
    expect(world.edit(3, 40, 1, GLASS)).toBeNull();
  });

  it("starts a new world with its own ground and none of the old one's edits, hashes or clock", () => {
    const world = new World();
    world.apply(cellIndex(1, 40, 1), stampOf(0xffffffff, BRICK));
    const section = sectionOf(cellIndex(1, 40, 1));
    expect(world.sectionHash(section)).not.toBe(0);
    const id = { generator: 1, seed: 4242, epoch: 1 };
    world.reset(id);
    expect(world.groundHash).toBe(new World(id).groundHash);
    expect(world.hashes32().every((h) => h === 0)).toBe(true);
    expect(world.sectionEdits(section)).toEqual([]);
    // The clock starts again too: the old world ended at the clock's last value, the new one can be built in.
    expect(world.edit(2, 40, 1, GLASS)?.stamp).toBe(stampOf(1, GLASS));
    expect(world.sectionEdits(section)).toEqual([[cellIndex(2, 40, 1), stampOf(1, GLASS)]]);
  });

  it("hashes a section as every Boo Blocks does, so a contact on another version catches up only what differs", () => {
    const world = new World();
    world.apply(cellIndex(2, 40, 1), stampOf(0x01020304, GLASS));
    world.apply(cellIndex(1, 40, 1), stampOf(1, BRICK));
    // Pinned: the hashes go on the wire. If this changes, every section with edits looks different to a contact on
    // an older Boo Blocks, and is sent again at every hello.
    expect(world.sectionHash(sectionOf(cellIndex(1, 40, 1)))).toBe(-1028530444);
  });

  it("hashes two sections apart when one cell differs only by its block, or only by its clock", () => {
    const cell = cellIndex(5, 40, 5);
    const hash = (stamp: number): number => {
      const world = new World();
      world.apply(cell, stamp);
      return world.sectionHash(sectionOf(cell));
    };
    // Both built that cell apart at the same clock: the hashes must differ, or neither side ever sends it.
    expect(hash(stampOf(7, BRICK))).not.toBe(hash(stampOf(7, GLASS)));
    expect(hash(stampOf(7, BRICK))).not.toBe(hash(stampOf(8, BRICK)));
  });
});
