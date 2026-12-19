# Boo Blocks in Ghostly's own end-to-end suite

`apps-blocks.spec.ts` runs the built Boo Blocks inside a real Ghostly web client, two peers in one chat, on Ghostly's
e2e harness. It is kept here, not in Ghostly, and run from a checkout of Ghostly's `dev`:

```sh
npm run build                                  # here: dist/index.html
git clone --branch dev https://github.com/MiguelMedeiros/ghostly /tmp/ghostly-dev
cd /tmp/ghostly-dev && npm ci
cp ~/code/ghostly-boo-blocks/test/ghostly-e2e/apps-blocks.spec.ts e2e/web/
BLOCKS_DIST=~/code/ghostly-boo-blocks/dist/index.html \
BLOCKS_MANIFEST=~/code/ghostly-boo-blocks/ghostly-app.json \
BLOCKS_SHOTS=/tmp/blocks-shots \
E2E_WEB_PORT=4391 \
npx playwright test -c e2e/playwright.config.ts --project=web apps-blocks
```

The spec signs a bundle of the build with a throwaway key made from a fixed label (as Ghostly's own app specs do)
and serves it, with a store that lists it, at `raw.githubusercontent.com` URLs answered by the test: nothing leaves
the machine and no real key is used. Ana installs Boo Blocks from the store and opens it in her chat with Bob, Bob
installs it from her card, they build at once and see each other's name, each closes and reopens Boo Blocks, Ana leaves
while Bob builds and gets his work when she comes back, and Bob reloads Ghostly and finds the same world.
`BLOCKS_SHOTS` (optional) is where it saves screenshots. Pick an `E2E_WEB_PORT` no other run uses: locally the suite
reuses a server already listening on its port.

## Desktop on macOS

`desktop-blocks.spec.ts` runs the same flow in two Ghostly Desktop apps on one Mac (the system WKWebView), each
Boo Blocks in its own app window, driven through the test driver of a debug build (Ghostly's `e2e/README.md`, "Desktop
on macOS"). The build must carry the e2e suite's store switch, `VITE_APPS_TEST=1`:

```sh
cd /tmp/ghostly-dev
VITE_APPS_TEST=1 npm run desktop:macos:build      # target/debug/bundle/macos/Ghostly.app
cp ~/code/ghostly-boo-blocks/test/ghostly-e2e/desktop-blocks.spec.ts e2e/desktop-macos/
BLOCKS_DIST=~/code/ghostly-boo-blocks/dist/index.html \
BLOCKS_MANIFEST=~/code/ghostly-boo-blocks/ghostly-app.json \
BLOCKS_SHOTS=/tmp/blocks-shots \
GHOSTLY_DESKTOP_APP=/tmp/ghostly-dev/target/debug/bundle/macos/Ghostly.app \
npx playwright test -c e2e/playwright.desktop-macos.config.ts desktop-blocks
```

The store's files come from a local server the debug build's test fetcher reads (`window.__ghostlyAppsStore`),
since WebDriver-less Desktop cannot route requests. `BLOCKS_SHOTS` gets the world as each side drew it (the canvas
only, read right after a frame). It uses ports 49801 to 49811.

## Linux Desktop with the web app

`desktop-web-blocks.spec.ts` runs the flow between a Linux Ghostly Desktop (WebKitGTK, Boo Blocks in its own app
window, driven through WebDriver) and the web app (Chromium), both ways: the Desktop opens Boo Blocks first and the
web installs it from the card, then the web first. It runs on Ghostly's matrix harness (its pkarr relay, HyperDHT
testnet and web build), so it goes in `e2e/matrix/`. A Linux Desktop has no WebRTC and the harness's browser has no
Iroh unless given a relay, so the two go live over Iroh through a local relay, `IROH_RELAY`. Without one the chat
stays on the DHT, which carries the app card as its text only, and Boo Blocks cannot start.

```sh
cd /tmp/ghostly-dev
VITE_APPS_TEST=1 npm run tauri -- build --debug --no-bundle    # target/debug/ghostly
docker run -d --rm --name blocks-iroh-relay -p 127.0.0.1:3340:3340 n0computer/iroh-relay:v1.3.0 --dev
cp ~/code/ghostly-boo-blocks/test/ghostly-e2e/desktop-web-blocks.spec.ts e2e/matrix/
BLOCKS_DIST=~/code/ghostly-boo-blocks/dist/index.html \
BLOCKS_MANIFEST=~/code/ghostly-boo-blocks/ghostly-app.json \
BLOCKS_SHOTS=/tmp/blocks-shots \
IROH_RELAY=http://127.0.0.1:3340 \
MATRIX_WEB_PORT=4392 MATRIX_WORKERS=1 \
xvfb-run -a npx playwright test -c e2e/playwright.matrix.config.ts desktop-web-blocks
```

Each test notes the transport both sides showed and, in seconds from its start, when each step ended.

## From the official store

`apps-blocks-store.spec.ts` (tag `@network`) needs the internet and no build of Boo Blocks: Ghostly's preloaded store
is read from GitHub, Boo Blocks is installed from its listing (the published bundle, signed by the Boo Blocks key),
opened in a chat, installed by the contact from the card, and both build. Copy it to `e2e/web/` and run
`npx playwright test -c e2e/playwright.config.ts --project=web apps-blocks-store`. Right after a store change, raw
GitHub serves the old index for up to 5 minutes; the spec presses Refresh until the new one shows.
