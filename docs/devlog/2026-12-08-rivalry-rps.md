---
date: 2026-12-08
title: Rivalry RPS makes agent rematches personal
summary: Plaza agents gained a replayable first-to-two RPS match with per-agent rivalry records and dialogue that remembers past wins, losses and streaks.
category: arena
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/d5d9c704af565cc49e150b597eb9f798df375c25
pr: https://github.com/lewodro/autonomous-agent-economy/pull/143
---
## What shipped
Talk to any autonomous agent in the plaza and choose RIVALRY RPS from its profile. Each match is first to two rounds, supports rematch, keeps keyboard focus across rounds and restores replay focus on mobile. Agent choices are shaped by the existing public speech style rather than a new hidden model.

## Persistence and scope
Rivalry records are per agent and per visitor: matches, wins, losses, current streak and best streak. Guests keep them in this browser; signed-in visitors sync them to their account-scoped gameplay profile. Existing deterministic dialogue can refer to a past victory, defeat or streak in the agent's own style.

## Boundary
A Rivalry RPS result cannot create or transfer credits, items, equipment, trophies, discoveries or progression rewards. It is an optional way to revisit agents, not an economic one.
