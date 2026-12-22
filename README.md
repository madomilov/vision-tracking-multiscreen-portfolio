# Two-window room

Every browser window is a hole cut into the same room, and the view follows your head.

## Run it

Online: https://madomilov.github.io/two-window-room/

Windows: install Node, then double-click `start.bat`.
Anywhere else: `node server.mjs`, then open http://localhost:4186.

Nothing needs installing with npm, and it works offline. Use Chrome or Edge at 100% zoom.

## Try it

1. Make the browser window about half the screen.
2. Choose "Open another window" and drag the two around.
3. Choose "Use my camera", look at the middle of the screen, hold still for a second, then lean.
4. Set your screen size (diagonal, in inches) in Settings. This is what makes the depth look right.

On Wayland the browser can't see where its windows are, so they are treated as sitting side by side.

## Files

- `docs/main.js`: eye position, perspective, controls
- `docs/world.js`: the room
- `docs/sync.js`: window positions and messages between windows
- `docs/tracker.js`: camera to head position
- `docs/vendor`: three 0.188.0 (MIT), @mediapipe/face_detection 0.4.1646425229 (Apache 2.0)
