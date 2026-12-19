# Changes

Each version Boo Blocks publishes, newest first. The manifest's `releaseNotes` is the one line people see with an update.

## Unreleased

- A contact's name longer than Boo Blocks shows (32 characters) is cut before a word and ends with "…", so it reads
  as shortened: "Building with Bartholomew Montgomery…". A name with no space to cut at (one long word, Chinese or
  Japanese) is cut at 31 characters plus "…", never inside an emoji, a flag or an accented letter. Before, the name
  stopped mid-word with no mark ("Bartholomew Montgomery-Fitzgeral is here") and read like a typo.

- On a phone, a notice ("Bob is here") no longer covers the open menu (⋯): it waits unseen until the menu closes. The
  status line stays on one line and ends in "…" when the contact's name is long, so it no longer runs under the notice.
- Looking and walking around run smoother on a phone or a computer without a graphics card: the world is drawn only
  where the camera can see it. Before, every frame drew the whole world, behind the person too: on a computer
  drawing without a GPU, turning ran at 15-17 frames a second, now 24-26. The pictures are the same.
- The world shows a ring in the accent colour when it has the keyboard, reached with Tab or Shift+Tab, so a keyboard
  player sees that W A S D, Space and the arrows now move them rather than press a button. Before, the focus left
  the buttons and showed nowhere. A click on the world takes the ring away; Tab brings it back.
- A world where nobody moves, with no contact in it, costs a little less battery: the page no longer makes the
  browser work out its styles again at every frame (300 times in 5 s before, none now).
- With the system's reduce-motion setting on, the contact's ghost floats still instead of bobbing up and down for as
  long as it is in view, and a world where nobody moves is no longer drawn again at every frame because of it.
- A key pressed with Ctrl, Alt or ⌘ is left to the browser and the system: Ctrl+F (find) no longer turns flying on,
  Ctrl+E no longer places a block, and Ctrl with a digit no longer picks a slot, nor does Ctrl + wheel or a pinch on a
  trackpad. On a Mac, a key let go while ⌘ is down no longer keeps the person walking.
- When the chat can't read the world as Boo Blocks opens (the client did not answer, or its storage failed), the page
  says so and asks to close Boo Blocks and open it again. Before, it showed "Loading the world…" for good.
- The same when the chat does not answer Boo Blocks' first question as it opens (which chat, which language): the page
  says it could not read the world, in the browser's language. Before, the page stayed blank for good.
- Building together catches up on a slow link. The chat answers a frame it has no room for with "too fast", and Boo
  Blocks stopped there: the rest of a big world never reached the contact until one of you opened it again, and an
  edit whose frame was refused was lost the same way. It now asks again a moment later and sends what is missing.
- A contact whose name is only blank-looking characters (a Hangul filler, the Braille blank, private-use or
  unassigned code points) shows as "your contact". Before, the tag over their head and the status line showed an
  empty name.
- A world opens faster: the start draws the whole world in one go, and its longest pause, 0.61 s on a page slowed 4x,
  is 0.40 s (0.26 s to 0.21 s at full speed). The same pictures, built from fewer reads and no throwaway arrays.
- The hotbar's 11th and 12th slots show their keys, - and =, and the help and the world's name for a screen reader
  say that 0, - and = choose a block too. Before, both said only 1 to 9, so those three keys were never told.
- The menu (⋯) closed with the mouse gives the keys back to the world. Before, ⋯ kept the focus, so the next Space
  opened the menu again instead of jumping, and the world took no keys until the person clicked it. Closed by
  keyboard, ⋯ keeps the focus, as before.
- The published page has its `<main>` landmark too: the build wrote the page with a plain `<div>`, so the landmark
  above reached only the dev page. Start a new world's red button and a phone's Fly or place-mode button switched on
  read at 4.5:1 or more; before, white on red was 4.49:1, and Walk was white on purple at 3.99:1 (2.48:1 in the dark
  theme). A screen reader hears each hotbar slot's key (1-9, 0, -, =) as its shortcut, and no longer finds the picked
  block's name flashed over the hotbar as stray text outside the page's landmark.
- Screen readers: the world is an application to them, so it no longer sits as a silent, role-less stop that takes
  the focus (`role="application"`, named with the game and its keys), so W A S D, Q, E, the arrows and Space reach the
  game instead of being taken for reading. The notices' status line is always in the page (empty and unseen between
  notices), so "world full", "storage full" and "newer version" are read out the first time. Q and E say why when
  they do nothing (nothing in reach, a block that can't be broken, you or your contact in the way), at most once
  every 1.5 seconds; breaking a block in a full world now says the world is full too. The page's controls sit in a
  `<main>` landmark.
- The help and the New world question are named for a screen reader and keep the keyboard while open. Before, a
  screen reader said only "dialog"; the focus stayed behind them, and Tab from their buttons went on to the hotbar.
  Opened from ? or the menu, Close or Cancel has the keyboard, Tab goes round the dialog's buttons, and closing it
  gives the keys back to the world.
- A click with the mouse's wheel, or its back or forward button, breaks nothing. Before, every button but the right one
  broke the block under the cursor, so pressing the wheel while picking a block with it took a block away.
- A person in the sea climbs out onto the shore: swimming up against a block one above the water, with the head out,
  they come up as from a jump. Before, swimming topped out with the feet just under the water's top, so no shore could
  be reached and the only way out was to fly.
- A save of the old world's blocks refused (storage full or failed) just as New world starts, or as the contact's
  newer world arrives, no longer spoils the new world's next save. Before, it threw, the new world's first blocks were
  not saved until another edit came to their page, and "Storage full" could show for a world that is not full.
- A block picked from the hotbar with the mouse or a finger gives the keys back to the world. Before, the slot kept
  the focus and took Space and Enter for itself, so holding Space neither jumped nor flew up until the person clicked
  the world again. A slot picked by keyboard keeps the focus, as before.
- How to play and New world stand above the top bar, the hotbar and the touch buttons. In a short window (a phone on
  its side, a small window on a computer) the hotbar covered the help's Close button, so a click there picked a block
  instead, and the touch buttons still moved the person behind an open dialog.
- A New world question asked while the world loads gives up the keyboard when the page then says the world was made
  by a newer Boo Blocks or could not be read. Before, it stayed open under that message with the focus in it, so Tab
  and Enter started a new world over the one that could not be shown.
- Start a new world clicked while the world is still loading waits for it to open. When that world turns out to be
  made by a newer Boo Blocks, or can't be read, nothing is started and the stored world is kept, and the page says
  why. Before, the new world was written at once over the stored one, so a newer world was lost and its message never
  showed. A world that opens normally is then replaced by the new one, as asked.
- While the world is loading, Escape closes How to play, the ⋯ menu and the New world question, as it does once the
  world is open. A dialog still open when the world opens keeps the keyboard, and the first-time help no longer opens
  over it. Before, the world took the keyboard behind the open dialog, so Tab went on to the buttons behind it. Fly
  pressed on a touch screen while the world loads no longer throws an error.
- The wheel picks blocks a notch at a time on a trackpad too. Before, every wheel event moved one slot, so a short
  two-finger swipe went round the whole hotbar; now a slot goes by per 50 px of scroll, at most one per event, and
  the first event after a pause moves one slot at once, so a small Mac mouse notch still answers. A sideways scroll
  (Shift + wheel on macOS and in Chrome, while flying down) picks the next block, not the previous one, and an event
  with no movement picks nothing.
- A screen reader hears which block is picked in the hotbar (pressed), whether the ⋯ menu is open (expanded) and
  whether sound is on. Before, the picked slot and the sound switch showed it only by colour and by ✓ or ✗, which
  read out as "check mark" and "multiplication x".
- New world, and taking the contact's newer world, no longer leave the old world's blocks in the new one when the page
  closes (a reload, another chat) while the old blocks are being deleted: the stored world says which world its pages
  belong to, and the next open finishes deleting them. A delete that fails no longer stops the contact being told of
  the new world; it is tried again later. The stored `world` gets an `o` field while the deletes are pending (1.0.1
  ignores it).
- Spanish, French, Italian, Japanese, Simplified Chinese and Arabic, picked from Ghostly's language (until now they
  read in English). In Arabic the page reads right to left, the menu opening under its button; a phone's touch buttons
  stay where they are.

## 1.0.1 (sequence 2)

- The page's count of changed blocks (`data-edits`, read by the end-to-end tests) is kept current on a timer too, not
  only in the frame loop: a window behind another gets few animation frames in WKWebView (Desktop on macOS).

## 1.0.0 (sequence 1)

The first version.

- A world of 128 × 128 blocks and 64 high: hills, beaches, a sea, snow on the peaks and trees, made from a seed the
  same way on every device.
- Fourteen blocks to place (grass, dirt, stone, cobblestone, planks, log, brick, glass, leaves, sand, snow, lantern,
  clay, water), drawn by code; sounds synthesized.
- Walk, jump, swim and fly. Look by dragging, build with the mouse or by keys; buttons on touch screens.
- In a chat: the contact's ghost with their name, both building live, and both copies of the world merging every time
  you are both in, so what one built alone reaches the other. The world and where you stood are kept per chat.
- New world, for both, from the menu.
- English and Brazilian Portuguese.
- Its own icon, drawn by code: a ghost holding a grass block.
