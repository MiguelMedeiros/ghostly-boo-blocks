import { expect, test } from "@playwright/test";
import { GROUND_HEX } from "../ground.ts";
import { appData, Chat, type Side } from "./harness.ts";

/** The app has WebGL 2 here (WebKit on a Linux machine without a GPU may not); the specs that draw need it. */
async function drawing(side: Side): Promise<boolean> {
  return (await appData(side, "state")) === "ready";
}

async function edits(side: Side): Promise<number> {
  return Number(await appData(side, "edits"));
}

/** Spots on the world, as fractions of its size, low enough to point at the ground in front, above the hotbar. */
const SPOTS: [number, number][] = [[0.5, 0.8], [0.5, 0.72], [0.42, 0.78], [0.58, 0.78], [0.5, 0.66], [0.35, 0.8], [0.65, 0.8], [0.5, 0.6], [0.3, 0.7], [0.7, 0.7]];

/** Whether a spot of the world is the world itself, not a button over it (a phone's touch buttons cover some). */
async function open(side: Side, position: { x: number; y: number }): Promise<boolean> {
  return side.frame.locator("canvas.view").evaluate((canvas, { x, y }) => {
    const rect = canvas.getBoundingClientRect();
    return document.elementFromPoint(rect.left + x, rect.top + y) === canvas;
  }, position);
}

/**
 * Breaks (left) or places (right) a block, or taps one on a phone: a person starts a few blocks from the middle at
 * random, so the spot that reaches a block differs; this tries spots until a cell changes.
 */
async function build(side: Side, action: "left" | "right" | "tap"): Promise<void> {
  const view = side.frame.locator("canvas.view");
  const box = (await view.boundingBox())!;
  const before = await edits(side);
  for (let round = 0; round < 5; round++) {
    for (const [fx, fy] of SPOTS) {
      const position = { x: Math.round(box.width * fx), y: Math.round(box.height * fy) };
      // A click on a covered spot would wait for the button to move away until the test times out.
      if (!(await open(side, position))) continue;
      if (action === "tap") await view.tap({ position });
      else await view.click({ position, button: action });
      try {
        await expect.poll(() => edits(side), { timeout: 700 }).toBeGreaterThan(before);
        return;
      } catch {
        // Nothing within reach there: the next spot.
      }
    }
    // Facing the sea or a slope down: look further down and try again.
    await view.focus();
    await side.page.keyboard.down("ArrowDown");
    await side.page.waitForTimeout(250);
    await side.page.keyboard.up("ArrowDown");
    await side.page.keyboard.down("ArrowLeft");
    await side.page.waitForTimeout(400);
    await side.page.keyboard.up("ArrowLeft");
  }
  throw new Error(`${side.name}: no block within reach`);
}

/** Closes the help shown on a first open, and gives the world the keyboard. */
async function dismissHelp(side: Side): Promise<void> {
  const close = side.frame.getByRole("button", { name: /^(Close|Fechar)$/ });
  if (await close.isVisible()) await close.click();
}

test("draws the same ground as Node, in the runner's sandbox, with no CSP violation", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  expect(await appData(ana, "ground")).toBe(GROUND_HEX);
  await expect(ana.frame.locator(".status")).toHaveText("Just you here. Open Boo Blocks in a chat to build with a contact.");
  await expect(ana.frame.getByRole("dialog")).toBeVisible();
  await dismissHelp(ana);
  await ana.page.waitForTimeout(500);
  expect(await ana.frame.evaluate(() => (window as unknown as { __violations: string[] }).__violations)).toEqual([]);
  await ana.close();
});

test("a block picked with the mouse leaves the keys to the world: Space still flies up", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  await dismissHelp(ana);
  const view = ana.frame.locator("canvas.view");
  // Where the person stands, as the app keeps it (on a first open at once, then every 5 s).
  const height = () => (JSON.parse(ana.storage.get("me") ?? "null") as number[] | null)?.[1] ?? NaN;
  await expect.poll(height).not.toBeNaN();
  const start = height();
  const stone = ana.frame.getByRole("button", { name: "Stone", exact: true });
  await stone.click();
  await expect(stone).toHaveClass(/\bselected\b/);
  await expect(view).toBeFocused();
  // Fly, then hold Space to go up: the slot clicked last must not take the key for itself.
  await ana.page.keyboard.press("KeyF");
  await ana.page.keyboard.down("Space");
  await ana.page.waitForTimeout(1000);
  await ana.page.keyboard.up("Space");
  await expect.poll(height, { timeout: 8000 }).toBeGreaterThan(start + 3);
  // Picked by keyboard, the slot keeps the focus, so Tab goes on from there.
  const dirt = ana.frame.getByRole("button", { name: "Dirt", exact: true });
  await dirt.focus();
  await ana.page.keyboard.press("Space");
  await expect(dirt).toHaveClass(/\bselected\b/);
  await expect(dirt).toBeFocused();
  await ana.close();
});

test("the menu closed with the mouse leaves the keys to the world: Space does not open it again", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false });
  await dismissHelp(ana);
  const view = ana.frame.locator("canvas.view");
  const menu = ana.frame.getByRole("button", { name: "Menu", exact: true });
  const newWorld = ana.frame.getByRole("button", { name: "New world", exact: true });
  await menu.click();
  await expect(newWorld).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await menu.click();
  await expect(newWorld).toBeHidden();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(view).toBeFocused();
  await ana.page.keyboard.press("Space");
  await expect(newWorld).toBeHidden();
  // Closed by keyboard, ⋯ keeps the focus, so Tab goes on from there.
  await menu.focus();
  await ana.page.keyboard.press("Enter");
  await expect(newWorld).toBeVisible();
  await ana.page.keyboard.press("Enter");
  await expect(newWorld).toBeHidden();
  await expect(menu).toBeFocused();
  await ana.close();
});

test("the wheel picks a block a notch at a time: a trackpad swipe moves a slot or two, sideways goes forward", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  await dismissHelp(ana);
  const slot = () => ana.frame.locator(".hotbar .slot").evaluateAll((slots) => slots.findIndex((s) => s.classList.contains("selected")));
  const box = (await ana.frame.locator("canvas.view").boundingBox())!;
  await ana.page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  expect(await slot()).toBe(0);
  // A mouse notch: one slot.
  await ana.page.mouse.wheel(0, 100);
  await expect.poll(slot).toBe(1);
  // A short trackpad swipe, 20 events of 4 px: a slot or two, not 20. Sent in one go in the page, so no two of them
  // can land 200 ms apart on a slow runner (that would start a new turn and move a slot each).
  await ana.page.waitForTimeout(400);
  await ana.frame.locator("canvas.view").evaluate((canvas) => {
    for (let i = 0; i < 20; i++) canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 4, bubbles: true, cancelable: true }));
  });
  await ana.page.waitForTimeout(100);
  const after = await slot();
  expect(after).toBeGreaterThanOrEqual(2);
  expect(after).toBeLessThanOrEqual(3);
  // Sideways (as Shift + wheel arrives in Chromium and on macOS): forward, not back.
  await ana.page.waitForTimeout(400);
  await ana.page.mouse.wheel(60, 0);
  await expect.poll(slot).toBe(after + 1);
  await ana.close();
});

test("its dialogs are named, and one the person opens takes the keyboard, keeps Tab in it and gives it back to the world", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  const view = ana.frame.locator("canvas.view");
  // The first open's help: named by its heading, and it leaves the focus where it was.
  const help = ana.frame.getByRole("dialog", { name: "How to play" });
  await expect(help).toBeVisible();
  await expect(help).toHaveAttribute("aria-modal", "true");
  expect(await ana.frame.evaluate(() => document.activeElement?.closest("[role=dialog]") ?? null)).toBeNull();
  await dismissHelp(ana);
  await expect(view).toBeFocused();

  // Opened with the ? button: Close has the keyboard, and Escape gives it back to the world.
  await ana.frame.getByRole("button", { name: "How to play" }).click();
  const close = help.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();
  // Tab stays in it: not on to the hotbar behind.
  await ana.page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await ana.page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  await ana.page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(view).toBeFocused();

  // New world, from the menu: named, described by its question, Cancel has the keyboard, and Enter on it goes back.
  await ana.frame.getByRole("button", { name: "Menu" }).click();
  await ana.frame.getByRole("button", { name: "New world" }).click();
  const confirm = ana.frame.getByRole("dialog", { name: "New world" });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveAttribute("aria-modal", "true");
  await expect(confirm).toHaveAccessibleDescription("Start a new world? Everything built here goes, for your contact too.");
  const cancel = confirm.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  // Tab and Shift+Tab go round its two buttons.
  await ana.page.keyboard.press("Tab");
  await expect(confirm.getByRole("button", { name: "Start a new world" })).toBeFocused();
  await ana.page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await ana.page.keyboard.press("Shift+Tab");
  await expect(confirm.getByRole("button", { name: "Start a new world" })).toBeFocused();
  await ana.page.keyboard.press("Shift+Tab");
  await expect(cancel).toBeFocused();
  await ana.page.keyboard.press("Enter");
  await expect(confirm).toBeHidden();
  await expect(view).toBeFocused();
  await ana.close();
});

test("breaks and places blocks with the mouse, and keeps them after a reload", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  await dismissHelp(ana);
  await build(ana, "left");
  await build(ana, "right");
  await ana.frame.locator(".hotbar .slot").nth(6).click();
  await build(ana, "right");
  const made = await edits(ana);
  expect(made).toBeGreaterThanOrEqual(3);
  await ana.page.waitForTimeout(1500);
  await ana.reload();
  expect(await edits(ana)).toBe(made);
  expect(ana.overLimit).toBe(0);
  await ana.close();
});

test("a click with the wheel or a side button of the mouse breaks nothing", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  await dismissHelp(ana);
  const view = ana.frame.locator("canvas.view");
  const box = (await view.boundingBox())!;
  // Playwright's mouse has no side buttons: the back button's events, made in the frame (its own coordinates).
  const back = (type: string, clientX: number, clientY: number) => view.dispatchEvent(type, { pointerId: 7, pointerType: "mouse", button: 3, buttons: type === "pointerdown" ? 8 : 0, clientX, clientY });
  const left = await view.evaluate((el) => el.getBoundingClientRect().left);
  const top = await view.evaluate((el) => el.getBoundingClientRect().top);
  for (const [fx, fy] of SPOTS) {
    const position = { x: Math.round(box.width * fx), y: Math.round(box.height * fy) };
    await view.click({ position, button: "middle" });
    await back("pointerdown", left + position.x, top + position.y);
    await back("pointerup", left + position.x, top + position.y);
  }
  await ana.page.waitForTimeout(1000);
  expect(await edits(ana)).toBe(0);
  // The same spots reach blocks: the main button breaks one.
  await build(ana, "left");
  await ana.close();
});

test("two people build in one world, see each other's name, and find it again after reopening", async ({ browser }) => {
  test.setTimeout(150_000);
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { displayName: "Ana" });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  await expect(ana.frame.locator(".status")).toHaveText("Waiting for your contact to open Boo Blocks");
  const bob = await chat.open("bob", { displayName: "Bob", locale: "pt-BR" });
  await expect(bob.frame.locator(".status")).toHaveText("Construindo com Ana");
  await expect(ana.frame.locator(".status")).toHaveText("Building with Bob");
  await dismissHelp(ana);
  await dismissHelp(bob);

  // Both build at once, from where they start.
  const anaView = ana.frame.locator("canvas.view");
  await build(ana, "left");
  await build(bob, "left");
  await build(ana, "right");
  await build(bob, "right");
  // And at the same moment: each breaks the block in the middle of their view (Q).
  await Promise.all([ana.frame.locator("canvas.view").press("KeyQ"), bob.frame.locator("canvas.view").press("KeyQ")]);
  await expect.poll(() => edits(ana)).toBeGreaterThanOrEqual(3);
  await expect.poll(async () => (await edits(bob)) === (await edits(ana))).toBe(true);
  // Let the last ticks land, then the count both hold.
  await ana.page.waitForTimeout(600);
  await expect.poll(async () => (await edits(bob)) === (await edits(ana))).toBe(true);
  const together = await edits(ana);

  // Ana walks ahead of Bob: he sees her ghost and her name over it.
  await anaView.focus();
  // Both start facing the same way, each up to 3 blocks from the middle at random, so she may start 6 behind him; and a
  // slow page (a few frames a second without a GPU) walks less than its time. She walks (jumping any step) until he
  // sees her, rather than for a fixed time.
  await ana.page.keyboard.down("KeyW");
  await ana.page.keyboard.down("Space");
  await expect(bob.frame.locator(".name-tag")).toBeVisible({ timeout: 30_000 });
  await ana.page.keyboard.up("Space");
  await ana.page.keyboard.up("KeyW");
  await expect(bob.frame.locator(".name-tag")).toHaveText("Ana");
  await bob.page.screenshot({ path: test.info().outputPath("bob-sees-ana.png") });

  // Bob reloads: the world is his still, and Ana's still matches.
  await bob.page.waitForTimeout(1500);
  await bob.reload();
  expect(await edits(bob)).toBe(together);
  await expect.poll(async () => (await edits(bob)) === (await edits(ana))).toBe(true);
  // Shown once per chat: not again after the reload.
  await expect(bob.frame.getByRole("dialog")).toBeHidden();
  await expect(bob.frame.locator(".status")).toHaveText("Construindo com Ana");

  // Ana leaves; Bob builds alone; Ana comes back and gets it.
  const anaStorage = ana.storage;
  await ana.page.waitForTimeout(1500);
  await ana.close();
  await expect(bob.frame.locator(".status")).toHaveText("Esperando seu contato abrir o Boo Blocks");
  await build(bob, "right");
  await build(bob, "right");
  await expect.poll(() => edits(bob)).toBeGreaterThan(together);
  const anaAgain = await chat.open("ana2", { displayName: "Ana", storage: anaStorage });
  expect(await edits(anaAgain)).toBeGreaterThanOrEqual(together);
  await expect.poll(() => edits(anaAgain)).toBe(await edits(bob));
  expect(ana.overLimit + bob.overLimit + anaAgain.overLimit).toBe(0);
  await anaAgain.close();
  await bob.close();
});

/** Counts the frames the app draws (each starts with one clear), from now on. */
async function countDraws(side: Side): Promise<() => Promise<number>> {
  await side.frame.evaluate(() => {
    const w = window as unknown as { __draws: number };
    w.__draws = 0;
    const clear = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (this: WebGL2RenderingContext, mask: number) {
      w.__draws++;
      clear.call(this, mask);
    };
  });
  return () => side.frame.evaluate(() => (window as unknown as { __draws: number }).__draws);
}

async function drawsOver(side: Side, draws: () => Promise<number>, ms: number): Promise<number> {
  const before = await draws();
  await side.page.waitForTimeout(ms);
  return (await draws()) - before;
}

test("redraws for the contact's ghost only while it is in view", async ({ browser }) => {
  const chat = new Chat(browser);
  // Both fly over the middle, 8 blocks apart and facing the same way: Ana sees Bob's back, Bob has Ana behind him.
  const ana = await chat.open("ana", { displayName: "Ana", storage: new Map([["me", JSON.stringify([64, 70, 64, Math.PI, 0, 1])]]) });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  const bob = await chat.open("bob", { displayName: "Bob", storage: new Map([["me", JSON.stringify([64, 70, 72, Math.PI, 0, 1])]]) });
  await expect(ana.frame.locator(".status")).toHaveText("Building with Bob");
  await expect(ana.frame.locator(".name-tag")).toBeVisible();
  const draws = await countDraws(ana);
  // In view, the ghost bobs: the world is drawn again and again though nobody moves.
  await ana.page.waitForTimeout(1500);
  expect(await drawsOver(ana, draws, 2000)).toBeGreaterThanOrEqual(4);

  // Ana turns round: Bob's ghost is behind her, and an idle world is not drawn at all. The game counts a frame as
  // 0.1 s at most, so a slow page (a few frames a second without a GPU) turns less than its time: she turns until his
  // name goes, rather than for a fixed time.
  await ana.frame.locator("canvas.view").focus();
  await ana.page.keyboard.down("ArrowLeft");
  await expect(ana.frame.locator(".name-tag")).toBeHidden({ timeout: 30_000 });
  await ana.page.keyboard.up("ArrowLeft");
  await ana.page.waitForTimeout(1500);
  expect(await drawsOver(ana, draws, 2000)).toBeLessThanOrEqual(1);
  await bob.close();
  await ana.close();
});

test("fits a phone: touch buttons, a hotbar that scrolls within the screen, tap to break and to place", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "touch emulation: Chromium");
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false, viewport: { width: 375, height: 667 }, touch: true });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  await dismissHelp(ana);
  await expect(ana.frame.locator(".touch .pad")).toBeVisible();
  await expect(ana.frame.locator(".touch .mode")).toBeVisible();
  const bar = (await ana.frame.locator(".hotbar").boundingBox())!;
  expect(bar.x).toBeGreaterThanOrEqual(0);
  expect(bar.x + bar.width).toBeLessThanOrEqual(375);
  const status = (await ana.frame.locator(".status").boundingBox())!;
  expect(status.x + status.width).toBeLessThanOrEqual(375);
  await build(ana, "tap");
  await ana.frame.locator(".touch .mode").tap();
  await build(ana, "tap");
  await ana.page.screenshot({ path: test.info().outputPath("phone.png") });
  await ana.close();
});

/** What a click at the middle of each button of the open dialog lands on, and what a hotbar slot gets. */
const dialogHits = (side: Side) =>
  side.frame.evaluate(() => {
    const sheet = [...document.querySelectorAll<HTMLElement>(".sheet")].find((s) => !s.hidden)!;
    const at = (node: Element) => {
      node.scrollIntoView({ block: "nearest" }); // the card scrolls when the window is shorter than it
      const r = node.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    };
    const buttons = [...sheet.querySelectorAll("button")].map((b) => `${b.textContent}: ${at(b) === b ? "itself" : at(b)?.className}`);
    return { buttons, slot: sheet.contains(at(document.querySelector(".hotbar .slot")!)) ? "dialog" : "slot" };
  });

test("a dialog stands above the hotbar, so its buttons take a click in a short window", async ({ browser }) => {
  const chat = new Chat(browser);
  // A short window: a phone on its side, or the app in a small window on a computer.
  const ana = await chat.open("ana", { viewport: { width: 480, height: 360 } });
  await expect(ana.frame.getByRole("button", { name: "Close" })).toBeVisible();
  expect(await dialogHits(ana)).toEqual({ buttons: ["Close: itself"], slot: "dialog" });
  await ana.frame.getByRole("button", { name: "Close" }).click();
  await ana.frame.getByRole("button", { name: "Menu" }).click();
  await ana.frame.getByRole("button", { name: "New world", exact: true }).click();
  expect(await dialogHits(ana)).toEqual({ buttons: ["Cancel: itself", "Start a new world: itself"], slot: "dialog" });
  await ana.close();
});

test("a dialog stands above the touch buttons, so they don't move the person behind it", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "touch emulation: Chromium");
  const chat = new Chat(browser);
  // A small phone upright: the ▲ button overlapped the top of the help's Close.
  const phone = await chat.open("bob", { viewport: { width: 320, height: 568 }, touch: true });
  expect(await dialogHits(phone)).toEqual({ buttons: ["Close: itself"], slot: "dialog" });
  const buttons = await phone.frame.evaluate(() => {
    const sheet = [...document.querySelectorAll<HTMLElement>(".sheet")].find((s) => !s.hidden)!;
    return [...document.querySelectorAll(".touch button")].filter((b) => {
      const r = b.getBoundingClientRect();
      return sheet.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) === false;
    }).length;
  });
  expect(buttons, "touch buttons above the open help").toBe(0);
  await phone.close();
});

test("the newer-world screen stands above a dialog opened while the world loads, so it keeps that world", async ({ browser }) => {
  const chat = new Chat(browser);
  // A world made by a later Boo Blocks (a generator this one lacks).
  const world = JSON.stringify({ v: 1, w: [2, 7, 3] });
  const ana = await chat.open("ana", { storage: new Map([["world", world]]) });
  expect(await appData(ana, "state")).toBe("newer");
  // The menu is there from the start, so New world can be asked while the world is still being read.
  await ana.frame.evaluate(() => {
    document.querySelector<HTMLElement>('button[aria-label="Menu"]')!.click();
    [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "New world")!.click();
  });
  const start = ana.frame.getByRole("button", { name: "Start a new world" });
  await start.click({ force: true }); // where the button is: the newer-world screen takes the click
  await ana.page.waitForTimeout(300);
  expect(ana.storage.get("world")).toBe(world);
  await ana.close();
});

for (const [state, world, refusal] of [
  ["newer", { v: 1, w: [2, 7, 3] }, undefined],
  ["unreadable", { v: 1, w: [1, 7, 3] }, "failed"],
] as const) {
  test(`a New world question asked while the world loads takes no key once the page says "${state}", so it keeps that world`, async ({ browser }) => {
    const chat = new Chat(browser);
    const stored = JSON.stringify(world);
    let answer!: (refusal: string | void) => void;
    const until = new Promise<string | void>((resolve) => (answer = resolve));
    // The world's read waits (a slow client), and the person asks for a new world from the menu meanwhile.
    const opening = chat.open("ana", { storage: new Map([["world", stored]]), hold: { key: "world", until } });
    await expect.poll(() => chat.sides.get("ana")?.page.frames().length ?? 0).toBe(2);
    const page = chat.sides.get("ana")!.page;
    const frame = page.frames().find((f) => f !== page.mainFrame())!;
    await frame.getByRole("button", { name: "Menu" }).click();
    await frame.getByRole("button", { name: "New world", exact: true }).click();
    await expect(frame.getByRole("button", { name: "Cancel" })).toBeFocused();
    answer(refusal);
    const ana = await opening;
    expect(await appData(ana, "state")).toBe(state);
    // What a keyboard can still do: go round the question's buttons and press one.
    for (const key of ["Tab", "Enter", "Shift+Tab", "Enter", "Space"]) await page.keyboard.press(key);
    await page.waitForTimeout(300);
    expect(ana.storage.get("world")).toBe(stored);
    expect(await frame.evaluate(() => Boolean(document.activeElement?.closest(".sheet")))).toBe(false);
    // Nor can Tab reach ⋯ and ask again: nothing behind the message takes the keyboard.
    const reached = new Set<string>();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      reached.add(await frame.evaluate(() => (document.activeElement === document.body ? "" : (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? ""))));
    }
    expect([...reached].filter(Boolean)).toEqual([]);
    await ana.close();
  });
}

test("Start a new world clicked while a newer world is being read keeps that world, and the page says it is newer", async ({ browser }) => {
  const chat = new Chat(browser);
  // A world made by a later Boo Blocks (a generator this one lacks).
  const stored = JSON.stringify({ v: 1, w: [2, 7, 3] });
  let answer!: (refusal: string | void) => void;
  const until = new Promise<string | void>((resolve) => (answer = resolve));
  // The world's read waits (a slow client), and the person starts a new world from the menu meanwhile.
  const opening = chat.open("ana", { storage: new Map([["world", stored]]), hold: { key: "world", until } });
  await expect.poll(() => chat.sides.get("ana")?.page.frames().length ?? 0).toBe(2);
  const page = chat.sides.get("ana")!.page;
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await frame.getByRole("button", { name: "Menu" }).click();
  await frame.getByRole("button", { name: "New world", exact: true }).click();
  await frame.getByRole("button", { name: "Start a new world" }).click();
  // Time for New world's writes to go out, had it not waited for the world.
  await page.waitForTimeout(300);
  answer();
  const ana = await opening;
  expect(await appData(ana, "state")).toBe("newer");
  await page.waitForTimeout(300);
  expect(ana.storage.get("world")).toBe(stored);
  await ana.close();
});

test("while the world loads, Escape closes its dialogs, and a dialog still open when the world opens keeps the keyboard", async ({ browser }) => {
  const chat = new Chat(browser);
  let answer!: () => void;
  const until = new Promise<void>((resolve) => (answer = resolve));
  // A first open (no place kept yet), and the world's read waits: a slow client.
  const opening = chat.open("ana", { inChat: false, hold: { key: "world", until } });
  await expect.poll(() => chat.sides.get("ana")?.page.frames().length ?? 0).toBe(2);
  const page = chat.sides.get("ana")!.page;
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  const help = frame.getByRole("dialog", { name: "How to play" });
  const confirm = frame.getByRole("dialog", { name: "New world" });
  await frame.getByRole("button", { name: "How to play" }).click();
  await expect(help.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await frame.getByRole("button", { name: "Menu" }).click();
  await frame.getByRole("button", { name: "New world", exact: true }).click();
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();

  // Asked again, and left open while the world opens: the question keeps the keyboard, and no help comes over it.
  await frame.getByRole("button", { name: "Menu" }).click();
  await frame.getByRole("button", { name: "New world", exact: true }).click();
  answer();
  const ana = await opening;
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  await page.waitForTimeout(300);
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(help).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(frame.locator("canvas.view")).toBeFocused();
  await ana.close();
});

test("Fly pressed on a touch screen while the world loads throws nothing", async ({ browser }) => {
  const chat = new Chat(browser);
  let answer!: () => void;
  const until = new Promise<void>((resolve) => (answer = resolve));
  const opening = chat.open("ana", { inChat: false, touch: true, viewport: { width: 390, height: 700 }, hold: { key: "world", until } });
  await expect.poll(() => chat.sides.get("ana")?.page.frames().length ?? 0).toBe(2);
  const page = chat.sides.get("ana")!.page;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await frame.getByRole("button", { name: "Fly", exact: true }).tap();
  answer();
  const ana = await opening;
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
  await ana.close();
});

test("reads in Arabic from right to left, the menu opening under its button", async ({ browser }) => {
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false, locale: "ar" });
  test.skip(!(await drawing(ana)), "no WebGL 2 in this browser here");
  expect(await ana.frame.evaluate(() => [document.documentElement.lang, document.documentElement.dir])).toEqual(["ar", "rtl"]);
  await expect(ana.frame.getByRole("heading", { name: "طريقة اللعب" })).toBeVisible();
  await ana.frame.getByRole("button", { name: "إغلاق" }).click();
  await expect(ana.frame.locator(".status")).toHaveText("أنت وحدك هنا. افتح Boo Blocks في محادثة لتبني مع جهة اتصال.");
  const menuButton = ana.frame.getByRole("button", { name: "القائمة" });
  await menuButton.click();
  const button = (await menuButton.boundingBox())!;
  const menu = (await ana.frame.locator(".menu").boundingBox())!;
  expect(button.x).toBeLessThan(450);
  expect(menu.x).toBeLessThanOrEqual(button.x);
  expect(menu.x + menu.width).toBeGreaterThanOrEqual(button.x + button.width);
  await ana.close();
});

test("right to left on a phone, the touch buttons stay where the thumbs know them", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "touch emulation: Chromium");
  const chat = new Chat(browser);
  const ana = await chat.open("ana", { inChat: false, viewport: { width: 390, height: 844 }, touch: true });
  const places = () =>
    ana.frame.evaluate(() =>
      [...document.querySelectorAll(".touch button")].map((b) => {
        const r = b.getBoundingClientRect();
        return [b.getAttribute("aria-label") ?? b.textContent, Math.round(r.x), Math.round(r.y)];
      }),
    );
  const ltr = await places();
  // The direction alone (the test above picks it from the language): the pad, ⛏/Fly and ⤒/⤓ must not swap.
  await ana.frame.evaluate(() => (document.documentElement.dir = "rtl"));
  expect(await places()).toEqual(ltr);
  await ana.close();
});
