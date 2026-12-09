// @vitest-environment happy-dom
/**
 * The whole page (src/main.ts) when the client refuses reading the world as it opens (`failed`: the client did not
 * answer, or its storage failed): the page says so and what to do, instead of "Loading the world…" for good.
 */
import { describe, expect, it, vi } from "vitest";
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

describe("a world the client will not read", () => {
  it("says it could not be opened, and how to try again", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const broker = new MockBroker("ana", "1.0.1", false);
    const get = broker.storage.get;
    broker.storage.get = (key) => (key === META_KEY ? Promise.reject(new Error("failed")) : get(key));
    broker.launch();
    (window as { ghostly?: unknown }).ghostly = broker;
    await import("../src/main.ts");
    const host = document.getElementById("app")!;
    await waitFor(() => host.dataset.state === "unreadable", 5_000, "the page to say the world could not be read");
    const alert = host.querySelector<HTMLElement>(".fatal[role=alert]");
    expect(alert?.textContent).toBe(en.unreadable);
  }, 15_000);
});
