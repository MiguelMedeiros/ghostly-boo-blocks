/*
 * Boo Blocks between a Linux Desktop (WebKitGTK, driven through WebDriver) and the web app (Chromium), end to end, on
 * Ghostly's matrix harness: its pkarr relay and HyperDHT testnet, its web build. Copy this file to a Ghostly checkout's
 * e2e/matrix/ and run it there; see test/ghostly-e2e/README.md. The built Boo Blocks (BLOCKS_DIST, BLOCKS_MANIFEST) is
 * bundled and signed with a throwaway key; the web side gets the store by context.route, the Desktop side from a local
 * server its test fetcher reads (a Desktop build made with VITE_APPS_TEST=1). Run both ways: the Desktop opens Boo
 * Blocks first and the web installs it from the card, then the other way round.
 *
 * A Linux Desktop has no WebRTC and the harness's browser no Iroh unless given a relay, so the pair goes live only over
 * Iroh through IROH_RELAY (a local `iroh-relay --dev`). Without it the chat stays on the DHT, which carries an app card
 * as its text only, and Boo Blocks cannot start: the run then stops at the card.
 */
import http from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import type { Page } from "@playwright/test";
import { buildAppBundle, seedSigner, signAppStore, toZ32, utf8Encode, type AppManifestDraft, type AppStoreIndex } from "@ghostly/core";
import { expect, test } from "../support/extension";
import { serveStore, STORE_URL } from "../support/appStore";
import { composerRow } from "../support/composer";
import { desktopWindows, type DesktopApp } from "../support/desktop";
import { desktopNetwork, openDesktopPerson } from "./desktop";
import { nickname as webNickname, chatPane, type Actor } from "./actors";
import { webPerson, type DesktopPerson, type Person } from "./people";

const DIST = process.env.BLOCKS_DIST ?? "";
const MANIFEST = process.env.BLOCKS_MANIFEST ?? "";
const SHOTS = process.env.BLOCKS_SHOTS;
const IROH_RELAY = process.env.IROH_RELAY;
/** Live (Iroh) or on the DHT only: what the run waits for once paired. */
const LIVE = IROH_RELAY ? /Connected ·/ : /On DHT|Connected ·/;
const APP_URL = "https://raw.githubusercontent.com/ghostly-e2e/blocks/HEAD/app.ghostlyapp";
const signer = (label: string) => seedSigner(sha256(utf8Encode(`ghostly blocks e2e: ${label}`)));

async function blocksStore(): Promise<Map<string, Uint8Array>> {
  const source = JSON.parse(readFileSync(MANIFEST, "utf8")) as AppManifestDraft;
  const publisher = signer("publisher");
  const store = signer("store");
  const made = await buildAppBundle({ ...source, sequence: 1, sources: [APP_URL] }, [{ path: "icon.png", bytes: new Uint8Array(readFileSync(new URL("assets/icon.png", `file://${MANIFEST}`))) }, { path: "index.html", bytes: new Uint8Array(readFileSync(DIST)) }], publisher);
  const index: AppStoreIndex = {
    ghostlyStore: 1, key: toZ32(store.publicKey), name: "E2E store", description: "Apps for the end-to-end tests.", kind: "curated", sequence: 1,
    expires: Math.floor(Date.now() / 1000) + 30 * 24 * 3600, removed: [], revoked: [],
    apps: [{ ref: `${toZ32(publisher.publicKey)}/${source.name}`, sequence: 1, digest: made.digest, urls: [APP_URL], title: source.title, tagline: source.tagline, category: "games" }],
  };
  const signed = await signAppStore(index, store);
  return new Map([[APP_URL, made.bytes], [STORE_URL, signed.indexBytes], [new URL("ghostly-store.sig", STORE_URL).href, signed.sigBytes]]);
}

async function storeServer(files: Map<string, Uint8Array>): Promise<{ base: string; close: () => Promise<void> }> {
  const server = http.createServer((request, response) => {
    const body = files.get(`https:/${request.url ?? ""}`);
    response.writeHead(body ? 200 : 404, { "content-type": "application/octet-stream", "access-control-allow-origin": "*" });
    response.end(body ? Buffer.from(body) : "404: Not Found");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(() => done())) };
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Boo Blocks as one side runs it: in an iframe of the web page, or in an app window of the Desktop. */
interface Blocks {
  data(name: string): Promise<string | null>;
  status(): Promise<string | null>;
  nameTag(): Promise<string | null>;
  click(fx: number, fy: number, button: 0 | 2): Promise<void>;
  hold(code: string, ms: number): Promise<void>;
  slot(n: number): Promise<void>;
  dismissHelp(): Promise<void>;
  close(): Promise<void>;
  shot(name: string): Promise<void>;
}

interface Side {
  name: string;
  person: Person;
  installFromStore(): Promise<void>;
  openInChat(): Promise<Blocks>;
  /** Installs from the contact's card, which opens it. */
  installFromCard(contact: string): Promise<Blocks>;
  reopen(): Promise<Blocks>;
}

/* ---------- web ---------- */

function webSide(actor: Actor): Side {
  const page = () => actor.page;
  const mini = () => page().getByTestId("mini-app");
  const frame = () => mini().frameLocator("iframe");
  const ready = async (): Promise<Blocks> => {
    await expect(mini()).toBeVisible({ timeout: 60_000 });
    await expect(frame().locator("#app")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
    const view = frame().locator("canvas.view");
    const blocks: Blocks = {
      data: (name) => frame().locator("#app").getAttribute(`data-${name}`),
      status: () => frame().locator(".status").textContent(),
      nameTag: async () => (await frame().locator(".name-tag").isVisible()) ? frame().locator(".name-tag").textContent() : null,
      click: async (fx, fy, button) => {
        const box = (await view.boundingBox())!;
        await view.click({ position: { x: Math.round(box.width * fx), y: Math.round(box.height * fy) }, button: button === 0 ? "left" : "right" });
      },
      hold: async (code, ms) => {
        await view.focus();
        await page().keyboard.down(code);
        await sleep(ms);
        await page().keyboard.up(code);
      },
      slot: (n) => frame().locator(".hotbar .slot").nth(n).click(),
      dismissHelp: async () => {
        const close = frame().getByRole("dialog").getByRole("button");
        if (await close.isVisible().catch(() => false)) await close.click();
      },
      close: async () => {
        await mini().getByTestId("mini-app-close").click();
        await expect(mini()).toBeHidden();
      },
      shot: async (name) => { if (SHOTS) await page().screenshot({ path: `${SHOTS}/${name}.png` }); },
    };
    return blocks;
  };
  return {
    name: actor.name,
    person: webPerson(actor),
    installFromStore: async () => {
      await page().getByTestId("account-apps").click();
      await page().getByTestId("apps-add").click();
      await page().getByTestId("apps-add-url").fill(STORE_URL);
      await page().getByTestId("apps-add-check").click();
      await page().getByTestId("apps-add-store-confirm").click();
      await page().getByTestId("app-store").filter({ hasText: "E2E store" }).getByTestId("app-listing-install").click();
      await page().getByTestId("app-install").getByTestId("app-install-confirm").click();
      await expect(page().getByTestId("installed-app")).toContainText("Boo Blocks");
    },
    openInChat: async () => {
      await (await composerRow(page(), "composer-apps")).click();
      await page().getByTestId("chat-apps").getByTestId("chat-app-open").click();
      return ready();
    },
    installFromCard: async (contact) => {
      const card = chatPane(actor).getByTestId("app-card");
      await expect(card).toContainText(`${contact} opened it here`, { timeout: 180_000 });
      await card.getByTestId("app-card-install").click();
      await page().getByTestId("app-install").getByTestId("app-install-confirm").click();
      return ready();
    },
    reopen: async () => {
      await chatPane(actor).getByTestId("app-card").last().getByTestId("app-card-open").click();
      return ready();
    },
  };
}

/* ---------- Desktop ---------- */

function desktopSide(person: DesktopPerson): Side {
  const app = (): DesktopApp => person.app;
  const windows = () => desktopWindows(app());
  let main: string | undefined;
  /** Runs `fn` in Boo Blocks's window, and goes back to the Ghostly window after, whatever happens. */
  const within = (handle: string) => async <T>(fn: () => Promise<T>): Promise<T> => {
    await windows().switchTo(handle);
    try { return await fn(); } finally { await windows().switchTo(main!); }
  };
  const ready = async (before: string[]): Promise<Blocks> => {
    main ??= await windows().window();
    let handle: string | undefined;
    await expect.poll(async () => (handle = (await windows().windows()).find((h) => !before.includes(h))), { timeout: 60_000, message: `${person.name}'s Boo Blocks window` }).toBeDefined();
    const run = within(handle!);
    const exec = <T>(script: string, ...args: unknown[]) => run(() => app().execute<T>(script, ...args));
    await expect.poll(() => exec<string | null>(`const e = document.getElementById("app"); return e ? e.dataset.state || null : null;`).catch(() => null), { timeout: 60_000 }).toBe("ready");
    const key = (type: string, code: string) => exec(`window.dispatchEvent(new KeyboardEvent(arguments[0], { code: arguments[1], key: arguments[1], bubbles: true }));`, type, code);
    return {
      data: (name) => exec(`return document.getElementById("app").dataset[arguments[0]] ?? null;`, name),
      status: () => exec(`return document.querySelector(".status")?.textContent ?? null;`),
      nameTag: () => exec(`const t = document.querySelector(".name-tag"); return t && t.getClientRects().length && getComputedStyle(t).visibility !== "hidden" && getComputedStyle(t).display !== "none" ? t.textContent : null;`),
      click: (fx, fy, button) => exec(
        `const c = document.querySelector("canvas.view"); const r = c.getBoundingClientRect();
         const init = { bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", isPrimary: true, button: arguments[2], buttons: arguments[2] === 2 ? 2 : 1, clientX: r.left + r.width * arguments[0], clientY: r.top + r.height * arguments[1] };
         c.dispatchEvent(new PointerEvent("pointerdown", init)); c.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));`,
        fx, fy, button,
      ).then(() => {}),
      hold: async (code, ms) => {
        await key("keydown", code);
        await sleep(ms);
        await key("keyup", code);
      },
      slot: (n) => exec(`document.querySelectorAll(".hotbar .slot")[arguments[0]].click();`, n).then(() => {}),
      dismissHelp: () => exec(`document.querySelector('[role="dialog"] button')?.click();`).then(() => {}),
      close: async () => {
        await exec("ghostly.close()").catch(() => {});
        await expect.poll(async () => (await windows().windows()).length, { timeout: 30_000 }).toBe(1);
      },
      shot: async (name) => {
        if (!SHOTS) return;
        await exec(`
          if (!window.__shotHook) {
            window.__shotHook = true;
            const raf = window.requestAnimationFrame.bind(window);
            window.requestAnimationFrame = (cb) => raf((t) => { cb(t); if (window.__wantShot) { window.__wantShot = false; window.__shot = document.querySelector("canvas.view").toDataURL("image/png"); } });
          }
          window.__shot = null; window.__wantShot = true;`);
        await key("keydown", "ArrowLeft");
        await sleep(60);
        await key("keyup", "ArrowLeft");
        let shot: string | null = null;
        await expect.poll(async () => (shot = await exec<string | null>(`return window.__shot;`))).not.toBeNull();
        writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(shot!.split(",")[1], "base64"));
      },
    };
  };
  /** Clicks once the page draws it, as a person waits for a page to load. */
  const tap = async (selector: string) => {
    await expect.poll(() => app().execute<boolean>(`return !!document.querySelector(arguments[0]);`, selector), { timeout: 30_000, message: `${person.name}'s page shows ${selector}` }).toBe(true);
    // A sheet closing or a card going may still lie over it for a moment ("element click intercepted").
    await expect(async () => { await app().click(selector); }).toPass({ timeout: 20_000 });
  };
  const opening = async (click: () => Promise<void>) => {
    const before = await windows().windows();
    await click();
    return ready(before);
  };
  return {
    name: person.name,
    person,
    installFromStore: async () => {
      await person.go("#/apps");
      await tap('[data-testid="apps-add"]');
      await app().type('[data-testid="apps-add-url"]', STORE_URL);
      await tap('[data-testid="apps-add-check"]');
      await expect.poll(() => app().text('[data-testid="apps-add-store"]'), { timeout: 30_000 }).toContain("E2E store");
      await tap('[data-testid="apps-add-store-confirm"]');
      // The "store added" card lies over Install for its 5 s.
      await expect.poll(() => app().execute<boolean>(`return document.querySelector('[data-testid="toast"]') === null`), { timeout: 15_000 }).toBe(true);
      await expect.poll(() => app().text('[data-testid="app-listing-install"]'), { timeout: 30_000 }).not.toBeNull();
      await tap('[data-testid="app-listing-install"]');
      await expect.poll(() => app().text('[data-testid="app-install"]'), { timeout: 30_000 }).not.toBeNull();
      await tap('[data-testid="app-install-confirm"]');
      await expect.poll(() => app().execute<string | null>(`return document.querySelector('[data-testid="installed-app"]')?.innerText ?? null;`), { timeout: 30_000 }).toContain("Boo Blocks");
      await person.go(person.chatHash!);
      await expect.poll(() => person.canWrite(), { timeout: 60_000 }).toBe(true);
    },
    openInChat: () => opening(async () => {
      await tap('[data-testid="composer-more"]');
      await tap('[data-testid="composer-apps"]');
      await expect.poll(() => app().text('[data-testid="chat-app-open"]'), { timeout: 30_000 }).not.toBeNull();
      await tap('[data-testid="chat-app-open"]');
    }),
    installFromCard: (contact) => opening(async () => {
      await expect.poll(() => app().execute<string | null>(`return document.querySelector('.chat-wallpaper [data-testid="app-card"]')?.textContent?.replace(/\\s+/g, " ") ?? null;`), { timeout: 180_000 }).toContain(`${contact} opened it here`);
      await tap('[data-testid="app-card-install"]');
      await expect.poll(() => app().text('[data-testid="app-install"]'), { timeout: 30_000 }).not.toBeNull();
      await tap('[data-testid="app-install-confirm"]');
    }),
    reopen: () => opening(async () => {
      await app().execute(`const cards = document.querySelectorAll('.chat-wallpaper [data-testid="app-card"]'); cards[cards.length - 1].querySelector('[data-testid="app-card-open"]').click();`);
    }),
  };
}

async function desktopNickname(p: DesktopPerson, nick: string): Promise<void> {
  await p.go("#/profile");
  await expect.poll(() => p.app.attribute('[data-testid="account-nickname"]', "value"), { timeout: 30_000 }).not.toBeNull();
  await p.app.type('[data-testid="account-nickname"]', nick);
  await expect.poll(() => p.app.attribute('[data-testid="account-nickname"]', "value")).toBe(nick);
  await p.go("#/");
}

const SPOTS: [number, number][] = [[0.5, 0.8], [0.5, 0.72], [0.42, 0.78], [0.58, 0.78], [0.5, 0.66], [0.35, 0.8], [0.65, 0.8], [0.5, 0.6], [0.3, 0.7], [0.7, 0.7]];
const edits = async (b: Blocks) => Number(await b.data("edits"));
const same = (a: Blocks, b: Blocks) => expect.poll(async () => (await edits(a)) === (await edits(b)), { timeout: 60_000 }).toBe(true);

/** Breaks (0) or places (2) a block, trying spots and turning between rounds until a cell changes. */
async function build(b: Blocks, button: 0 | 2, contact?: Blocks): Promise<void> {
  if (contact) await same(b, contact);
  const before = await edits(b);
  for (let round = 0; round < 5; round++) {
    if (round === 1) {
      await b.hold("ArrowDown", 2600);
      await b.hold("ArrowUp", 800);
    } else if (round > 1) await b.hold("ArrowLeft", 720);
    for (const [fx, fy] of SPOTS) {
      await b.click(fx, fy, button);
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline) {
        if ((await edits(b)) > before) return;
        await sleep(100);
      }
    }
  }
  throw new Error("no block within reach");
}

for (const first of ["desktop", "web"] as const) {
  test(`Boo Blocks between a Linux Desktop and the web app, the ${first} opening it first`, async ({ peer, relay }, info) => {
    test.skip(!DIST || !MANIFEST, "BLOCKS_DIST and BLOCKS_MANIFEST name the built Boo Blocks");
    test.setTimeout(20 * 60_000);
    const cleanup: (() => Promise<void> | void)[] = [];
    const store = await blocksStore();
    const server = await storeServer(store);
    cleanup.push(server.close);
    const timings: Record<string, number> = {};
    const t0 = Date.now();
    const mark = (name: string) => { timings[name] = Math.round((Date.now() - t0) / 1000); };
    let host!: Side, guest!: Side;
    try {
      const network = await desktopNetwork(relay);
      cleanup.push(network.close);
      // An Iroh relay of the run's own (IROH_RELAY): both apps home on it, so they can go live over Iroh. Without one
      // the browser has WebRTC only, the Linux Desktop none, and the pair stays on the DHT.
      const env = IROH_RELAY ? { ...network.env, GHOSTLY_IROH_RELAYS: IROH_RELAY } : { ...network.env, GHOSTLY_IROH_RELAYS: "http://127.0.0.1:9" };
      const desk = await openDesktopPerson({ cleanup }, first === "desktop" ? "ana" : "bob", env) as DesktopPerson;
      const opened = await peer(first === "web" ? "ana" : "bob", IROH_RELAY ? { irohRelay: IROH_RELAY } : {});
      const actor: Actor = { ...opened, kind: "web", locale: "en", phone: false };
      await actor.page.setViewportSize({ width: 1100, height: 760 });
      await serveStore(actor.context, { files: store });
      await desk.app.execute("window.__ghostlyAppsStore = arguments[0]", server.base);
      const deskSide = desktopSide(desk), web = webSide(actor);
      [host, guest] = first === "desktop" ? [deskSide, web] : [web, deskSide];
      await desktopNickname(desk, first === "desktop" ? "Ana" : "Bob");
      await webNickname(actor, first === "web" ? "Ana" : "Bob");
      mark("setup");

      await test.step("pair", async () => {
        await host.person.press("New chat");
        const invite = await host.person.copyInvite();
        await guest.person.join(invite);
        for (const p of [host.person, guest.person]) {
          await expect.poll(() => p.canWrite(), { timeout: 120_000 }).toBe(true);
          p.chatHash = await p.hash();
        }
        for (const p of [host.person, guest.person]) await expect.poll(() => p.connection(), { timeout: 180_000 }).toMatch(LIVE);
        info.annotations.push({ type: "transport", description: `${host.name}: ${await host.person.connection()} / ${guest.name}: ${await guest.person.connection()}` });
        mark("paired");
      });

      let a!: Blocks, b!: Blocks;
      await test.step("Ana installs Boo Blocks from the store and opens it in the chat", async () => {
        await host.installFromStore();
        await host.person.go(host.person.chatHash!);
        a = await host.openInChat();
        await expect.poll(() => a.status(), { timeout: 30_000 }).toBe("Waiting for your contact to open Boo Blocks");
        await a.dismissHelp();
        mark("host-open");
      });

      await test.step("Bob installs it from Ana's card; each sees the other's name", async () => {
        b = await guest.installFromCard("Ana");
        await b.dismissHelp();
        mark("guest-open");
        await expect.poll(() => b.status(), { timeout: 120_000 }).toBe("Building with Ana");
        await expect.poll(() => a.status(), { timeout: 120_000 }).toBe("Building with Bob");
        mark("together");
        expect(await a.data("ground")).toBe(await b.data("ground"));
      });

      let together = 0;
      await test.step("they build, and both worlds hold every change", async () => {
        await build(a, 0, b);
        mark("first-edit");
        await build(b, 0, a);
        await a.slot(6);
        await b.slot(4);
        await build(a, 2, b);
        await build(b, 2, a);
        await build(a, 2, b);
        await Promise.all([a.hold("KeyQ", 50), b.hold("KeyQ", 50)]);
        await same(a, b);
        await sleep(1000);
        await same(a, b);
        together = await edits(a);
        expect(together).toBeGreaterThanOrEqual(5);
        mark("built");
      });

      await test.step("Ana walks ahead; Bob turns until he sees her name", async () => {
        await Promise.all([a.hold("Space", 2000), a.hold("KeyW", 2000)]);
        let seen: string | null = null;
        for (let step = 0; step < 40 && !(seen = await b.nameTag()); step++) await b.hold("ArrowLeft", 300);
        expect(seen).toBe("Ana");
        await b.shot(`${first}-first-bob-sees-ana`);
        await a.shot(`${first}-first-ana`);
        mark("name-tag");
      });

      await test.step("each closes Boo Blocks and opens it again: the same world", async () => {
        await a.close();
        a = await host.reopen();
        expect(await edits(a)).toBe(together);
        await b.close();
        b = await guest.reopen();
        expect(await edits(b)).toBe(together);
        await expect.poll(() => a.status(), { timeout: 120_000 }).toBe("Building with Bob");
        await expect.poll(() => b.status(), { timeout: 120_000 }).toBe("Building with Ana");
        mark("reopened");
      });

      await test.step("Ana closes it; Bob builds alone; Ana opens it again and gets his work", async () => {
        await a.close();
        await expect.poll(() => b.status(), { timeout: 120_000 }).toBe("Waiting for your contact to open Boo Blocks");
        await build(b, 2);
        await build(b, 2);
        const alone = await edits(b);
        expect(alone).toBeGreaterThan(together);
        a = await host.reopen();
        await expect.poll(() => edits(a), { timeout: 180_000 }).toBe(alone);
        mark("caught-up");
      });
    } catch (error) {
      for (const s of [host, guest].filter(Boolean)) {
        const text = await s.person.snapshot().catch((e) => `(no snapshot: ${e})`);
        await info.attach(`${s.name} at the failure`, { body: text, contentType: "text/plain" });
      }
      throw error;
    } finally {
      info.annotations.push({ type: "timings (s from start)", description: JSON.stringify(timings) });      for (const done of cleanup.reverse()) await Promise.resolve(done()).catch(() => {});
    }
  });
}
