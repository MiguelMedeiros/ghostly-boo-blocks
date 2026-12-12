// @vitest-environment happy-dom
/**
 * A world where nobody moves costs nothing at each frame: alone, the frame loop hides the contact's name tag, and
 * writing `hidden` again on a tag already hidden made the browser work out the page's styles again at every frame.
 */
import { describe, expect, it, vi } from "vitest";
import { MockBroker } from "./mockBroker.ts";
import { openPage, storeWorld } from "./page.ts";

let frames = 0;

vi.mock(import("../src/render/renderer.ts"), async (original) => ({
  ...(await original()),
  Renderer: class {
    viewProjection = new Float32Array(16);
    viewProjectionFor(): Float32Array {
      return new Float32Array(16);
    }
    markAll(): void {}
    markCell(): void {}
    rebuild(): number {
      frames++;
      return 0;
    }
    draw(): void {}
  } as never,
}));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("an idle frame", () => {
  it("alone, leaves the hidden name tag alone", async () => {
    const broker = new MockBroker("ana", "1.0.1");
    storeWorld(broker, []);
    broker.stored.set("me", JSON.stringify([64.5, 60, 64.5, 0, 0, 1]));
    const { host } = await openPage(broker);
    const tag = host.querySelector<HTMLElement>(".name-tag")!;
    await sleep(300);
    expect(tag.hidden).toBe(true);
    const writes: string[] = [];
    const observer = new MutationObserver((records) => writes.push(...records.map((r) => `${r.type} ${r.attributeName ?? ""}`)));
    observer.observe(tag, { attributes: true, childList: true, characterData: true, subtree: true });
    const from = frames;
    await sleep(500);
    observer.disconnect();
    expect(frames - from, "frames run").toBeGreaterThan(5);
    expect(writes, "changes to the name tag").toEqual([]);
    expect(tag.hidden).toBe(true);
  }, 30_000);
});
