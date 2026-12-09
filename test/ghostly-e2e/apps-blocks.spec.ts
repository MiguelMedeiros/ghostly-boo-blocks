/*
 * Boo Blocks in Ghostly, end to end, on Ghostly's own e2e suite (copy this file to a Ghostly checkout's e2e/web/ and run
 * it there; see test/ghostly-e2e/README.md). The built Boo Blocks (BLOCKS_DIST, its ghostly-app.json beside it as
 * BLOCKS_MANIFEST) is bundled and signed in the test with a throwaway key (the SHA-256 of a fixed label, as Ghostly's
 * own app specs do), listed in a store the test signs, and served at raw.githubusercontent.com URLs by context.route:
 * nothing leaves the machine and no real key is used.
 *
 * Ana installs Boo Blocks from the store and opens it in her chat with Bob; Bob installs it from her card. They build at
 * once, see each other's name, close and reopen Boo Blocks, and Bob reloads Ghostly: the world is the same each time.
 */
import { readFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { buildAppBundle, seedSigner, signAppStore, toZ32, utf8Encode, type AppManifestDraft, type AppStoreIndex } from "@ghostly/core";
import type { FrameLocator, Page } from "@playwright/test";
import { chat, expect, test, type Peer } from "../support/fixtures";
import { pair } from "../support/paired";
import { composerRow } from "../support/composer";
import { serveStore, STORE_URL } from "../support/appStore";

const DIST = process.env.BLOCKS_DIST ?? "";
const MANIFEST = process.env.BLOCKS_MANIFEST ?? "";
const APP_URL = "https://raw.githubusercontent.com/ghostly-e2e/blocks/HEAD/app.ghostlyapp";
const SHOTS = process.env.BLOCKS_SHOTS;

const signer = (label: string) => seedSigner(sha256(utf8Encode(`ghostly blocks e2e: ${label}`)));

async function blocksStore() {
  const source = JSON.parse(readFileSync(MANIFEST, "utf8")) as AppManifestDraft & { sources?: string[] };
  const publisher = signer("publisher");
  const store = signer("store");
  const made = await buildAppBundle({ ...source, sequence: 1, sources: [APP_URL] }, [{ path: "icon.png", bytes: new Uint8Array(readFileSync(new URL("assets/icon.png", `file://${MANIFEST}`))) }, { path: "index.html", bytes: new Uint8Array(readFileSync(DIST)) }], publisher);
  const ref = `${toZ32(publisher.publicKey)}/${source.name}`;
  const index: AppStoreIndex = {
    ghostlyStore: 1, key: toZ32(store.publicKey), name: "E2E store", description: "Apps for the end-to-end tests.", kind: "curated", sequence: 1,
    expires: Math.floor(Date.now() / 1000) + 30 * 24 * 3600, removed: [], revoked: [],
    apps: [{ ref, sequence: 1, digest: made.digest, urls: [APP_URL], title: source.title, tagline: source.tagline, category: "games" }],
  };
  const signed = await signAppStore(index, store);
  return {
    title: source.title,
    files: new Map<string, Uint8Array>([[APP_URL, made.bytes], [STORE_URL, signed.indexBytes], [new URL("ghostly-store.sig", STORE_URL).href, signed.sigBytes]]),
  };
}

async function setNickname(peer: Peer, nick: string): Promise<void> {
  await peer.page.goto("/#/settings");
  await peer.page.getByPlaceholder("Enter your nickname...").fill(nick);
  await peer.page.goto("/#/");
}

const miniApp = (page: Page) => page.getByTestId("mini-app");
const blocks = (page: Page): FrameLocator => miniApp(page).frameLocator("iframe");
const edits = async (page: Page) => Number(await blocks(page).locator("#app").getAttribute("data-edits"));
const status = (page: Page) => blocks(page).locator(".status");

async function shot(peer: Peer, name: string): Promise<void> {
  if (SHOTS) await peer.page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const SPOTS: [number, number][] = [[0.5, 0.8], [0.5, 0.72], [0.42, 0.78], [0.58, 0.78], [0.5, 0.66], [0.35, 0.8], [0.65, 0.8], [0.5, 0.6], [0.3, 0.7], [0.7, 0.7]];

/**
 * How long build() holds the arrow keys. The view turns 2.2 rad/s sideways and 1.32 rad/s up or down (`TURN` in
 * src/main.ts), and looking down stops at -1.55 rad: 2.6 s down gets there from anywhere, 0.8 s up from there looks
 * about 0.5 rad down, and 0.72 s left is about a quarter turn. test/e2e-build.test.ts replays them on the ground.
 */
const LOOK_DOWN_MS = 2600;
const LOOK_UP_MS = 800;
const QUARTER_TURN_MS = 720;

async function hold(page: Page, key: string, ms: number): Promise<void> {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
}

/**
 * Breaks (left) or places (right) a block: a person starts a few blocks from the middle at random, so the spot that
 * reaches a block differs; this tries spots until a cell changes. First where the person looks. Where they look is kept
 * across a close, and it can be steep, or face a tree up close: then every spot reaches the ground under them or a
 * trunk right in front, and the cell a block would fill is one they stand in ("no room"). So the next rounds look about
 * 0.5 rad down (all the way down, where the view stops, then up for a set time), then turn a quarter at a time: the
 * four sides, each with the ground 1 to 3 blocks ahead. With the contact in, it first waits until both sides count the
 * same cells: a contact's edit still on its way would otherwise arrive during a try and pass for this side's own.
 */
async function build(page: Page, button: "left" | "right", contact?: Page): Promise<void> {
  const view = blocks(page).locator("canvas.view");
  const box = (await view.boundingBox())!;
  if (contact) await expect.poll(async () => (await edits(page)) === (await edits(contact)), { timeout: 30_000 }).toBe(true);
  const before = await edits(page);
  for (let round = 0; round < 5; round++) {
    if (round > 0) {
      await view.focus();
      if (round === 1) {
        await hold(page, "ArrowDown", LOOK_DOWN_MS);
        await hold(page, "ArrowUp", LOOK_UP_MS);
      } else await hold(page, "ArrowLeft", QUARTER_TURN_MS);
    }
    for (const [fx, fy] of SPOTS) {
      await view.click({ position: { x: Math.round(box.width * fx), y: Math.round(box.height * fy) }, button });
      try {
        await expect.poll(() => edits(page), { timeout: 1000 }).toBeGreaterThan(before);
        return;
      } catch {
        // Nothing within reach there.
      }
    }
  }
  throw new Error("no block within reach");
}

/** Closes the help a first open shows, if it is there. */
async function dismissHelp(page: Page): Promise<void> {
  const close = blocks(page).getByRole("dialog").getByRole("button");
  if (await close.isVisible().catch(() => false)) await close.click();
}

/** Closes Boo Blocks from its header and opens it again from the chat's app card. */
async function closeAndReopen(peer: Peer): Promise<void> {
  await miniApp(peer.page).getByTestId("mini-app-close").click();
  await expect(miniApp(peer.page)).toBeHidden();
  await chat(peer).getByTestId("app-card").last().getByTestId("app-card-open").click();
  await expect(miniApp(peer.page)).toBeVisible();
  await expect(blocks(peer.page).locator("#app")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
}

test("two people build in one Boo Blocks world in their chat, and find it again after closing it and reloading", async ({ peer }) => {
  test.skip(!DIST || !MANIFEST, "BLOCKS_DIST and BLOCKS_MANIFEST name the built Boo Blocks");
  test.setTimeout(8 * 60_000);
  const store = await blocksStore();
  const [ana, bob] = await Promise.all([peer("ana"), peer("bob")]);
  for (const p of [ana, bob]) {
    await p.page.setViewportSize({ width: 1100, height: 760 });
    await serveStore(p.context, store);
  }
  await setNickname(ana, "Ana");
  await setNickname(bob, "Bob");

  // 1. Ana adds the store and installs Boo Blocks: the install screen asks for her name in the chat.
  await ana.page.getByTestId("account-apps").click();
  await ana.page.getByTestId("apps-add").click();
  await ana.page.getByTestId("apps-add-url").fill(STORE_URL);
  await ana.page.getByTestId("apps-add-check").click();
  await ana.page.getByTestId("apps-add-store-confirm").click();
  await ana.page.getByTestId("app-store").filter({ hasText: "E2E store" }).getByTestId("app-listing-install").click();
  const install = ana.page.getByTestId("app-install");
  await expect(install.getByTestId("app-permission-name")).toBeVisible();
  await ana.page.waitForTimeout(600);
  await shot(ana, "01-install");
  await install.getByTestId("app-install-confirm").click();
  await expect(ana.page.getByTestId("installed-app")).toContainText(store.title);
  await ana.page.goto("/#/");

  // 2. They pair; Ana opens Boo Blocks in the chat and waits for Bob.
  await pair(ana, bob);
  await (await composerRow(ana.page, "composer-apps")).click();
  await ana.page.getByTestId("chat-apps").getByTestId("chat-app-open").click();
  await expect(miniApp(ana.page)).toBeVisible();
  await expect(blocks(ana.page).locator("#app")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await expect(status(ana.page)).toHaveText("Waiting for your contact to open Boo Blocks");
  await dismissHelp(ana.page);

  // 3. Bob installs it from Ana's card and opens it: each sees the other's name.
  const card = chat(bob).getByTestId("app-card");
  await expect(card).toContainText("Ana opened it here");
  await card.getByTestId("app-card-install").click();
  await bob.page.getByTestId("app-install").getByTestId("app-install-confirm").click();
  await expect(miniApp(bob.page)).toBeVisible();
  await expect(blocks(bob.page).locator("#app")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await dismissHelp(bob.page);
  await expect(status(bob.page)).toHaveText("Building with Ana", { timeout: 60_000 });
  await expect(status(ana.page)).toHaveText("Building with Bob");
  // Both start on the same ground.
  expect(await blocks(ana.page).locator("#app").getAttribute("data-ground")).toBe(await blocks(bob.page).locator("#app").getAttribute("data-ground"));

  // 4. They build: each breaks and places, then both break at the same moment (Q, the middle of the view).
  const anaView = blocks(ana.page).locator("canvas.view");
  const bobView = blocks(bob.page).locator("canvas.view");
  await build(ana.page, "left", bob.page);
  await build(bob.page, "left", ana.page);
  await blocks(ana.page).locator(".hotbar .slot").nth(6).click();
  await blocks(bob.page).locator(".hotbar .slot").nth(4).click();
  await build(ana.page, "right", bob.page);
  await build(bob.page, "right", ana.page);
  await build(ana.page, "right", bob.page);
  await Promise.all([anaView.press("KeyQ"), bobView.press("KeyQ")]);
  await expect.poll(async () => (await edits(bob.page)) === (await edits(ana.page)), { timeout: 30_000 }).toBe(true);
  await ana.page.waitForTimeout(1000);
  await expect.poll(async () => (await edits(bob.page)) === (await edits(ana.page)), { timeout: 30_000 }).toBe(true);
  const together = await edits(ana.page);
  expect(together).toBeGreaterThanOrEqual(5);

  // 5. Ana walks ahead (jumping any step), and Bob turns until he sees her ghost with her name over it.
  await anaView.focus();
  await ana.page.keyboard.down("KeyW");
  await ana.page.keyboard.down("Space");
  await ana.page.waitForTimeout(2000);
  await ana.page.keyboard.up("Space");
  await ana.page.keyboard.up("KeyW");
  // Her name shows whenever she is anywhere in front of him. She may still be behind: each starts up to 3 blocks from
  // the middle at random, and a tree or the pit she dug can stop her walk. Facing the other way, he sees her.
  const nameTag = blocks(bob.page).locator(".name-tag");
  await bobView.focus();
  for (let step = 0; step < 40 && !(await nameTag.isVisible()); step++) {
    await bob.page.keyboard.down("ArrowLeft");
    await bob.page.waitForTimeout(300);
    await bob.page.keyboard.up("ArrowLeft");
    await bob.page.waitForTimeout(200);
  }
  await expect(nameTag).toBeVisible();
  await expect(nameTag).toHaveText("Ana");
  await shot(bob, "02-bob-sees-ana");
  await shot(ana, "03-ana-building");

  // 6. Each closes Boo Blocks and opens it again from the card: the world is kept, and they catch up.
  for (const p of [ana, bob]) {
    await closeAndReopen(p);
    expect(await edits(p.page)).toBe(together);
  }
  await expect(status(ana.page)).toHaveText("Building with Bob", { timeout: 60_000 });
  await expect(status(bob.page)).toHaveText("Building with Ana", { timeout: 60_000 });

  // 7. Ana closes Boo Blocks; Bob builds alone; Ana opens it again and gets what he built.
  await miniApp(ana.page).getByTestId("mini-app-close").click();
  await expect(status(bob.page)).toHaveText("Waiting for your contact to open Boo Blocks", { timeout: 60_000 });
  await build(bob.page, "right");
  await build(bob.page, "right");
  await expect.poll(() => edits(bob.page)).toBeGreaterThan(together);
  await chat(ana).getByTestId("app-card").last().getByTestId("app-card-open").click();
  await expect(blocks(ana.page).locator("#app")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await expect.poll(async () => (await edits(ana.page)) === (await edits(bob.page)), { timeout: 60_000 }).toBe(true);
  const after = await edits(bob.page);

  // 8. Bob reloads Ghostly: Boo Blocks is closed; opened from the card, his world is the same.
  await bob.page.waitForTimeout(1500);
  await bob.page.reload();
  await expect(miniApp(bob.page)).toBeHidden();
  await expect(bob.page.getByTestId("connection-options")).toHaveAccessibleName(/Connected · /, { timeout: 90_000 });
  await chat(bob).getByTestId("app-card").last().getByTestId("app-card-open").click();
  await expect(blocks(bob.page).locator("#app")).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  expect(await edits(bob.page)).toBe(after);
  await expect(status(bob.page)).toHaveText("Building with Ana", { timeout: 60_000 });
  await shot(bob, "04-bob-after-reload");
});
