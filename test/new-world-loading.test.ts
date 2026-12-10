// @vitest-environment happy-dom
/**
 * New world asked while the world is still being read (the menu is there from the start): it waits for the world to
 * open, and starts nothing when that world could not be opened (made by a newer Boo Blocks, or the read refused), so
 * the world in storage is kept and the page says why.
 */
import { describe, expect, it, vi } from "vitest";
import { Core } from "../src/core.ts";
import { META_KEY } from "../src/store.ts";
import { en } from "../src/strings.ts";
import { waitFor } from "./helpers.ts";
import { MockBroker } from "./mockBroker.ts";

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

/** A world made by a later Boo Blocks (a generator this one lacks). */
const NEWER = JSON.stringify({ v: 1, w: [2, 7, 3] });

/**
 * A broker holding `world` in storage whose read of it waits (a slow client) until `answer` is called: with an error
 * code, the read is refused with it. The read then finds what storage holds at that moment.
 */
function slowBroker(world: string): { broker: MockBroker; answer: (refusal?: string) => void } {
  const broker = new MockBroker("ana", "1.0.1", false);
  broker.stored.set(META_KEY, world);
  let answer!: (refusal?: string) => void;
  const until = new Promise<string | undefined>((resolve) => (answer = resolve));
  const get = broker.storage.get;
  broker.storage.get = async (key) => {
    if (key === META_KEY) {
      const refusal = await until;
      if (refusal) throw new Error(refusal);
    }
    return get(key);
  };
  return { broker, answer };
}

function opened(broker: MockBroker): Core {
  broker.launch();
  return new Core(broker, {}, { tickMs: 20, flushMs: 50, retryMs: 200 });
}

const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

describe("New world while the world is being read", () => {
  it("keeps a world made by a newer Boo Blocks: nothing is started or written", async () => {
    const { broker, answer } = slowBroker(NEWER);
    const core = opened(broker);
    const opening = core.open();
    const started = core.newWorld(4242);
    await tick();
    answer();
    await opening;
    const done = await started;
    expect(broker.stored.get(META_KEY)).toBe(NEWER);
    expect([...broker.stored.keys()]).toEqual([META_KEY]);
    expect(core.newer).toBe(true);
    expect(core.world.id.seed).not.toBe(4242);
    expect(done).toBe(false);
    await core.close();
  });

  it("writes nothing when the read is refused", async () => {
    const stored = JSON.stringify({ v: 1, w: [1, 7, 3] });
    const { broker, answer } = slowBroker(stored);
    const core = opened(broker);
    const opening = core.open();
    const started = core.newWorld(4242);
    await tick();
    answer("failed");
    await expect(opening).rejects.toThrow("failed");
    const done = await started;
    expect(broker.stored.get(META_KEY)).toBe(stored);
    expect(done).toBe(false);
  });

  it("starts the new world once a world it can draw is open, after the stored one", async () => {
    const { broker, answer } = slowBroker(JSON.stringify({ v: 1, w: [1, 7, 3] }));
    const core = opened(broker);
    const opening = core.open();
    const started = core.newWorld(4242);
    await tick();
    answer();
    await opening;
    const done = await started;
    expect(core.world.id).toEqual({ generator: 1, seed: 4242, epoch: 4 });
    expect(JSON.parse(broker.stored.get(META_KEY)!)).toEqual({ v: 1, w: [1, 4242, 4] });
    expect(done).toBe(true);
    await core.close();
  });

  it("after the world opened, starts the new world at once, as before", async () => {
    const broker = new MockBroker("ana", "1.0.1", false);
    broker.stored.set(META_KEY, JSON.stringify({ v: 1, w: [1, 7, 3] }));
    const core = opened(broker);
    await core.open();
    await core.newWorld(4242);
    expect(core.world.id).toEqual({ generator: 1, seed: 4242, epoch: 4 });
    expect(JSON.parse(broker.stored.get(META_KEY)!)).toEqual({ v: 1, w: [1, 4242, 4] });
    await core.close();
  });
});

describe("the page: Start a new world clicked while a newer world is being read", () => {
  it("says the world was made by a newer Boo Blocks, and keeps it", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const { broker, answer } = slowBroker(NEWER);
    broker.launch();
    (window as { ghostly?: unknown }).ghostly = broker;
    await import("../src/main.ts");
    const host = document.getElementById("app")!;
    const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
    await waitFor(() => button("Menu") !== undefined, 5_000, "the menu");
    button("Menu")!.click();
    button(en.newWorld)!.click();
    button(en.newWorldYes)!.click();
    await tick();
    answer();
    await waitFor(() => host.dataset.state !== undefined, 5_000, "the page to open");
    await tick(300);
    expect(host.dataset.state).toBe("newer");
    expect(host.querySelector<HTMLElement>(".fatal[role=alert]")?.textContent).toBe(en.newer);
    expect(broker.stored.get(META_KEY)).toBe(NEWER);
  }, 15_000);
});
