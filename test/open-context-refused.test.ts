// @vitest-environment happy-dom
/**
 * The whole page (src/main.ts) when the client refuses `context()` as it opens (`failed`: the client did not answer,
 * or the broker went): the page says the world could not be read and what to do, in the browser's language, instead
 * of staying blank for good. Nothing is left half started: no renderer, and no chat listener.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MiniAppApi } from "../src/vendor/miniApp.ts";
import { en, pt } from "../src/strings.ts";
import { waitFor } from "./helpers.ts";
import { MockBroker } from "./mockBroker.ts";

const made = vi.hoisted(() => ({ renderers: 0 }));

vi.mock(import("../src/render/renderer.ts"), async (original) => ({
  ...(await original()),
  Renderer: class {
    viewProjection = new Float32Array(16);
    constructor() {
      made.renderers++;
    }
    markAll(): void {}
    markCell(): void {}
    rebuild(): number {
      return 0;
    }
    draw(): void {}
  } as never,
}));

/** Opens the page on a broker that refuses `context()`; returns the page's host and its live chat listeners. */
async function openRefused(): Promise<{ host: HTMLElement; listening: () => number }> {
  document.body.innerHTML = `<main id="app"></main>`;
  const broker = new MockBroker("ana", "1.0.1", true);
  broker.launch();
  broker.context = () => Promise.reject(new Error("failed"));
  let live = 0;
  const on = broker.chat.on as (event: "message" | "peer", listener: never) => () => void;
  broker.chat.on = ((event: "message" | "peer", listener: never) => {
    const off = on(event, listener);
    live++;
    return () => {
      live--;
      off();
    };
  }) as MiniAppApi["chat"]["on"];
  (window as { ghostly?: unknown }).ghostly = broker;
  vi.resetModules();
  await import("../src/main.ts");
  return { host: document.getElementById("app")!, listening: () => live };
}

afterEach(() => {
  vi.restoreAllMocks();
  made.renderers = 0;
});

describe("a context the client will not give", () => {
  it("says the world could not be read, and how to try again, with nothing left started", async () => {
    const { host, listening } = await openRefused();
    await waitFor(() => host.dataset.state === "unreadable", 5_000, "the page to say the world could not be read");
    const alert = host.querySelector<HTMLElement>(".fatal[role=alert]");
    expect(alert?.textContent).toBe(en.unreadable);
    expect(document.documentElement.lang).toBe("en");
    expect(made.renderers).toBe(0);
    expect(listening()).toBe(0);
  }, 15_000);

  it("says it in the browser's language, since the client gave none", async () => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("pt-BR");
    const { host } = await openRefused();
    await waitFor(() => host.dataset.state === "unreadable", 5_000, "the page to say the world could not be read");
    expect(host.querySelector<HTMLElement>(".fatal[role=alert]")?.textContent).toBe(pt.unreadable);
    expect(document.documentElement.lang).toBe("pt-BR");
    expect(document.title).toBe(pt.title);
  }, 15_000);
});
