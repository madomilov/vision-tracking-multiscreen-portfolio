# Vision tracking multiscreen portfolio

A portfolio where every browser window is a hole cut into the same room. The view follows your head,
and the room notices what you look at.

Online: https://madomilov.github.io/vision-tracking-multiscreen-portfolio/

## Run it

Windows: install Node, then double-click `start.bat`.
Anywhere else: `node server.mjs`, then open http://localhost:4186.

Nothing needs installing with npm, and it works offline. Use Chrome or Edge at 100% zoom.

## Try it

1. Make the browser window about half the screen, choose "Open another window", and drag both around.
2. Choose "Let it see you", hold still for a second, then lean. The cube portrait on the wall becomes you.
3. Choose "Let it see where you look" and follow the red ball. It then tells you how accurate it is.
4. Look at a project for a second to open it. Look at another window to wake it.
5. Set your screen size (diagonal, in inches) in Settings. This is what makes the depth look right.

Everything also works with a mouse, a keyboard or a phone. On Wayland the browser can't see where its
windows are, so they are treated as sitting side by side.

## Files

| Change this | Here |
| --- | --- |
| Project text and where each object sits | `docs/projects.js` (keep `docs/cv.html` in step) |
| CV | `docs/cv.html` |
| The room and the objects | `docs/world.js` |
| What looking, hovering and clicking do | `docs/main.js` |
| Eyes to a point on the screen, and the calibration path | `docs/gaze.js`, tested by `node test/gaze.test.mjs` |
| Camera to head, eyes and portrait | `docs/tracker.js` |
| Window positions and messages between windows | `docs/sync.js` |

`docs/vendor`: three 0.188.0 (MIT) and @mediapipe/face_mesh 0.4.1633559619 (Apache 2.0).
