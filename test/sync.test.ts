import { afterEach, describe, expect, it } from "vitest";
import { BRICK, GLASS, PLANKS, STONE } from "../src/blocks.ts";
import { RECORDS_PER_FRAME } from "../src/codec.ts";
import { Core, type CoreHooks } from "../src/core.ts";
import { Limiter } from "../src/limiter.ts";
import { tagOf } from "../src/protocol.ts";
import { META_KEY, WorldStore } from "../src/store.ts";
import { SECTION_COUNT, stampOf, World } from "../src/world.ts";
import { cellIndex, GENERATOR } from "../src/terrain.ts";
import { MockBroker, pairBrokers } from "./mockBroker.ts";
import { closeSide, converged, openSide, waitFor } from "./helpers.ts";

const open: [MockBroker, Core][] = [];
async function side(broker: MockBroker, hooks?: CoreHooks): Promise<Core> {
  const core = await openSide(broker, hooks);
  open.push([broker, core]);
  return core;
}
afterEach(async () => {
  for (const [broker, core] of open.splice(0)) if (broker.isOpen) await closeSide(broker, core);
});

describe("building together", () => {
  it("shows each side's edits to the other live, and the contact's name and position", async () => {
    const [a, b] = pairBrokers();
    a.displayName = "Ana";
    const ana = await side(a);
    const bob = await side(b);
    await waitFor(() => bob.session.contact?.name === "Ana", 2000, "Ana's name");
    expect(ana.place(60, 40, 60, BRICK)).toBe(true);
    expect(bob.place(61, 40, 60, GLASS)).toBe(true);
    ana.session.move([60.5, 41, 60.5, 1, 0]);
    await waitFor(() => converged(ana, bob), 2000, "both worlds to match");
    expect(bob.world.get(60, 40, 60)).toBe(BRICK);
    expect(ana.world.get(61, 40, 60)).toBe(GLASS);
    await waitFor(() => bob.session.contact?.pose?.[3] === 1, 2000, "Ana's pose");
    expect(a.overLimit + b.overLimit).toBe(0);
  });

  it("takes the edits of a contact who turned round many times, facing the same way", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    const bob = await side(b);
    await waitFor(() => ana.session.state === "here" && bob.session.state === "here");
    // 160 turns to the left, as Boo Blocks 1.0.1 sent it: the yaw added up and was never brought back.
    ana.session.move([60.5, 41, 60.5, 160 * 2 * Math.PI + 1, 0]);
    expect(ana.place(60, 40, 60, BRICK)).toBe(true);
    await waitFor(() => bob.world.get(60, 40, 60) === BRICK, 2000, "Ana's brick at Bob's");
    await waitFor(() => bob.session.contact?.pose !== undefined, 2000, "Ana's pose");
    expect(bob.session.contact!.pose![3]).toBeCloseTo(1, 2);
    expect(bob.session.counts.dropped).toBe(0);
  });

  it("converges when both change the same block at the same moment", async () => {
    const [a, b] = pairBrokers();
    a.latency = b.latency = 30;
    const ana = await side(a);
    const bob = await side(b);
    await waitFor(() => ana.session.state === "here" && bob.session.state === "here");
    for (let i = 0; i < 20; i++) {
      ana.place(50 + i, 45, 50, BRICK);
      bob.place(50 + i, 45, 50, i % 2 ? GLASS : STONE);
    }
    await waitFor(() => converged(ana, bob), 3000, "both worlds to match");
    expect(ana.world.get(50, 45, 50)).toBe(bob.world.get(50, 45, 50));
  });

  it("gives a contact who opens later what was built alone, and merges what both built apart", async () => {
    const [a, b] = pairBrokers();
    let ana = await side(a);
    for (let i = 0; i < 30; i++) ana.place(10 + i, 50, 10, PLANKS);
    await closeSide(a, ana);
    let bob = await side(b);
    for (let i = 0; i < 30; i++) bob.place(10 + i, 51, 12, BRICK);
    // The same cell, built by both while apart: Bob's later clock wins on both sides.
    bob.place(10, 50, 10, GLASS);
    await closeSide(b, bob);
    ana = await side(a);
    bob = await side(b);
    await waitFor(() => converged(ana, bob), 3000, "both worlds to match");
    expect(ana.world.get(39, 51, 12)).toBe(BRICK);
    expect(bob.world.get(39, 50, 10)).toBe(PLANKS);
    expect(ana.world.get(10, 50, 10)).toBe(bob.world.get(10, 50, 10));
  });

  it("finds the same world again after a reload", async () => {
    const [a, b] = pairBrokers();
    let ana = await side(a);
    const bob = await side(b);
    ana.place(64, 50, 64, BRICK);
    bob.place(65, 50, 64, GLASS);
    await waitFor(() => converged(ana, bob), 2000);
    await closeSide(a, ana);
    ana = await side(a);
    expect(ana.world.get(64, 50, 64)).toBe(BRICK);
    expect(ana.world.get(65, 50, 64)).toBe(GLASS);
    await waitFor(() => converged(ana, bob), 2000);
  });

  it("catches up thousands of edits under the broker's rate, in frames under 32 KiB", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    let n = 0;
    for (let x = 0; x < 128 && n < 12_000; x++) for (let z = 0; z < 128 && n < 12_000; z += 1) if (ana.place(x, 58 + (x % 3), z, STONE)) n++;
    await ana.store.flush();
    const bob = await side(b);
    await waitFor(() => converged(ana, bob), 15_000, "Bob to have every edit");
    expect(bob.world.edits.size).toBe(12_000);
    expect(a.overLimit + b.overLimit).toBe(0);
  }, 30_000);

  it("catches up in the end when the channel has no room for some frames while the contact is there", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    let n = 0;
    for (let x = 0; x < 128 && n < 9000; x++) for (let z = 0; z < 128 && n < 9000; z++) if (ana.place(x, 59, z, STONE)) n++;
    await ana.store.flush();
    let refused = 0;
    a.noRoom = (v) => (v as { t?: string }).t === "sec" && refused++ < 3;
    const bob = await side(b);
    await waitFor(() => converged(ana, bob), 15_000, "Bob to have every edit after the retry");
    expect(refused).toBeGreaterThanOrEqual(3);
    expect(a.overLimit + b.overLimit).toBe(0);
  }, 30_000);

  it("catches up in the end when the client answers a full channel with too-fast", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    let n = 0;
    for (let x = 0; x < 128 && n < 9000; x++) for (let z = 0; z < 128 && n < 9000; z++) if (ana.place(x, 59, z, STONE)) n++;
    await ana.store.flush();
    let refused = 0;
    a.noRoomCode = "too-fast";
    a.noRoom = (v) => (v as { t?: string }).t === "sec" && refused++ < 3;
    const bob = await side(b);
    await waitFor(() => converged(ana, bob), 15_000, "Bob to have every edit after the retry");
    expect(refused).toBeGreaterThanOrEqual(3);
    expect(a.overLimit + b.overLimit).toBe(0);
  }, 30_000);

  it("sends an edit again whose tick the client refused with too-fast", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    const bob = await side(b);
    await waitFor(() => converged(ana, bob), 2000);
    // Both hellos answered, so no section of the catch-up carries the edit instead.
    await waitFor(() => a.sent.some((v) => (v as { t?: string }).t === "hello") && b.sent.some((v) => (v as { t?: string }).t === "hello"), 2000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    let refused = 0;
    a.noRoomCode = "too-fast";
    a.noRoom = (v) => (v as { t?: string; e?: string }).t === "tick" && (v as { e?: string }).e !== undefined && refused++ < 1;
    expect(ana.place(70, 59, 70, STONE)).toBe(true);
    await waitFor(() => converged(ana, bob), 3000, "Bob to have the refused edit");
    expect(refused).toBe(1);
  }, 10_000);

  it("takes the contact's new world, and drops the edits of the old one", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    const bob = await side(b);
    bob.place(64, 50, 64, BRICK);
    await waitFor(() => converged(ana, bob), 2000);
    await ana.newWorld(4242);
    await waitFor(() => bob.world.id.seed === 4242 && converged(ana, bob), 3000, "Bob to take the new world");
    expect(bob.world.edits.size).toBe(0);
    expect(bob.world.id.epoch).toBe(1);
    ana.place(10, 55, 10, GLASS);
    await waitFor(() => bob.world.get(10, 55, 10) === GLASS, 2000);
    // Bob reloads and finds the new world, not the old.
    await closeSide(b, bob);
    const again = await side(b);
    expect(again.world.id.seed).toBe(4242);
    expect(again.world.get(10, 55, 10)).toBe(GLASS);
  });

  it("drops a hostile contact's frames and keeps working", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    const bob = await side(b);
    await waitFor(() => ana.session.state === "here");
    const before = ana.world.edits.size;
    for (const frame of [{ t: "tick", w: [1, 1, 1] }, { t: "sec", w: [1, 27404, 0], k: 1, e: "%%%" }, { t: "hello" }, "x", null, { t: "tick", w: [1, 27404, 0], p: [0, 0, 0, 0, 99] }]) a.inject(frame);
    await a.settled();
    expect(ana.world.edits.size).toBe(before);
    expect(ana.session.counts.dropped).toBe(5);
    bob.place(3, 50, 3, BRICK);
    await waitFor(() => ana.world.get(3, 50, 3) === BRICK, 2000);
  });

  it("speaks protocol 1, so a contact on Boo Blocks 1.0.1 is not told to update", async () => {
    const [a, b] = pairBrokers();
    await side(a);
    await side(b);
    await waitFor(() => a.sent.some((v) => (v as { t?: string }).t === "hello"), 2000, "Ana's hello");
    for (const v of a.sent) if ((v as { t?: string }).t === "hello") expect((v as { p?: number }).p).toBe(1);
  });

  it("keeps its world when the contact's comes from a later ground generator, and says to update", async () => {
    const [a, b] = pairBrokers();
    let incompatible = "";
    a.launch();
    const ana = new Core(a, { onIncompatible: (version) => (incompatible = version) }, { tickMs: 20, flushMs: 50, retryMs: 200 });
    await ana.open();
    open.push([a, ana]);
    await side(b);
    await waitFor(() => ana.session.state === "here");
    const id = { ...ana.world.id };
    ana.place(64, 50, 64, BRICK);
    // A newer world (a higher epoch) of a generator this version does not have.
    a.inject({ t: "hello", p: 1, v: "9.0.0", w: [GENERATOR + 1, 7, id.epoch + 5], h: Array(SECTION_COUNT).fill(0) });
    await a.settled();
    await waitFor(() => incompatible === "9.0.0", 2000, "the update notice");
    expect(ana.world.id).toEqual(id);
    expect(ana.world.get(64, 50, 64)).toBe(BRICK);
    await ana.store.flush();
    expect(JSON.parse(a.stored.get(META_KEY)!).w).toEqual([id.generator, id.seed, id.epoch]);
  });

  it("does not show a contact who left as here when a late tick of theirs arrives", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    const bob = await side(b);
    await waitFor(() => ana.session.counts.received > 0 && bob.session.counts.received > 0);
    await closeSide(b, bob);
    await waitFor(() => ana.session.state === "waiting");
    a.inject({ t: "tick", w: tagOf(ana.world.id), p: [60, 41, 60, 0, 0] });
    await a.settled();
    expect(ana.session.state).toBe("waiting");
    expect(ana.session.contact).toBeNull();
  });

  it("shows a small step of the contact at once, and a contact standing still to one who comes later", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    let bob = await side(b);
    ana.session.move([60.5, 41, 60.5, 1, 0]);
    await waitFor(() => bob.session.contact?.pose?.[0] === 60.5, 2000, "Ana's pose");
    // Half a block: seen at the next tick, not a second later.
    ana.session.move([61, 41, 60.5, 1, 0]);
    await waitFor(() => bob.session.contact?.pose?.[0] === 61, 400, "Ana's step");
    // Ana stands still; Bob opens Boo Blocks again and still sees where she is.
    await closeSide(b, bob);
    bob = await side(b);
    await waitFor(() => bob.session.contact?.pose?.[0] === 61, 2500, "Ana's pose after Bob came back");
  });

  it("catches up a section with more edits than one frame carries", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    let n = 0;
    // One 16-block section, nearly full: more than RECORDS_PER_FRAME edits, sent in two frames.
    for (let y = 48; y < 62; y++) for (let x = 16; x < 32; x++) for (let z = 16; z < 32; z++) if (ana.place(x, y, z, ana.world.get(x, y, z) === STONE ? BRICK : STONE)) n++;
    expect(n).toBeGreaterThan(RECORDS_PER_FRAME);
    await ana.store.flush();
    const bob = await side(b);
    await waitFor(() => converged(ana, bob), 10_000, "Bob to have the whole section");
    expect(bob.world.edits.size).toBe(n);
  }, 20_000);

  it("New world: an edit made just before it does not show up in the contact's new world", async () => {
    const [a, b] = pairBrokers();
    a.launch();
    // Ana's ticks are driven by hand, so the edit is still waiting to go when New world starts.
    const ana = new Core(a, {}, { tickMs: 60_000, flushMs: 50, retryMs: 200 });
    await ana.open();
    open.push([a, ana]);
    const bob = await side(b);
    await waitFor(() => converged(ana, bob) && ana.session.state === "here" && bob.session.state === "here");
    ana.place(64, 50, 64, BRICK);
    await ana.newWorld(4242);
    await waitFor(() => bob.world.id.seed === 4242, 3000, "Bob to take the new world");
    await ana.session.tick();
    await b.settled();
    expect(bob.world.edits.size).toBe(0);
    expect(converged(ana, bob)).toBe(true);
  });

  it("New world from the contact: an edit made just before it here does not show up in the new world", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    b.launch();
    const bob = new Core(b, {}, { tickMs: 60_000, flushMs: 50, retryMs: 200 });
    await bob.open();
    open.push([b, bob]);
    await waitFor(() => converged(ana, bob) && ana.session.state === "here" && bob.session.state === "here");
    bob.place(64, 50, 64, BRICK);
    await ana.newWorld(4242);
    await waitFor(() => bob.world.id.seed === 4242, 3000, "Bob to take the new world");
    await bob.session.tick();
    await a.settled();
    expect(ana.world.edits.size).toBe(0);
    expect(converged(ana, bob)).toBe(true);
  });

  it("New world: an edit made while it starts reaches the contact", async () => {
    const [a, b] = pairBrokers();
    let ana: Core | null = null;
    // Right after the world is reset here, before the contact is told: the edit can only reach them in the catch-up.
    ana = await side(a, { onWorld: (id) => void (id.seed === 4242 && queueMicrotask(() => ana!.place(10, 55, 10, GLASS))) });
    const bob = await side(b);
    await waitFor(() => converged(ana, bob));
    await ana.newWorld(4242);
    await waitFor(() => bob.world.id.seed === 4242 && bob.world.get(10, 55, 10) === GLASS, 3000, "Bob to have the edit in the new world");
    expect(converged(ana, bob)).toBe(true);
  });

  it("plays alone, out of a chat, and keeps the world", async () => {
    const solo = new MockBroker("ana", "0.1.0", false);
    let core = await side(solo);
    expect(core.session.state).toBe("alone");
    core.place(20, 50, 20, BRICK);
    await closeSide(solo, core);
    core = await side(solo);
    expect(core.world.get(20, 50, 20)).toBe(BRICK);
    expect(solo.sent.length).toBe(0);
  });

  it("loses no edit when a frame is lost: the next open catches up", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    let bob = await side(b);
    // Both hellos are in: nothing more would carry the edit but its tick.
    await waitFor(() => ana.session.counts.received > 0 && bob.session.counts.received > 0);
    await new Promise((r) => setTimeout(r, 50));
    a.drop = () => true;
    ana.place(30, 50, 30, BRICK);
    await new Promise((r) => setTimeout(r, 100));
    expect(bob.world.get(30, 50, 30)).not.toBe(BRICK);
    a.drop = () => false;
    await closeSide(b, bob);
    bob = await side(b);
    await waitFor(() => bob.world.get(30, 50, 30) === BRICK, 2000);
    expect(cellIndex(30, 50, 30)).toBeGreaterThan(0);
  });
});

describe("New world, when storage is cut short", () => {
  /** Bob's storage holds a world of 12 000 edits in three pages. */
  async function bobsOldWorld(b: MockBroker): Promise<void> {
    const world = new World();
    const store = new WorldStore(b, new Limiter(), world);
    world.onEdit = (cell) => store.track(cell);
    await store.load();
    for (let i = 0; i < 12_000; i++) world.apply(i, stampOf(i + 1, BRICK));
    await store.flush();
  }

  it("a reload while taking the contact's new world finds it without the old edits", async () => {
    const [a, b] = pairBrokers();
    await bobsOldWorld(b);
    a.stored.set(META_KEY, JSON.stringify({ v: 1, w: [1, 4242, 1] }));
    let writes = 0;
    // Bob's page goes right after his first write for the new world.
    b.hang = () => ++writes > 1;
    await side(a);
    b.launch();
    const bob = new Core(b, {}, { tickMs: 20, flushMs: 50 });
    await bob.open();
    expect(bob.world.edits.size).toBe(12_000);
    await waitFor(() => writes > 1, 5000, "Bob to start taking the new world");
    void bob.close();
    b.shutdown();
    const next = new MockBroker("bob");
    for (const [key, value] of b.stored) next.stored.set(key, value);
    const world = new World();
    const again = new WorldStore(next, new Limiter(), world);
    expect(await again.load()).toBe("loaded");
    expect(world.id).toEqual({ generator: 1, seed: 4242, epoch: 1 });
    expect(world.edits.size).toBe(0);
    expect([...next.stored.keys()]).toEqual([META_KEY]);
  }, 20_000);

  it("New world still tells the contact when deleting an old page fails", async () => {
    const [a, b] = pairBrokers();
    const ana = await side(a);
    const bob = await side(b);
    for (let i = 0; i < 5; i++) ana.place(10 + i, 50, 10, PLANKS);
    await waitFor(() => converged(ana, bob) && a.stored.has("p0"), 2000, "Ana's edits stored and with Bob");
    a.fail = (op) => (op === "delete" ? "failed" : null);
    await ana.newWorld(4242);
    expect(ana.store.failed).toBe(true);
    await waitFor(() => bob.world.id.seed === 4242, 3000, "Bob to take the new world");
    expect(bob.world.edits.size).toBe(0);
    a.fail = () => null;
    ana.place(10, 55, 10, GLASS);
    await waitFor(() => bob.world.get(10, 55, 10) === GLASS, 2000);
    await closeSide(a, ana);
    const again = await side(a);
    expect(again.world.id.seed).toBe(4242);
    expect(again.world.edits.size).toBe(1);
  });
});
