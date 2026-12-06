import { expect, test } from "@playwright/test";
import { builtPage } from "./harness.ts";

/** A client that refuses either its first question (context) or the world's read, and records every storage write. */
function refusingBroker(refuse: "context" | "storage"): void {
  const w = window as unknown as { ghostly: unknown; __writes: string[] };
  w.__writes = [];
  const store = new Map<string, unknown>();
  w.ghostly = {
    context: async () => {
      if (refuse === "context") throw new Error("timeout");
      return { version: "0.1.0", inChat: false, peer: null, theme: "light", locale: "en" };
    },
    file: async () => new ArrayBuffer(0),
    storage: {
      get: async (key: string) => {
        if (refuse === "storage") throw new Error("failed");
        return store.get(key);
      },
      set: async (key: string, value: unknown) => {
        w.__writes.push(`set ${key}`);
        store.set(key, value);
      },
      delete: async (key: string) => {
        w.__writes.push(`delete ${key}`);
        store.delete(key);
      },
      keys: async () => [...store.keys()],
    },
    chat: { send: async () => {}, on: () => () => {} },
    close: async () => {},
  };
}

for (const refuse of ["context", "storage"] as const) {
  test(`a page that cannot open (${refuse} refused) gives the keyboard nothing behind its message, and writes nothing`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
    const page = await context.newPage();
    await page.route("http://boo.test/**", (route) => route.fulfill({ contentType: "text/html", body: builtPage() }));
    await page.addInitScript(refusingBroker, refuse);
    await page.goto("http://boo.test/");
    await expect(page.getByRole("alert")).toHaveText("Boo Blocks could not read the world. Close Boo Blocks and open it again.");
    // The world's controls are hidden behind the message: none is a stop for Tab or a control for a screen reader.
    await expect(page.getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("application")).toHaveCount(0);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement === null)).toBe(true);
    }
    // Enter and Space there start nothing: in particular no New world over the world the page could not read.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __writes: string[] }).__writes)).toEqual([]);
    await context.close();
  });
}
