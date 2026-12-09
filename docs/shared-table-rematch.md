# Shared Tic-Tac-Toe rematch

The **Free Tic-Tac-Toe table** in the plaza is an existing shared, authoritative match—not a private popup game. Once a verified match is `finished`, any **seated** player can choose **Rematch**.

## What rematch does

- Keeps the same seated players and recognizable practice opponent (`Founder · practice policy`) or human opponent.
- Creates a fresh match id.
- Resets the 3×3 board, moves, result, and match status to `playing`.
- Keeps all world, diary, progression, equipment, trophy and economic records unchanged; no additional reward is granted.
- Allows repeated matches without leaving and rejoining.
- Requires a `finished` match; unseated spectators cannot rematch.
- Rejects rematch requests before a result or while a match is already playing.
- Uses revision-checked moves exactly as before.

**Download move record** remains available for the completed match. Download it before starting a rematch if you want to retain that match’s JSON locally. Previously downloaded records are not changed. Any separately recorded arena/history entries are not rewritten.

## NPC practice

Choose **Practice against Founder**, start, finish, rematch, or rematch again. The Founder practice policy and verified Tic-Tac-Toe rules are reused. Player X always opens each fresh match in this version; seats are not swapped.

## NPC rivalry dialogue

The separate **Rivalry RPS** per-agent records can inform existing deterministic NPC thoughts. Agents can acknowledge past victories, past defeats, and current winning streaks in style-appropriate phrasing. This requires no paid inference and invents no match facts. See [Rivalry RPS](rivalry-rps.md).

## Verification

- `node --test test/world-table.test.js test/world-speech.test.js test/rivalry.test.js`
- Real Chrome component test: practice → result → rematch → reset → repeated rematch; result record retention; mobile viewport.
- Existing shared-table move proof, persistence, expiry, concurrency, and terminal checks remain covered.
