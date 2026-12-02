/**
 * The e2e helper build() in test/ghostly-e2e/apps-blocks.spec.ts clicks ten spots of the view, then, while no click
 * placed a block, looks about 0.5 rad down and turns a quarter at a time. It runs only inside a Ghostly client, so this
 * replays its looks here, on the default world, with the game's own aim (`rayThrough`, `raycast`) and its rule for a
 * placed block (`act()` in src/main.ts: the cell before the one hit, not one the person's box overlaps). The spots and
 * the held times are read from the spec, the turning speed from src/main.ts, so the two can't drift apart.
 *
 * Beside a tree, or in a hole one block deep, looking steeply down: the old rounds (each a little further down and
 * 0.88 rad to the left) found no cell from some of these starts, which is the flake; the new ones find one from all of
 * them, also when the held keys turn the view somewhat more or less than planned.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AIR, BLOCKS, LEAVES, LOG } from "../src/blocks.ts";
import { EYE, Player } from "../src/player.ts";
import { raycast } from "../src/raycast.ts";
import { rayThrough } from "../src/render/math.ts";
import { FOV } from "../src/render/renderer.ts";
import { cellIndex, inWorld, spawnPoint } from "../src/terrain.ts";
import { World } from "../src/world.ts";

const spec = readFileSync(new URL("./ghostly-e2e/apps-blocks.spec.ts", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");

function read(source: string, pattern: RegExp): string {
  const found = pattern.exec(source);
  if (!found) throw new Error(`not found: ${pattern}`);
  return found[1];
}

const SPOTS = JSON.parse(read(spec, /const SPOTS: \[number, number\]\[\] = (\[.*\]);/)) as [number, number][];
const LOOK_DOWN_MS = Number(read(spec, /const LOOK_DOWN_MS = (\d+);/));
const LOOK_UP_MS = Number(read(spec, /const LOOK_UP_MS = (\d+);/));
const QUARTER_TURN_MS = Number(read(spec, /const QUARTER_TURN_MS = (\d+);/));
/** Radians a second, sideways, and the share of it up and down. */
const TURN = Number(read(main, /const TURN = ([\d.]+);/));
const UP_DOWN = Number(read(main, /p\.pitch \+ TURN \* ([\d.]+) \* dt/));
const LOWEST = Number(read(main, /p\.pitch = Math\.max\((-[\d.]+), p\.pitch - TURN/));
const HIGHEST = 1.55;

/** The canvas's width over its height: the mini-app's frame in a 1100 x 760 window, and wider or narrower ones. */
const ASPECTS = [1.2, 1.45, 1.8];

/** Whether a click at (fx, fy) of the view places a block, as `act()` decides it. */
function places(world: World, p: Player, aspect: number, [fx, fy]: [number, number]): boolean {
  const dir = rayThrough(p.yaw, p.pitch, FOV, aspect, fx * 2 - 1, 1 - fy * 2);
  const hit = raycast(world, [p.x, p.y + EYE, p.z], dir);
  if (!hit) return false;
  const [x, y, z] = hit.before;
  return inWorld(x, y, z) && !p.overlaps(x, y, z);
}

const anySpot = (world: World, p: Player, aspect: number) => SPOTS.some((spot) => places(world, p, aspect, spot));

/** The rounds before: each 250 ms further down and 400 ms to the left. */
function oldRounds(world: World, p: Player, aspect: number): boolean {
  for (let round = 0; round < 5; round++) {
    if (anySpot(world, p, aspect)) return true;
    p.pitch = Math.max(LOWEST, p.pitch - TURN * UP_DOWN * 0.25);
    p.yaw += TURN * 0.4;
  }
  return false;
}

/** The rounds now, with the held keys turning the view `pitchOff` more (up) and `turnBy` times as far as planned. */
function newRounds(world: World, p: Player, aspect: number, pitchOff = 0, turnBy = 1): boolean {
  for (let round = 0; round < 5; round++) {
    if (round === 1) {
      p.pitch = Math.max(LOWEST, p.pitch - TURN * UP_DOWN * (LOOK_DOWN_MS / 1000));
      p.pitch = Math.min(HIGHEST, p.pitch + TURN * UP_DOWN * (LOOK_UP_MS / 1000) + pitchOff);
    } else if (round > 1) p.yaw += TURN * (QUARTER_TURN_MS / 1000) * turnBy;
    if (anySpot(world, p, aspect)) return true;
  }
  return false;
}

/** Where a person can stand at (x, z): on the ground under any crown, with room for the body; null if not. */
function standAt(world: World, x: number, z: number): [number, number, number] | null {
  let y = 40;
  const tree = (b: number) => b === LOG || b === LEAVES;
  while (y > 0 && (!BLOCKS[world.get(Math.floor(x), y, Math.floor(z))]?.solid || tree(world.get(Math.floor(x), y, Math.floor(z))))) y--;
  const at: [number, number, number] = [x, y + 1, z];
  const p = new Player(at);
  p.unstick(world);
  return p.y === at[1] ? at : null;
}

/** People start up to 3 blocks from the middle (64, 64): the trunks a few blocks around that, and where one stands beside each. */
function besideTrees(world: World): [number, number, number][] {
  const starts: [number, number, number][] = [];
  for (let x = 56; x <= 72; x++) {
    for (let z = 56; z <= 72; z++) {
      let base = 40;
      while (base > 0 && world.get(x, base, z) !== LOG) base--;
      if (base === 0) continue;
      while (world.get(x, base - 1, z) === LOG) base--;
      // Pressed against each side of the trunk, at its middle and towards its ends.
      for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        for (const along of [0.2, 0.5, 0.8]) {
          const px = dx ? x + 0.5 + dx * 0.8 : x + along;
          const pz = dz ? z + 0.5 + dz * 0.8 : z + along;
          const at = standAt(world, px, pz);
          if (at) starts.push(at);
        }
      }
    }
  }
  return starts;
}

const YAWS = Array.from({ length: 12 }, (_, i) => (i / 12) * 2 * Math.PI);
/** The view a reopen may restore: the start's, and further down, as build()'s old rounds left it. */
const PITCHES = [-0.45, -0.8, -1.1, -1.4, LOWEST];

function count(world: World, starts: [number, number, number][], rounds: (p: Player, aspect: number) => boolean): number {
  let missed = 0;
  for (const at of starts) {
    for (const yaw of YAWS) {
      for (const pitch of PITCHES) {
        for (const aspect of ASPECTS) {
          const p = new Player(at);
          Object.assign(p, { yaw, pitch });
          if (!rounds(p, aspect)) missed++;
        }
      }
    }
  }
  return missed;
}

describe("the e2e build() helper finds a cell to build in", () => {
  const world = new World();

  it("reads its spots and held times from the spec", () => {
    expect(SPOTS).toHaveLength(10);
    // All the way down from looking straight up, then about 0.5 rad below level, then about a quarter turn.
    expect(TURN * UP_DOWN * (LOOK_DOWN_MS / 1000)).toBeGreaterThan(HIGHEST - LOWEST);
    expect(LOWEST + TURN * UP_DOWN * (LOOK_UP_MS / 1000)).toBeCloseTo(-0.5, 1);
    expect(TURN * (QUARTER_TURN_MS / 1000)).toBeCloseTo(Math.PI / 2, 1);
  });

  it("beside a tree, from any view", () => {
    const starts = besideTrees(world);
    expect(starts.length).toBeGreaterThanOrEqual(8);
    expect(count(world, starts, (p, aspect) => oldRounds(world, p, aspect))).toBeGreaterThan(0);
    for (const pitchOff of [-0.15, 0, 0.15]) {
      for (const turnBy of [0.8, 1, 1.2]) {
        expect(count(world, starts, (p, aspect) => newRounds(world, p, aspect, pitchOff, turnBy)), `${pitchOff} rad, ${turnBy}x turn`).toBe(0);
      }
    }
  });

  it("in a hole one block deep where a person starts, from any view", () => {
    let oldMissed = 0;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const [x, y, z] = spawnPoint(world.cells, dx, dz);
        const under = cellIndex(Math.floor(x), y - 1, Math.floor(z));
        const was = world.cells[under];
        if (BLOCKS[was]?.fixed || !BLOCKS[was]?.solid) continue;
        world.cells[under] = AIR;
        try {
          const starts: [number, number, number][] = [[x, y - 1, z]];
          oldMissed += count(world, starts, (p, aspect) => oldRounds(world, p, aspect));
          expect(count(world, starts, (p, aspect) => newRounds(world, p, aspect)), `${dx}, ${dz}`).toBe(0);
        } finally {
          world.cells[under] = was;
        }
      }
    }
    expect(oldMissed).toBeGreaterThan(0);
  });
});
