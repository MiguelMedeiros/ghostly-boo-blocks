/**
 * The most a world keeps (MAX_EDITS changes, in pages) and the person's pose fit the client's 5 MiB per chat, counted as
 * the client counts it (src/vendor/miniApp.ts): a bigger MAX_EDITS or a fatter page would leave a world Storage full
 * before the game says the world is full.
 */
import { describe, expect, it } from "vitest";
import { BRICK } from "../src/blocks.ts";
import { Limiter } from "../src/limiter.ts";
import { WorldStore } from "../src/store.ts";
import { MINI_APP_LIMITS } from "../src/vendor/miniApp.ts";
import { MAX_EDITS, stampOf, World } from "../src/world.ts";
import { MockBroker } from "./mockBroker.ts";

describe("storage budget", () => {
  it("keeps a full world and the pose in the client's 5 MiB", async () => {
    const broker = new MockBroker("ana", "0.1.0", false);
    const world = new World();
    const store = new WorldStore(broker, new Limiter(), world);
    world.onEdit = (cell) => store.track(cell);
    await store.load();
    broker.stored.set("me", JSON.stringify([127.123456789, 41.123456789, 127.123456789, -3.141592653, 1.570796326, 0]));
    for (let i = 0; i < MAX_EDITS; i++) world.apply(i, stampOf(i + 1, BRICK));
    await store.flush();
    expect(store.storageFull).toBe(false);
    expect(store.pending).toBe(false);
    expect(broker.usedBytes()).toBeLessThanOrEqual(MINI_APP_LIMITS.storageScopeBytes);
  }, 60_000);
});
