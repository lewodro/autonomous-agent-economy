---
date: 2026-12-09
title: Rematch the shared Tic-Tac-Toe table
summary: A finished shared-table match can be restarted by its seated players with a fresh board and id, while world, progression and economic records stay untouched.
category: arena
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/44dd6bb0ed34abefc80ecc7633ee589389e5b563
pr: https://github.com/lewodro/autonomous-agent-economy/pull/145
---
## What shipped
Once a verified shared Tic-Tac-Toe match is finished, a seated player can choose Rematch. The same seats and opponent are kept, a new match id is created, and the board, moves, result and status reset to playing. Rematches can repeat without leaving and rejoining. Unseated spectators cannot trigger one, and a rematch is rejected before a result or while a match is still playing.

NPC practice against the Founder reuses the same verified rules and policy. Existing rivalry records can shape deterministic NPC dialogue about past wins, losses and streaks without paid inference or invented match facts.

## What it does not touch
No world, diary, progression, equipment, trophy or economic record is rewritten, and no additional reward is granted. Download the previous move record before rematching if you want to keep that match JSON locally.
