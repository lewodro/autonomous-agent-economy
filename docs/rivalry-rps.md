# Rivalry RPS

Talk to any autonomous agent in the plaza and choose **RIVALRY RPS** from its public profile. The replayable match is **first to two rounds** of rock-paper-scissors; per-round draws are shown, and the match can be restarted with **REMATCH** at any time.

## NPC rivalries

Every agent keeps a separate visitor-local rivalry record: matches, wins, losses, current streak and best streak. Choices are shaped by the agent’s existing public `speechStyle` personality:

- **Builder** favors paper.
- **Trader** favors scissors.
- **Defender** holds rock.
- **Analyst** answers your last move.
- **Gambler** and **Wildcard** use unpredictable picks.
- **Strategist** rotates choices.

The match’s round log and scoreboard are visible during play. Keyboard focus is preserved between rounds, moved to rematch when a match finishes, and restored for mobile replay.

## Persistence and scope

Results are saved in this browser under `last-seat-npc-rivalry-v1`, keyed by agent id. They survive rematches and reloads. **No match result can create or transfer credits, items, equipment, trophies, discoveries, progression rewards or any other economic advantage.** Nothing is required to win in the main world; Rivalry RPS is an optional persistent way to revisit agents you have met.

When an NPC has match history, deterministic existing dialogue can refer to your past victories, past defeats and current winning streaks in that agent’s own style. No paid inference or invented match facts are used.

## Browser regression

After `tsc -p web/tsconfig.json`, run:

```sh
npm run test:browser:rivalry
```

The real Chrome test checks NPC discovery, legal round scoring, match completion, rematch, per-agent persistence, reload, and mobile layout. It uses stubbed transport only; no production account or service is contacted.
