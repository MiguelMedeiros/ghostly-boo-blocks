/**
 * A section's mesh: one quad for each face of a block that something see-through touches, with the block's tile, a
 * shade for the face's direction and ambient occlusion at each corner. Solid and cut-out blocks go in one mesh (the
 * shader drops the transparent pixels); water in a second, drawn last with blending.
 *
 * A vertex is 6 floats: x, y, z (world), u, v (atlas), light (0 to 1).
 */
import { BLOCKS, GLASS, isOpaque, WATER } from "../blocks.ts";
import { SECTION, SECTIONS_X, SECTIONS_Z } from "../world.ts";
import { ATLAS_TILES } from "./atlas.ts";

export const FLOATS_PER_VERTEX = 6;

/** What the mesher reads: the block at any cell (outside the world: air, or bedrock below it). */
export interface BlockSource {
  get(x: number, y: number, z: number): number;
}

export interface SectionMesh {
  solid: { vertices: Float32Array; indices: Uint32Array };
  water: { vertices: Float32Array; indices: Uint32Array };
}

/** Each face: its normal, which of the block's three tiles it shows, its shade, and its corners [x, y, z, u, v]. */
const FACES: { n: [number, number, number]; slot: 0 | 1 | 2; shade: number; c: [number, number, number, number, number][] }[] = [
  { n: [1, 0, 0], slot: 1, shade: 0.8, c: [[1, 1, 1, 0, 0], [1, 1, 0, 1, 0], [1, 0, 0, 1, 1], [1, 0, 1, 0, 1]] },
  { n: [-1, 0, 0], slot: 1, shade: 0.8, c: [[0, 1, 0, 0, 0], [0, 1, 1, 1, 0], [0, 0, 1, 1, 1], [0, 0, 0, 0, 1]] },
  { n: [0, 1, 0], slot: 0, shade: 1, c: [[0, 1, 0, 0, 0], [1, 1, 0, 1, 0], [1, 1, 1, 1, 1], [0, 1, 1, 0, 1]] },
  { n: [0, -1, 0], slot: 2, shade: 0.5, c: [[0, 0, 1, 0, 0], [1, 0, 1, 1, 0], [1, 0, 0, 1, 1], [0, 0, 0, 0, 1]] },
  { n: [0, 0, 1], slot: 1, shade: 0.65, c: [[0, 1, 1, 0, 0], [1, 1, 1, 1, 0], [1, 0, 1, 1, 1], [0, 0, 1, 0, 1]] },
  { n: [0, 0, -1], slot: 1, shade: 0.65, c: [[1, 1, 0, 0, 0], [0, 1, 0, 1, 0], [0, 0, 0, 1, 1], [1, 0, 0, 0, 1]] },
];

/** A small inset keeps a tile's neighbours in the atlas from bleeding in at its edges. */
const INSET = 0.002;

export function tileUv(tile: number, u: number, v: number): [number, number] {
  const col = tile % ATLAS_TILES;
  const row = Math.floor(tile / ATLAS_TILES);
  return [(col + INSET + u * (1 - 2 * INSET)) / ATLAS_TILES, (row + INSET + v * (1 - 2 * INSET)) / ATLAS_TILES];
}

/** A mesh being built, in typed arrays that double when full: a world's worth of plain arrays kept the GC busy. */
class Builder {
  private vertices = new Float32Array(FLOATS_PER_VERTEX * 256);
  private indices = new Uint32Array(6 * 64);
  private floats = 0;
  private ints = 0;
  /** The vertices so far. */
  get count(): number {
    return this.floats / FLOATS_PER_VERTEX;
  }
  vertex(x: number, y: number, z: number, u: number, v: number, light: number): void {
    if (this.floats + FLOATS_PER_VERTEX > this.vertices.length) {
      const more = new Float32Array(this.vertices.length * 2);
      more.set(this.vertices);
      this.vertices = more;
    }
    const a = this.vertices;
    const at = this.floats;
    a[at] = x;
    a[at + 1] = y;
    a[at + 2] = z;
    a[at + 3] = u;
    a[at + 4] = v;
    a[at + 5] = light;
    this.floats += FLOATS_PER_VERTEX;
  }
  quad(corners: number[][], light: number[]): void {
    const base = this.count;
    for (const c of corners) this.vertex(c[0], c[1], c[2], c[3], c[4], c[5]);
    this.split(base, light);
  }
  /** The two triangles of the quad whose four vertices start at `base`. */
  split(base: number, light: number[]): void {
    if (this.ints + 6 > this.indices.length) {
      const more = new Uint32Array(this.indices.length * 2);
      more.set(this.indices);
      this.indices = more;
    }
    const a = this.indices;
    const at = this.ints;
    // Split the quad along the diagonal that keeps the occlusion smooth. Corners 1-2-3 and 1-3-0, or
    // 0-1-2 and 0-2-3: the same triangles shifted by one corner.
    const s = light[0] + light[2] < light[1] + light[3] ? 1 : 0;
    a[at] = base + s;
    a[at + 1] = base + s + 1;
    a[at + 2] = base + s + 2;
    a[at + 3] = base + s;
    a[at + 4] = base + s + 2;
    a[at + 5] = base + ((s + 3) % 4);
    this.ints += 6;
  }
  done() {
    return { vertices: this.vertices.slice(0, this.floats), indices: this.indices.slice(0, this.ints) };
  }
}

/** Whether a face of `block` next to `other` is seen. */
function faceShows(block: number, other: number): boolean {
  if (isOpaque(other)) return false;
  if (block === WATER) return other !== WATER;
  if (block === GLASS) return other !== GLASS;
  return true;
}

/**
 * For each face, the eight cells around the cell in front of it, in its plane, and for each of its corners which three
 * of them shade that corner (the two beside it, then the one diagonal to it). Each is read once per face, not once per
 * corner: four corners share them.
 */
const RING = FACES.map((face) => {
  const [nx, ny, nz] = face.n;
  const ring: [number, number, number][] = [];
  const at = (o: [number, number, number]): number => {
    const i = ring.findIndex((r) => r[0] === o[0] && r[1] === o[1] && r[2] === o[2]);
    return i >= 0 ? i : ring.push(o) - 1;
  };
  const corners = face.c.map(([cx, cy, cz]) => {
    const ox = nx !== 0 ? 0 : cx ? 1 : -1;
    const oy = ny !== 0 ? 0 : cy ? 1 : -1;
    const oz = nz !== 0 ? 0 : cz ? 1 : -1;
    const axes = [ox !== 0 ? [ox, 0, 0] : null, oy !== 0 ? [0, oy, 0] : null, oz !== 0 ? [0, 0, oz] : null].filter((a): a is number[] => a !== null);
    return [at([nx + axes[0][0], ny + axes[0][1], nz + axes[0][2]]), at([nx + axes[1][0], ny + axes[1][1], nz + axes[1][2]]), at([nx + ox, ny + oy, nz + oz])];
  });
  return { offsets: ring, corners };
});

/** Each tile's atlas coordinates at a face's four corners, [u0, v0, ... u3, v3] per face: tileUv worked out once. */
const UV = Array.from({ length: ATLAS_TILES * ATLAS_TILES }, (_, tile) => FACES.map((face) => face.c.flatMap(([, , , u, v]) => tileUv(tile, u, v))));

/** A face's light at each occlusion level (0 to 3), worked out once. */
const LIGHT = FACES.map((face) => [0, 1, 2, 3].map((ao) => face.shade * (0.45 + (ao / 3) * 0.55)));

export function meshSection(world: BlockSource, section: number): SectionMesh {
  const sx = (section % SECTIONS_X) * SECTION;
  const sz = (Math.floor(section / SECTIONS_X) % SECTIONS_Z) * SECTION;
  const sy = Math.floor(section / (SECTIONS_X * SECTIONS_Z)) * SECTION;
  const solid = new Builder();
  const water = new Builder();
  const shut = new Uint8Array(8);
  const light = [0, 0, 0, 0];
  for (let y = sy; y < sy + SECTION; y++) {
    for (let z = sz; z < sz + SECTION; z++) {
      for (let x = sx; x < sx + SECTION; x++) {
        const block = world.get(x, y, z);
        const kind = BLOCKS[block];
        if (!kind) continue;
        const out = block === WATER ? water : solid;
        const shaded = !kind.glow && block !== WATER;
        // Water's surface sits a little lower than a full block when nothing is on it.
        const lowered = block === WATER && world.get(x, y + 1, z) !== WATER ? 0.12 : 0;
        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const [nx, ny, nz] = face.n;
          if (!faceShows(block, world.get(x + nx, y + ny, z + nz))) continue;
          const uv = UV[kind.tiles[face.slot]][f];
          const ring = RING[f];
          if (shaded) {
            for (let i = 0; i < 8; i++) {
              const [ox, oy, oz] = ring.offsets[i];
              shut[i] = isOpaque(world.get(x + ox, y + oy, z + oz)) ? 1 : 0;
            }
          }
          const base = out.count;
          for (let c = 0; c < 4; c++) {
            const [cx, cy, cz] = face.c[c];
            let ao = 3;
            if (shaded) {
              const [a, b, d] = ring.corners[c];
              ao = shut[a] && shut[b] ? 0 : 3 - (shut[a] + shut[b] + shut[d]);
            }
            const l = kind.glow ? 1 : LIGHT[f][ao];
            out.vertex(x + cx, y + cy - (cy ? lowered : 0), z + cz, uv[c * 2], uv[c * 2 + 1], l);
            light[c] = l;
          }
          out.split(base, light);
        }
      }
    }
  }
  return { solid: solid.done(), water: water.done() };
}

/** A box's faces as quads: `w` x `h` x `d`, centred on x and z, its bottom at `y`; the front (-z) face shows `front`. */
function box(b: Builder, w: number, h: number, d: number, y: number, front: number, rest: number, x = 0): void {
  for (const face of FACES) {
    const tile = face.n[2] === -1 ? front : rest;
    const corners = face.c.map(([cx, cy, cz, u, v]) => {
      const [tu, tv] = tileUv(tile, u, v);
      return [x + (cx - 0.5) * w, y + cy * h, (cz - 0.5) * d, tu, tv, face.shade * 0.25 + 0.75];
    });
    b.quad(corners, [1, 1, 1, 1]);
  }
}

/** The contact's ghost: a body with its face to -z, a rounded head, and a wavy hem; 1.55 tall, its bottom at 0. */
export function ghostMesh(face: number, body: number): { vertices: Float32Array; indices: Uint32Array } {
  const b = new Builder();
  box(b, 0.8, 1.0, 0.8, 0.35, face, body);
  box(b, 0.6, 0.2, 0.6, 1.35, body, body);
  // The hem: four strips across the bottom, long and short in turn.
  for (const [i, long] of [[0, true], [1, false], [2, true], [3, false]] as const) box(b, 0.2, long ? 0.35 : 0.2, 0.8, long ? 0 : 0.15, body, body, -0.3 + i * 0.2);
  return b.done();
}
