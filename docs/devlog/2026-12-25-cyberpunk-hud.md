---
date: 2026-12-25
title: Cyberpunk survival HUD for the first-person world
summary: The first-person world moves to a cleaner survival-style HUD: stacked vitals bottom-left, compact hotbar bottom-center, comms bottom-right, minimap top-right and a single contextual prompt — with the old persistent key legend and resource strip removed from play view.
commit: https://github.com/lewodro/autonomous-agent-economy/commit/f6f65a67
category: world
status: open-pr
---
## Why
The first-person HUD had grown into a mix of pixel-era keycap legend, six resource counters, a chat bar, a hotbar and a minimap competing for the same edges. It looked like several different games layered together. The redesign moves it toward a compact survival-game layout (vitals, belt and prompt) with a cool cyberpunk glass palette shared by the cave strip, menus and dialogs.

## Layout
- Bottom-left: stacked HP and stamina bars inside a slim glass card.
- Bottom-center: three-slot hotbar; the six-resource strip is hidden in first-person and remains in the overhead/character screens.
- Bottom-right: compact COMMS pill with online/stream indicator; the chat panel opens in the same corner.
- Top-right: minimap below the Character/Menu controls.
- Top-left: compact account/XP rail and location tag; compass and bearing stay top-center.
- Contextual prompt remains a single line above the hotbar and only appears when there is something to use; the permanent WASD/Drag/Space/Shift legend is removed from the play view.
- Cave HUD, menu, dialogs, hotbar picker and item tooltip share the same cyan/magenta glass material.

## Verification
- All DOM ids and server authority are unchanged. The overhead map layout keeps its existing HUD contract for accessibility and smoke checks.
- `node --test` full suite passes (1018 tests, 1014 pass, 4 skipped).
- `npm run test:browser:cave:world` passes on desktop 1280×800 and mobile 390×844, including the cave HUD/vitals fit checks.
- A headless desktop/mobile screenshot check confirms the first-person HUD has no overlap or horizontal overflow; mobile COMMS sits below the compass.
