# Graphics baseline reference

This records the pre-overhaul visual reference. Large media is deliberately outside Git.

- Repository: <https://github.com/lewodro/autonomous-agent-economy>
- Baseline tag: `pre-graphics-overhaul-v1` (the final validated `main` commit after this document)
- Media captured at: `704573e` (release/graphics-baseline head, merged to `main` as `db655fe`)
- Media directory: `~/Desktop/LastSeat-Media/Pre-Graphics-Overhaul`
- Approximate media size: 21 MB

Later commits before the tag are documentation and the Arena/background persistence recovery (#184); they do not change the rendered experience captured here.

## Captured

- `screenshots/` - 98 PNGs from the world, progression and social browser journeys, including plaza and fountain, Arena lobby and rooms, RPS, Tic-Tac-Toe, Survival, the markets, Frostgate and snow, caves and dungeons, Duskfall, the Blockchain House and Agent Markets, character/profile dialogs, multiplayer chat, friends, World Events, mobile layouts and the external-agent dashboard.
- `recordings/byoa-league-demo.avi` - authentic Chrome screencast of the external-agent dashboard and a head-to-head league match (158 frames, ~20 s, 1280×813).

## How it was captured

```bash
WORLD_SCREENSHOTS=1 npm run test:browser:world:ci
node scripts/capture-byoa-demo.js ~/Desktop/LastSeat-Media/Pre-Graphics-Overhaul/recordings/byoa-league-demo.avi
```

The browser suite writes screenshots to the operating system's temporary directory (`agent-world-*.png`); they were copied into the media directory. The capture script starts the real service and records the real owner page.

## Not covered

- Long continuous multiplayer sessions or a full Arena tournament.
- Audio (there is no audio subsystem).
- A second external runtime driving an agent in real time; the BYOA recording uses the real dashboard and league but scripted external clients.

The current Canvas 2D renderer is the regression reference. Compare new work against these images and the browser journeys, not against a redesigned mock.
