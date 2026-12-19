/**
 * Boo Blocks, a Ghostly mini-app. The runner gives it `window.ghostly` (the broker, see src/vendor/miniApp.ts); opened
 * outside the runner in a dev server, it runs alone on a stand-in broker that keeps nothing.
 *
 * Looking around is by dragging: the runner's sandbox has no `allow-pointer-lock`, so the mouse is never captured.
 * The block under the cursor (or under the centre, for keys and touch) is the one acted on.
 */
import type { MiniAppApi, MiniAppContext } from "./vendor/miniApp.ts";
import { AIR, BLOCKS, PALETTE, WATER } from "./blocks.ts";
import { Core } from "./core.ts";
import { Player, EYE } from "./player.ts";
import { raycast, type Hit } from "./raycast.ts";
import { FOV, ghostInView, Renderer, type Ghost } from "./render/renderer.ts";
import { project, rayThrough, wrapAngle, type Vec3 } from "./render/math.ts";
import { Sound } from "./sound.ts";
import { stringsFor } from "./strings.ts";
import type { Contact } from "./sync.ts";
import { inWorld, SIZE_X, SIZE_Y, SIZE_Z, spawnPoint } from "./terrain.ts";
import { Ui } from "./ui.ts";
import { createWheelStepper } from "./wheel.ts";
import "./style.css";

/** Where the person stood, kept per chat so they come back to it. */
const ME_KEY = "me";
const LOOK = 0.0055;
const TURN = 2.2;

/** A broker that keeps nothing, for `vite` in a browser tab. */
function standIn(): MiniAppApi {
  const store = new Map<string, unknown>();
  return {
    context: async () => ({ version: "dev", inChat: false, peer: null }),
    file: async () => new ArrayBuffer(0),
    storage: {
      get: async (key) => store.get(key) as never,
      set: async (key, value) => void store.set(key, value),
      delete: async (key) => void store.delete(key),
      keys: async () => [...store.keys()],
    },
    chat: { send: async () => Promise.reject(new Error("not-allowed")), on: () => () => {} },
    close: async () => {},
  };
}

async function main(): Promise<void> {
  const host = document.getElementById("app")!;
  const api = (window as { ghostly?: MiniAppApi }).ghostly ?? standIn();
  let renderer: Renderer | null = null;
  let player: Player | null = null;
  let ghost: (Ghost & { target: Vec3; targetYaw: number }) | null = null;
  let ui: Ui | null = null;
  const sound = new Sound();
  let strings = stringsFor(undefined).strings;
  const contactName = (contact: Contact | null) => contact?.name ?? strings.yourContact;
  let lastContact: string | null = null;

  const showPeer = (state: string, contact: Contact | null) => {
    host.dataset.peer = state;
    if (!ui) return;
    if (state === "alone") ui.setStatus(strings.alone);
    else if (state === "waiting") ui.setStatus(strings.waiting);
    else ui.setStatus(strings.together(contactName(contact)));
  };

  // Made before anything is awaited: it hears the contact from the start.
  const core = new Core(api, {
    onBlock: (cell) => {
      const x = cell % SIZE_X;
      const z = Math.floor(cell / SIZE_X) % SIZE_Z;
      const y = Math.floor(cell / (SIZE_X * SIZE_Z));
      renderer?.markCell(x, y, z);
    },
    onWorld: (id) => {
      renderer?.markAll();
      host.dataset.ground = core.world.groundHash.toString(16);
      host.dataset.seed = String(id.seed);
    },
    onPeer: (state, contact) => {
      showPeer(state, contact);
      if (state === "here" && lastContact === null) {
        lastContact = contactName(contact);
        // The name comes in the contact's hello, a moment after the peer event: the notice waits for it.
        setTimeout(() => {
          if (lastContact === null) return;
          lastContact = contactName(core.session.contact);
          ui?.notice(strings.contactCame(lastContact), 2500);
          sound.hello();
        }, 700);
      } else if (state !== "here" && lastContact !== null) {
        ui?.notice(strings.contactLeft(lastContact));
        lastContact = null;
        ghost = null;
      }
    },
    onPose: (contact) => {
      if (!contact.pose) return;
      const [x, y, z, yaw] = contact.pose;
      if (!ghost) ghost = { at: [x, y, z], yaw, tint: [0.86, 0.84, 1], target: [x, y, z], targetYaw: yaw };
      ghost.target = [x, y, z];
      ghost.targetYaw = yaw;
    },
    onIncompatible: () => ui?.notice(strings.incompatible, 8000),
  });

  // Null when the client refused it (it did not answer, or the broker went): the page then says so in the browser's
  // language and theme, below.
  const context: MiniAppContext | null = await core.limiter.run(() => api.context()).catch(() => null);
  const dark = context?.theme ? context.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const language = stringsFor(context?.locale ?? navigator.language);
  strings = language.strings;
  document.documentElement.lang = language.lang;
  document.documentElement.dir = language.dir;
  document.title = strings.title;

  let selected = 0;
  let placing = false;
  const held = { forward: false, back: false, left: false, right: false, jump: false, down: false };
  ui = new Ui(host, strings, {
    select: (i) => choose(i),
    // Asked while the world is still being read, it waits for it; a world that could not be opened is kept.
    newWorld: () => {
      void core.newWorld().then((started) => started && respawn());
    },
    toggleSound: () => (sound.enabled = !sound.enabled),
    toggleFly: () => toggleFly(),
    toggleMode: () => {
      placing = !placing;
      ui!.setPlacing(placing);
    },
    hold: (key, down) => {
      held[key] = down;
      sound.wake();
    },
  });

  if (!context) {
    // Nothing else was started: the session only listened, waiting for start().
    core.session.stop();
    ui.fatal(strings.unreadable);
    host.dataset.state = "unreadable";
    return;
  }

  try {
    renderer = new Renderer(ui.canvas);
  } catch {
    ui.fatal(strings.noWebgl);
    host.dataset.state = "no-webgl";
    return;
  }

  try {
    await core.open(context);
  } catch {
    // The client refused reading the world (it did not answer, or its storage failed): nothing was started.
    ui.fatal(strings.unreadable);
    host.dataset.state = "unreadable";
    return;
  }
  if (core.newer) {
    ui.fatal(strings.newer);
    host.dataset.state = "newer";
    return;
  }
  const world = core.world;
  let firstTime = false;
  const saved = await core.limiter.run(() => api.storage.get(ME_KEY)).catch(() => undefined);
  // A small step aside, at random: two people arriving together start next to each other, not inside each other.
  const aside = (): number => Math.floor(Math.random() * 7) - 3;
  const spawn = () => spawnPoint(world.cells, aside(), aside());
  player = new Player(spawn());
  if (Array.isArray(saved) && saved.length === 6 && saved.every((n) => typeof n === "number" && Number.isFinite(n))) {
    const [x, y, z, yaw, pitch, flying] = saved as number[];
    if (x >= 0 && z >= 0 && x <= SIZE_X && z <= SIZE_Z && y >= 0 && y <= SIZE_Y + 20) {
      Object.assign(player, { x, y, z, yaw: wrapAngle(yaw), pitch: Math.max(-1.55, Math.min(1.55, pitch)), flying: flying === 1 });
    }
  } else {
    // The first time in this chat: how to play. Where the person stands is kept from now on, so it shows once. Not over
    // the menu or a dialog the person opened while the world loaded: the help would hide the buttons that have the keyboard.
    if (!ui.menuOpen) ui.showHelp(true);
    firstTime = true;
  }
  player.unstick(world);
  ui.setFlying(player.flying);
  showPeer(core.session.state, core.session.contact);

  function respawn(): void {
    if (!player) return;
    [player.x, player.y, player.z] = spawn();
    player.vx = player.vy = player.vz = 0;
  }

  function choose(i: number): void {
    selected = (i + PALETTE.length) % PALETTE.length;
    const kind = BLOCKS[PALETTE[selected]];
    ui!.select(selected, kind ? strings.blocks[kind.key] : "");
  }
  choose(0);

  function toggleFly(): void {
    // Fly pressed on a touch screen while the world is still being read: there is no one to fly yet.
    if (!player) return;
    player!.flying = !player!.flying;
    player!.vy = 0;
    ui!.setFlying(player!.flying);
  }

  // Where the person points: the cursor while a mouse is over the world, the centre otherwise.
  let aim: [number, number] | null = null;
  let pointed: Hit | null = null;

  function target(at: [number, number] | null): Hit | null {
    const rect = ui!.canvas.getBoundingClientRect();
    const ndcX = at ? ((at[0] - rect.left) / rect.width) * 2 - 1 : 0;
    const ndcY = at ? 1 - ((at[1] - rect.top) / rect.height) * 2 : 0;
    const dir = rayThrough(player!.yaw, player!.pitch, FOV, rect.width / Math.max(1, rect.height), ndcX, ndcY);
    return raycast(world, [player!.x, player!.y + EYE, player!.z], dir);
  }

  /** Breaks or places a block. Returns what to say when nothing happened and the person should hear why, else null. */
  function act(place: boolean, at: [number, number] | null): string | null {
    sound.wake();
    const hit = target(at);
    if (!hit) return place ? strings.nothingToPlace : strings.nothingToBreak;
    if (place) {
      const [x, y, z] = hit.before;
      const block = PALETTE[selected];
      if (!inWorld(x, y, z)) return strings.nothingToPlace;
      if (BLOCKS[block]?.solid && player!.overlaps(x, y, z)) return strings.noRoomYou;
      if (ghost && BLOCKS[block]?.solid && Math.abs(ghost.at[0] - (x + 0.5)) < 0.7 && Math.abs(ghost.at[2] - (z + 0.5)) < 0.7 && y >= Math.floor(ghost.at[1]) && y < ghost.at[1] + 1.5) return strings.noRoomContact(contactName(core.session.contact));
      if (core.place(x, y, z, block)) sound.place(BLOCKS[block]!.sound);
      else if (world.full) ui!.notice(strings.worldFull);
    } else {
      const [x, y, z] = hit.cell;
      const block = world.get(x, y, z);
      if (BLOCKS[block]?.fixed) return strings.cannotBreak;
      if (core.place(x, y, z, AIR)) sound.breakBlock(BLOCKS[block]?.sound ?? "stone");
      else if (world.full) ui!.notice(strings.worldFull);
    }
    return null;
  }

  /** Q and E: the same as a click at the centre, and a word when nothing happened (the world shows no cursor to them). */
  function actByKey(place: boolean): void {
    const miss = act(place, null);
    if (miss) ui!.hint(miss);
  }

  // Pointer: drag to look; a click (or a tap) that did not drag acts.
  const canvas = ui.canvas;
  const pointers = new Map<number, { x: number; y: number; startX: number; startY: number; moved: boolean; button: number; type: string }>();
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus();
    sound.wake();
    ui!.closeMenus();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser does not know as active (a synthetic one): the drag still works over the canvas.
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false, button: e.button, type: e.pointerType });
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse") aim = [e.clientX, e.clientY];
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!p.moved && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > 6) p.moved = true;
    if (p.moved && [...pointers.keys()][0] === e.pointerId) {
      const k = p.type === "mouse" ? LOOK : LOOK * 1.4;
      player!.yaw = wrapAngle(player!.yaw - dx * k);
      player!.pitch = Math.max(-1.55, Math.min(1.55, player!.pitch - dy * k));
    }
  });
  const release = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (!p || p.moved || e.type === "pointercancel") return;
    // A mouse breaks with the main button and places with the second; the wheel pressed (picking a block with it) and
    // the side buttons do nothing.
    if (p.type === "mouse") {
      if (p.button === 0 || p.button === 2) act(p.button === 2, [e.clientX, e.clientY]);
    } else act(placing, [e.clientX, e.clientY]);
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse") aim = null;
  });
  // A slot per notch, a few per trackpad swipe, and Shift + wheel (sideways) the same way as without: see wheel.ts.
  const wheelSteps = createWheelStepper({ now: () => performance.now(), pageHeight: () => canvas.clientHeight });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    // Ctrl + wheel, or a pinch on a trackpad (it comes with ctrlKey), is a zoom, not a pick.
    if (e.ctrlKey) return;
    const steps = wheelSteps(e);
    if (steps !== 0) choose(selected + steps);
  }, { passive: false });

  const keys = new Set<string>();
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLButtonElement && (e.code === "Space" || e.code === "Enter")) return;
    // Ctrl, Alt or ⌘ with a key is the browser's or the system's shortcut (Ctrl+F, Ctrl+E, ⌘+A), not a move.
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    sound.wake();
    // The menu and the dialogs close in Ui's own listener.
    if (e.code === "Escape") return;
    if (ui!.menuOpen) return;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
    keys.add(e.code);
    if (e.repeat) return;
    const digit = /^Digit(\d)$/.exec(e.code);
    if (digit) choose(digit[1] === "0" ? 9 : Number(digit[1]) - 1);
    else if (e.code === "Minus") choose(10);
    else if (e.code === "Equal") choose(11);
    else if (e.code === "KeyF") toggleFly();
    else if (e.code === "KeyQ") actByKey(false);
    else if (e.code === "KeyE") actByKey(true);
  });
  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
    // A Mac sends no keyup for a key let go while ⌘ is down: letting go of ⌘ lets go of them all.
    if (e.key === "Meta") keys.clear();
  });
  window.addEventListener("blur", () => {
    keys.clear();
    for (const k of Object.keys(held) as (keyof typeof held)[]) held[k] = false;
  });

  // Where the person stands is kept every few seconds and when the page goes.
  let savedPose = "";
  const savePose = () => {
    const p = player!;
    const value = [p.x, p.y, p.z, p.yaw, p.pitch, p.flying ? 1 : 0].map((n) => Math.round(n * 100) / 100);
    const text = JSON.stringify(value);
    if (text === savedPose) return;
    savedPose = text;
    void core.limiter.run(() => api.storage.set(ME_KEY, value)).catch(() => (savedPose = ""));
  };
  setInterval(savePose, 5000);
  if (firstTime) savePose();
  const leave = () => {
    savePose();
    void core.store.flush();
  };
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && leave());

  let noticedFull = false;
  setInterval(() => {
    // Also here, not only in the frame loop: a window out of sight gets few frames or none.
    if (world.edits.size !== shownEdits) host.dataset.edits = String((shownEdits = world.edits.size));
    if (core.store.storageFull && !noticedFull) ui!.notice(strings.storageFull, 8000);
    if (core.store.failed && !noticedFull) ui!.notice(strings.storageFailed, 8000);
    noticedFull = core.store.storageFull || core.store.failed;
  }, 1000);

  renderer.markAll();
  renderer.rebuild(world, [player.x, player.y, player.z]);
  host.dataset.state = "ready";
  host.dataset.ground = world.groundHash.toString(16);
  host.dataset.edits = String(world.edits.size);

  let last = performance.now();
  let lastScene = "";
  let shownEdits = world.edits.size;
  let stepAt = 0;
  // The system's reduce-motion setting, read at each frame (it can change while the page is open).
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const p = player!;
    const down = (...codes: string[]) => codes.some((c) => keys.has(c));
    if (down("ArrowLeft")) p.yaw += TURN * dt;
    if (down("ArrowRight")) p.yaw -= TURN * dt;
    p.yaw = wrapAngle(p.yaw);
    if (down("ArrowUp")) p.pitch = Math.min(1.55, p.pitch + TURN * 0.6 * dt);
    if (down("ArrowDown")) p.pitch = Math.max(-1.55, p.pitch - TURN * 0.6 * dt);
    const forward = (down("KeyW") || held.forward ? 1 : 0) - (down("KeyS") || held.back ? 1 : 0);
    const strafe = (down("KeyD") || held.right ? 1 : 0) - (down("KeyA") || held.left ? 1 : 0);
    p.update(world, { forward, strafe, jump: down("Space") || held.jump, down: down("ShiftLeft", "ShiftRight") || held.down }, dt);
    p.unstick(world);
    if (p.walked - stepAt > 2.1) {
      stepAt = p.walked;
      sound.step(BLOCKS[world.get(Math.floor(p.x), Math.floor(p.y - 0.1), Math.floor(p.z))]?.sound);
    }
    core.session.move([p.x, p.y, p.z, p.yaw, p.pitch]);

    const eye: Vec3 = [p.x, p.y + EYE, p.z];
    const rebuilt = renderer!.rebuild(world, eye, 8) > 0;
    // How many cells were changed, for the tests (and anyone curious with the inspector).
    if (world.edits.size !== shownEdits) host.dataset.edits = String((shownEdits = world.edits.size));
    pointed = target(aim);
    const ghosts: Ghost[] = [];
    if (ghost) {
      const k = 1 - Math.exp(-dt * 12);
      for (let i = 0; i < 3; i++) ghost.at[i] += (ghost.target[i] - ghost.at[i]) * k;
      let turn = ghost.targetYaw - ghost.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      ghost.yaw += turn * k;
      // The ghost floats, bobbing gently; with reduced motion it floats still (and a still scene is not drawn again).
      const bob = 0.12 + (reducedMotion.matches ? 0 : Math.sin(now / 400) * 0.06);
      // A ghost right where the camera is would fill the screen: it shows once it is a step away.
      const near = Math.hypot(ghost.at[0] - eye[0], ghost.at[1] + 1 - eye[1], ghost.at[2] - eye[2]) < 1.2;
      if (!near) ghosts.push({ at: [ghost.at[0], ghost.at[1] + bob, ghost.at[2]], yaw: ghost.yaw, tint: ghost.tint });
    }
    const underwater = world.get(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2])) === WATER;
    // Drawn only when something on screen changed: an idle world costs no GPU time (and no battery).
    // A ghost out of view counts for nothing: its bob alone would redraw the world many times a second.
    const rect = canvas.getBoundingClientRect();
    const viewProjection = ghosts.length ? renderer!.viewProjectionFor(eye, p.yaw, p.pitch) : null;
    const seen = viewProjection ? ghosts.filter((g) => ghostInView(viewProjection, g)) : ghosts;
    const scene = JSON.stringify([eye.map((v) => v.toFixed(3)), p.yaw.toFixed(4), p.pitch.toFixed(4), seen.map((g) => [g.at.map((v) => v.toFixed(2)), g.yaw.toFixed(2)]), pointed?.cell, underwater, rect.width, rect.height, devicePixelRatio]);
    if (rebuilt || scene !== lastScene) renderer!.draw(eye, p.yaw, p.pitch, ghosts, pointed ? pointed.cell : null, underwater);
    lastScene = scene;
    if (ghost) {
      ui!.placeName(contactName(core.session.contact), project(renderer!.viewProjection, [ghost.at[0], ghost.at[1] + 1.95, ghost.at[2]], rect.width, rect.height));
    } else ui!.placeName("", null);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // The world takes the keyboard, unless the person put it on a control while the world loaded (a dialog, ⋯, a slot).
  if (!document.activeElement || document.activeElement === document.body) canvas.focus();
}

void main();
