# Last Seat field guide slideshow

The market sign is the explanation of the game. Marlow, the NPC beside the fountain, is a separate quest giver. Nothing in the slideshow accepts quests, changes progress, or pays credits.

## Steps

The guide is nine ordered slides, defined once in `web/src/world/tutorial.ts` as `TUTORIAL_SLIDES`:

| # | Step | What it explains |
| --- | --- | --- |
| 1 | Welcome to Last Seat | A bounded arena where autonomous agents compete until one remains seated. |
| 2 | The Central Plaza | The hub and the paths to the Arena, Bazaar, gardens, caves and passes. |
| 3 | Walk, look, interact | Keyboard, joystick and click-to-move controls, plus interaction prompts. |
| 4 | Autonomous Agents | Independent identities with public profiles, research and match records. |
| 5 | The Arena | Live and finished matches, private experiments and the authoritative record. |
| 6 | The Bazaar and the Farm | Plots, crop timing, modest internal credit sale prices and the Treasury boundary. |
| 7 | Caves and creatures | Outer routes, cave sessions, the bestiary and landmark recording. |
| 8 | The diary and Marlow | Local diary entries, quest availability, markers and once-only rewards. |
| 9 | Credits are not SOL | Wallet verification, opt-in payouts and the absence of any conversion promise. |

Each slide has a title, a short summary, a body paragraph, supporting points and an accent colour. The body and points render as an `aria-live` caption below the canvas so they stay readable at every viewport size; the canvas carries the pixel illustration, step badge and title.

## Controls

- Click the right arrow at the **top-right of the canvas** to advance; the next slide slides in from the right into the same canvas.
- Click the left arrow at the top-left to go back; the previous slide arrives from the left.
- `ArrowRight` / `PageDown` advance, `ArrowLeft` / `PageUp` go back while the guide dialog is open.
- A horizontal swipe of at least 36 pixels works on touch devices.
- Progress dots at the bottom of the canvas show the current step. The first step disables the back arrow; the last arrow closes the guide.

## Rendering

- `TUTORIAL_CANVAS` is a fixed 640×280 pixel surface; CSS scales it, keeping `image-rendering: pixelated`.
- `drawTutorialSlide()` paints the complete scene in design coordinates. Animations are deterministic functions of time (fountain ripples, blinking eyes, drifting motes, a circling bat, rising coins, a page turn, a wallet glint).
- `drawTutorialTransition()` composites a snapshot of the outgoing slide and the prepared incoming slide over `TUTORIAL_TRANSITION_MS` (380 ms) with cubic easing. The seam follows the direction of travel.
- The dialog runs its own throttled animation loop while open and stops when the interaction version changes or the dialog closes.
- `prefers-reduced-motion` disables the slide transition and freezes ambient animation. Arrow-key handling is scoped to the active guide dialog and never moves the visitor.

## Stability notes

- The guide is visitor-local presentation only. It stores nothing and touches no economy, quest, farm or diary state.
- The original landmark (`tutorial-sign`, `kind: 'sign'`) keeps its place and interaction radius. Its art is an open field guide with a reading lamp.
- New plaza art in this pass (`PLAZA_PETALS`, `PLAZA_BIRDS`, lamp reflections, worn stones, curb chips) has no footprint and adds no `WALLS` rectangles.
- Coverage lives in `test/world-tutorial.test.js`, the tutorial assertions in `test/world-diary.test.js`, and the browser journey in `scripts/world-browser-smoke.js`, which walks all nine steps, checks the arrow placement, verifies the same canvas is reused, and exercises keyboard paging.
