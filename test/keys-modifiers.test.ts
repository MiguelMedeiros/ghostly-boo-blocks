// @vitest-environment happy-dom
/**
 * A key pressed with Ctrl, Alt or ⌘ is the browser's or the system's shortcut (Ctrl+F find, Ctrl+E the address bar,
 * ⌘+A select all), not a move in the world: it breaks, places, flies, picks and walks nothing. And on a Mac the keys
 * let go while ⌘ is down send no keyup, so letting go of ⌘ lets go of every key.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { MockBroker } from "./mockBroker.ts";
import { defaultWorld, openPage, topSolid } from "./page.ts";

vi.mock(import("../src/render/renderer.ts"), async (original) => ({
  ...(await original()),
  Renderer: class {
    viewProjection = new Float32Array(16);
    markAll(): void {}
    markCell(): void {}
    rebuild(): number {
      return 0;
    }
    draw(): void {}
  } as never,
}));

const X = 64;
const Z = 64;

const key = (type: "keydown" | "keyup", code: string, mods: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...mods }));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("keys with Ctrl, Alt or ⌘", () => {
  afterAll(() => vi.restoreAllMocks());

  it("do nothing in the world, and ⌘ let go lets go of the keys held with it", async () => {
    const ground = topSolid(defaultWorld(), X, Z);
    const broker = new MockBroker("ana", "1.0.1", false);
    // Standing on the ground, looking straight down at it: Q would break the block underfoot.
    broker.stored.set("me", JSON.stringify([X + 0.5, ground + 1, Z + 0.5, 0, -1.55, 0]));
    const { host } = await openPage(broker);
    const slots = () => [...host.querySelectorAll<HTMLElement>("[aria-pressed]")].filter((b) => b.closest(".hotbar")).map((b) => b.getAttribute("aria-pressed"));
    const fly = host.querySelector<HTMLElement>(".fly")!;
    const before = { slots: slots(), fly: fly.className };

    for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }] as KeyboardEventInit[]) {
      for (const code of ["KeyQ", "KeyE", "KeyF", "Digit3", "Minus"]) {
        key("keydown", code, mods);
        key("keyup", code, mods);
      }
    }
    // A pinch on a trackpad comes as wheel events with ctrlKey, as Ctrl + wheel (the browser's zoom) does.
    const canvas = host.querySelector("canvas")!;
    for (const deltaY of [100, 100, -100]) {
      const wheel = new WheelEvent("wheel", { deltaY, ctrlKey: true, bubbles: true, cancelable: true });
      // happy-dom's WheelEvent is no MouseEvent and drops ctrlKey.
      Object.defineProperty(wheel, "ctrlKey", { value: true });
      canvas.dispatchEvent(wheel);
    }
    // The page counts the changed cells once a second.
    await sleep(1100);
    expect.soft(host.dataset.edits, "no block broken or placed by a shortcut").toBe("0");
    expect.soft(slots(), "no slot picked by a shortcut or a pinch").toEqual(before.slots);
    expect.soft(fly.className, "no flying by a shortcut").toBe(before.fly);

    const pose = async () => {
      window.dispatchEvent(new Event("pagehide"));
      await sleep(50);
      const [x, , z] = JSON.parse(broker.stored.get("me")!) as number[];
      return [x, z];
    };
    const start = await pose();
    // ⌘+W: a Mac never sends W's keyup.
    key("keydown", "MetaLeft", { key: "Meta", metaKey: true });
    key("keydown", "KeyW", { metaKey: true });
    key("keyup", "MetaLeft", { key: "Meta" });
    await sleep(400);
    expect(await pose(), "no walking from ⌘+W").toEqual(start);

    // W held, then ⌘ pressed and W let go under it (no keyup on a Mac), then ⌘ let go: W is up.
    key("keydown", "KeyW");
    await sleep(200);
    key("keydown", "MetaLeft", { key: "Meta", metaKey: true });
    key("keyup", "MetaLeft", { key: "Meta" });
    // The person slows down for a moment, then stands.
    await sleep(500);
    const stopped = await pose();
    expect(stopped, "W walked while held").not.toEqual(start);
    await sleep(500);
    expect(await pose(), "W let go with ⌘").toEqual(stopped);
  }, 30_000);
});
