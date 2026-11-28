import { afterEach, expect, it } from "vitest";
import { GLASS } from "../src/blocks.ts";
import { Core } from "../src/core.ts";
import { cellOfLocal, stampOf } from "../src/world.ts";
import { MockBroker, pairBrokers } from "./mockBroker.ts";
import { closeSide, openSide, waitFor } from "./helpers.ts";

const open: [MockBroker, Core][] = [];
afterEach(async () => {
  for (const [broker, core] of open.splice(0)) if (broker.isOpen) await closeSide(broker, core);
});

it("a new world mid catch-up never brings the old world's edits into the new world", async () => {
  const [a, b] = pairBrokers();
  const ana = await openSide(a);
  open.push([a, ana]);
  // Ana built alone: 8 sections of 4000 edits each (two sec frames per section).
  let clock = 1;
  for (let s = 0; s < 8; s++) for (let l = 0; l < 4000; l++) ana.world.apply(cellOfLocal(s, l), stampOf(clock++, GLASS));
  await ana.store.flush();
  // The first sec frame goes as usual, but its send answers a little late (a slow channel): until the new world came.
  const send = a.chat.send;
  let held = false;
  a.chat.send = async (value) => {
    await send(value);
    const v = value as { t?: string; e?: string };
    if (!held && v.t === "sec" && (v.e?.length ?? 0) > 20000) {
      held = true;
      await waitFor(() => ana.world.id.seed === 12345, 5000, "the new world at Ana");
    }
  };
  b.launch();
  const bob = new Core(b, {}, { tickMs: 20, flushMs: 100_000, retryMs: 200 });
  open.push([b, bob]);
  await bob.open();
  // Bob has the first frame of a section, not yet its second: he starts a new world.
  await waitFor(() => bob.world.edits.size === 3000, 10_000, "first frame of a section");
  const oldSeed = bob.world.id.seed;
  await bob.newWorld(12345);
  expect(bob.world.id.seed).not.toBe(oldSeed);
  await waitFor(() => ana.world.id.seed === 12345, 5000, "Ana takes the new world");
  await new Promise((r) => setTimeout(r, 800));
  await a.settled();
  await b.settled();
  // Nobody built anything in the new world.
  expect({ bob: bob.world.edits.size, ana: ana.world.edits.size }).toEqual({ bob: 0, ana: 0 });
}, 20_000);
