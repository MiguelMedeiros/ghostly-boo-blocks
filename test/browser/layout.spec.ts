import { expect, test, type Locator } from "@playwright/test";
import { appData, Chat } from "./harness.ts";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box the eye sees: none while the element is empty, hidden or see-through. */
function drawnBox(locator: Locator): Promise<Box | null> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    if (!el.textContent || style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

/** How much of `a` lies over `b`, in px (0 when they don't meet or one is not drawn). */
function overlap(a: Box | null, b: Box | null): number {
  if (!a || !b) return 0;
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

for (const viewport of [{ width: 320, height: 568 }, { width: 360, height: 640 }]) {
  test(`on a ${viewport.width}x${viewport.height} phone, the notice that the contact came covers neither the open menu nor a long status line`, async ({ browser }) => {
    const chat = new Chat(browser);
    const ana = await chat.open("ana", { displayName: "Ana", locale: "pt-BR", viewport, touch: true });
    test.skip((await appData(ana, "state")) !== "ready", "no WebGL 2 in this browser here");
    // At 360x640 the touch pad lies over the help's Close, so a tap would land on ▲.
    await ana.frame.getByRole("button", { name: "Fechar" }).dispatchEvent("click");
    // 32 characters: the status line would wrap onto a second and third line on a phone.
    const bob = await chat.open("bob", { displayName: "Maximiliana Fernanda Albuquerque" });
    const toast = ana.frame.locator(".toast");
    const status = ana.frame.locator(".top .status");
    const menu = ana.frame.locator(".menu");
    await expect(toast).toHaveText("Maximiliana Fernanda Albuquerque chegou");
    await expect(status).toHaveText("Construindo com Maximiliana Fernanda Albuquerque");
    expect.soft(overlap(await drawnBox(toast), await drawnBox(status)), "notice over the status line").toBe(0);

    // The menu opened while the notice still shows: its first item ("Som: ✓") is not covered.
    await ana.frame.getByRole("button", { name: "Menu" }).tap();
    await expect(menu).toBeVisible();
    await expect(toast).toHaveText("Maximiliana Fernanda Albuquerque chegou");
    expect.soft(overlap(await drawnBox(toast), await drawnBox(menu)), "notice over the open menu").toBe(0);
    expect.soft(overlap(await drawnBox(toast), await drawnBox(status)), "notice over the status line, menu open").toBe(0);
    // Unseen, yet still read out: hidden with visibility or display, it would leave the accessibility tree.
    await expect(ana.frame.getByRole("status").filter({ hasText: "Maximiliana Fernanda Albuquerque chegou" })).toHaveCount(1);

    // The menu closed while the notice still lasts: it shows again. Read in one go, as its time may run out meanwhile.
    await ana.frame.getByRole("button", { name: "Menu" }).tap();
    await expect(menu).toBeHidden();
    const after = await toast.evaluate((el) => ({ text: el.textContent, opacity: getComputedStyle(el).opacity }));
    if (after.text) expect.soft(after.opacity, "notice drawn again once the menu closes").not.toBe("0");
    await bob.close();
    await ana.close();
  });
}
