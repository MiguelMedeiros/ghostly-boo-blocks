// @vitest-environment happy-dom
/**
 * In a contrast theme (Windows forced colours) the theme paints every border in its own colour, the transparent ones
 * too, and drops the picked slot's fill, so the pick needs a mark of its own: the theme's highlight, thicker than the
 * frame every slot gets. The crosshair sits over the world, which no theme recolours, and keeps its own colours.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { en } from "../src/strings.ts";
import { Ui, type UiActions } from "../src/ui.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const device = (window as unknown as { happyDOM: { settings: { device: { forcedColors: string } } } }).happyDOM.settings.device;

function mount(): HTMLElement {
  document.head.replaceChildren();
  document.body.replaceChildren();
  const style = document.createElement("style");
  style.textContent = read("../src/style.css");
  document.head.append(style);
  const host = document.createElement("main");
  host.id = "app";
  document.body.append(host);
  const actions: UiActions = { select: () => {}, newWorld: () => {}, toggleSound: () => true, toggleFly: () => {}, toggleMode: () => {}, hold: () => {} };
  new Ui(host, en, actions).select(2, en.blocks.stone);
  return host;
}

const width = (node: Element) => parseFloat(getComputedStyle(node).borderTopWidth);

describe("the hotbar in a contrast theme", () => {
  afterEach(() => {
    device.forcedColors = "none";
  });

  it("marks the picked slot with the theme's highlight, thicker than every slot's frame", () => {
    device.forcedColors = "active";
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
    const host = mount();
    const slots = [...host.querySelectorAll(".hotbar .slot")];
    const picked = slots[2];
    expect(picked.classList.contains("selected")).toBe(true);
    for (const slot of slots) if (slot !== picked) expect(width(picked), "the picked slot's border against another's").toBeGreaterThan(width(slot));
    // happy-dom knows no system colours, so the highlight is read from the rule itself.
    expect(/@media \(forced-colors: active\) \{[^@]*\.slot\.selected \{[^}]*border-color: Highlight;/.test(read("../src/style.css")), "the picked slot's border in the theme's highlight").toBe(true);
    // A border, not an outline: a slot reached with Tab keeps the browser's own focus ring.
    expect(getComputedStyle(picked).outlineStyle).not.toBe("solid");
    // The same room for the block's picture as without the theme.
    expect(width(picked) + parseFloat(getComputedStyle(picked).paddingTop)).toBe(width(slots[0]) + parseFloat(getComputedStyle(slots[0]).paddingTop));
    expect(getComputedStyle(host.querySelector(".crosshair")!).getPropertyValue("forced-color-adjust")).toBe("none");
  });

  it("leaves the hotbar as it is without the theme", () => {
    const host = mount();
    const slots = [...host.querySelectorAll(".hotbar .slot")];
    expect(width(slots[2])).toBe(width(slots[0]));
    expect(getComputedStyle(host.querySelector(".crosshair")!).getPropertyValue("forced-color-adjust")).not.toBe("none");
  });
});
