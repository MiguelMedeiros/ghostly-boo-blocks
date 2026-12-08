// @vitest-environment happy-dom
/**
 * Reduced motion (the system's "reduce motion" setting): the contact's ghost floats still instead of bobbing up and
 * down for as long as it is in view, and so a world where nobody moves is not drawn again at every frame.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { forward, multiply, perspective, view } from "../src/render/math.ts";
import { openSide, waitFor } from "./helpers.ts";
import { MockBroker, pairBrokers } from "./mockBroker.ts";
import { defaultWorld, openPage, storeWorld, topSolid } from "./page.ts";

/** The ghosts' heights at each draw. */
const draws: number[][] = [];

vi.mock(import("../src/render/renderer.ts"), async (original) => ({
  ...(await original()),
  Renderer: class {
    viewProjection = new Float32Array(16);
    // A real projection, so the page sees the ghost in front of the person as in view.
    viewProjectionFor(eye: [number, number, number], yaw: number, pitch: number): Float32Array {
      return multiply(perspective(1.2, 1.5, 0.05, 200), view(eye, yaw, pitch));
    }
    markAll(): void {}
    markCell(): void {}
    rebuild(): number {
      return 0;
    }
    draw(_eye: unknown, _yaw: unknown, _pitch: unknown, ghosts: { at: number[] }[]): void {
      draws.push(ghosts.map((g) => g.at[1]!));
    }
  } as never,
}));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const X = 64;
const Z = 64;

describe("reduced motion", () => {
  afterAll(() => vi.restoreAllMocks());

  it("the contact's ghost does not bob, and a still world is not drawn again", async () => {
    const media = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
      query.includes("prefers-reduced-motion: reduce") ? ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} } as never) : media(query),
    );
    const world = defaultWorld();
    const [a, b] = pairBrokers(new MockBroker("ana", "1.0.1"), new MockBroker("bob", "1.0.1"));
    b.displayName = "Bob";
    storeWorld(a, []);
    storeWorld(b, []);
    // Ana flies at yaw 0; Bob hovers five blocks in front of her, in the middle of her view.
    const ahead = forward(0, 0);
    const bx = X + 0.5 + ahead[0] * 5;
    const bz = Z + 0.5 + ahead[2] * 5;
    const y = Math.max(topSolid(world, X, Z), topSolid(world, Math.floor(bx), Math.floor(bz))) + 3;
    a.stored.set("me", JSON.stringify([X + 0.5, y, Z + 0.5, 0, 0, 1]));
    const { host } = await openPage(a);
    const bob = await openSide(b);
    await waitFor(() => host.dataset.peer === "here", 5000, "Bob to be here");
    bob.session.move([bx, y, bz, 0, 0]);
    await waitFor(() => (draws.at(-1)?.length ?? 0) > 0, 5000, "Bob's ghost to be drawn");
    // The ghost glides to where Bob is; then nobody moves.
    await sleep(1500);
    const from = draws.length;
    await sleep(1000);
    const still = draws.slice(from);
    const heights = new Set(still.flat().map((h) => h.toFixed(3)));
    expect(heights.size, `the ghost drawn at ${[...heights].join(", ")}`).toBeLessThanOrEqual(1);
    expect(still.length, "draws in a second with nobody moving").toBeLessThanOrEqual(1);
    await bob.close();
    b.shutdown();
  }, 30_000);
});
