// @vitest-environment happy-dom
/**
 * The renderer draws only the sections the camera may see: a section behind it or off to a side costs the GPU nothing
 * (on a phone, or a computer drawing without a GPU, drawing all 256 halved the frames while turning). And it never
 * leaves out a section that has something on screen.
 */
import { describe, expect, it } from "vitest";
import { Renderer } from "../src/render/renderer.ts";
import { FLOATS_PER_VERTEX, meshSection } from "../src/render/mesher.ts";
import { SECTION, SECTION_COUNT, SECTIONS_X, SECTIONS_Z } from "../src/world.ts";
import { WATER } from "../src/blocks.ts";
import { defaultWorld } from "./page.ts";

/** A WebGL 2 context that does nothing but remember which vertex arrays each draw used. */
function fakeGl(drawn: object[]): WebGL2RenderingContext {
  let bound: object | null = null;
  const calls: Record<string, (...args: unknown[]) => unknown> = {
    bindVertexArray: (vao) => void (bound = vao as object | null),
    drawElements: () => void drawn.push(bound!),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getAttribLocation: () => 0,
  };
  return new Proxy({} as WebGL2RenderingContext, {
    get: (_, name: string) => calls[name] ?? (/^[A-Z_0-9]+$/.test(name) ? 0 : () => ({})),
  });
}

function setUp() {
  const drawn: object[] = [];
  const gl = fakeGl(drawn);
  const canvas = { clientWidth: 900, clientHeight: 600, width: 0, height: 0, getContext: () => gl } as unknown as HTMLCanvasElement;
  const renderer = new Renderer(canvas);
  const world = defaultWorld();
  renderer.markAll();
  renderer.rebuild(world, [64, 40, 64]);
  const meshes = renderer as unknown as { solid: ({ vao: object } | null)[]; water: ({ vao: object } | null)[] };
  /** The sections drawn by one frame from this camera. */
  const sectionsDrawn = (eye: [number, number, number], yaw: number, pitch: number): Set<number> => {
    drawn.length = 0;
    renderer.draw(eye, yaw, pitch, [], null, false);
    const sections = new Set<number>();
    for (const vao of drawn) {
      const s = meshes.solid.findIndex((m) => m?.vao === vao);
      const w = meshes.water.findIndex((m) => m?.vao === vao);
      if (s >= 0 || w >= 0) sections.add(s >= 0 ? s : w);
    }
    return sections;
  };
  const withMesh = [...Array(SECTION_COUNT).keys()].filter((s) => meshes.solid[s] || meshes.water[s]);
  return { renderer, world, sectionsDrawn, withMesh };
}

describe("drawing the sections in view", () => {
  const { renderer, world, sectionsDrawn, withMesh } = setUp();

  it("leaves out what is behind the camera", () => {
    // Flying over the middle of the world, looking straight ahead: about a quarter of the sections are in front.
    const drawn = sectionsDrawn([64, 50, 64], 0, 0);
    expect(withMesh.length).toBeGreaterThan(100);
    expect(drawn.size).toBeGreaterThan(0);
    expect(drawn.size).toBeLessThan(withMesh.length / 2);
    // Turned round, it draws what was behind it and not what it drew before.
    const behind = sectionsDrawn([64, 50, 64], Math.PI, 0);
    expect(behind.size).toBeGreaterThan(0);
    expect([...behind].filter((s) => drawn.has(s)).length).toBeLessThan(behind.size / 2);
  });

  it("draws every section with a corner of its mesh on screen, from any camera", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const meshes = withMesh.map((s) => {
      const { solid, water } = meshSection(world, s);
      return { s, vertices: [solid.vertices, water.vertices] };
    });
    for (let i = 0; i < 40; i++) {
      const eye: [number, number, number] = [random() * 128, 5 + random() * 70, random() * 128];
      const drawn = sectionsDrawn(eye, (random() * 2 - 1) * Math.PI, (random() * 2 - 1) * 1.5);
      const m = renderer.viewProjection;
      for (const { s, vertices } of meshes) {
        const onScreen = vertices.some((v) => {
          for (let at = 0; at < v.length; at += FLOATS_PER_VERTEX) {
            const [x, y, z] = [v[at], v[at + 1], v[at + 2]];
            const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
            const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
            const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
            const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
            if (Math.abs(cx) <= cw && Math.abs(cy) <= cw && Math.abs(cz) <= cw) return true;
          }
          return false;
        });
        if (onScreen) expect(drawn.has(s), `section ${s} from ${eye.map((n) => n.toFixed(1))}`).toBe(true);
      }
    }
  });
});

describe("a section with only water", () => {
  it("is drawn when in front of the camera and left out behind it", () => {
    // Water is in the hotbar: one block placed in the open air makes a section whose only mesh is water.
    const { renderer, world, sectionsDrawn, withMesh } = setUp();
    const meshes = renderer as unknown as { solid: (object | null)[]; water: (object | null)[] };
    const empty = [...Array(SECTION_COUNT).keys()].filter((s) => !withMesh.includes(s));
    const s = empty[empty.length - 1];
    const x = (s % SECTIONS_X) * SECTION + 8;
    const y = Math.floor(s / (SECTIONS_X * SECTIONS_Z)) * SECTION + 8;
    const z = (Math.floor(s / SECTIONS_X) % SECTIONS_Z) * SECTION + 8;
    world.edit(x, y, z, WATER);
    renderer.markCell(x, y, z);
    renderer.rebuild(world, [x, y, z]);
    expect(meshes.solid[s]).toBeNull();
    expect(meshes.water[s]).not.toBeNull();
    // 30 blocks south of it, well outside the section's ball: looking north (yaw 0) it is ahead, south it is behind.
    const eye: [number, number, number] = [x + 0.5, y + 0.5, z + 30];
    expect(sectionsDrawn(eye, 0, 0).has(s), "the water ahead").toBe(true);
    expect(sectionsDrawn(eye, Math.PI, 0).has(s), "the water behind").toBe(false);
  });
});
