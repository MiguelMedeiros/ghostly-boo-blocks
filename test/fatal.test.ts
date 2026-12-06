// @vitest-environment happy-dom
// A page that cannot open (the world unreadable, no WebGL, a world from a newer Boo Blocks) leaves only its message:
// the world's controls behind it are out of the keyboard's and a screen reader's reach, so New world cannot be pressed
// there and write a fresh world over the one the page could not open.
import { describe, expect, it } from "vitest";
import { en } from "../src/strings.ts";
import { Ui, type UiActions } from "../src/ui.ts";

function mount(): { ui: Ui; host: HTMLElement } {
  document.body.replaceChildren();
  const host = document.createElement("main");
  document.body.append(host);
  const actions: UiActions = {
    select: () => {},
    newWorld: () => {},
    toggleSound: () => true,
    toggleFly: () => {},
    toggleMode: () => {},
    hold: () => {},
  };
  return { ui: new Ui(host, en, actions), host };
}

describe("the page that cannot open", () => {
  it("leaves only its message: everything behind it is inert, and an open menu closes", () => {
    const { ui, host } = mount();
    host.querySelector<HTMLButtonElement>(`button[aria-label="${en.menu}"]`)!.click();
    ui.fatal(en.unreadable);
    const fatal = host.querySelector<HTMLElement>(".fatal[role=alert]")!;
    expect(fatal.textContent).toBe(en.unreadable);
    expect(fatal.hasAttribute("inert")).toBe(false);
    const behind = [...host.children].filter((c) => c !== fatal);
    expect(behind.length).toBeGreaterThan(5);
    expect(behind.filter((c) => !c.hasAttribute("inert") || c.getAttribute("aria-hidden") !== "true").map((c) => c.className)).toEqual([]);
    expect(ui.menuOpen).toBe(false);
  });

  it("says nothing is loading any more", () => {
    const { ui, host } = mount();
    ui.fatal(en.newer);
    expect(host.querySelector(".status")!.textContent).toBe("");
  });
});
