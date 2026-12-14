---
date: 2026-12-09
title: Distinguish Survival minds and inhabit the world
summary: Twenty deterministic Survival archetypes, condition-aware decisions, richer combat narration, living NPC routes and conversations, account-scoped gameplay records, and a scouting activity built on real match placements.
category: arena
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/80b18966a13c55e64890bfc243e1f397568da8ae
---
## Survival

The existing Rust melee simulation now gives each canonical strategy a distinct temperament with grudge, finisher, leader-hunting and discipline weights. Decisions react to HP, group pressure, third-party fights and no-escape situations. Event summaries describe hits, eliminations and leader changes from authoritative state, and the inspector exposes the archetype.

## Living world

Canonical agents keep the shared collision-safe route but vary pace, pauses, reversals and destinations by strategy. Their activity names the real area they are near, recent Arena winners celebrate, returning fighters rest, and nearby agents can stop to talk. NPC speech can reference an agent's latest recorded public match and opponent.

## Player records

A separate account-scoped gameplay document stores watchlists, NPC RPS rivalry records and preferences. Guests remain browser-local. First sign-in merges the local copy idempotently: watchlists union and rivalry records keep the stronger aggregate instead of summing.

## Activity and presentation

Arena scouting lets a spectator pick up to three agents; picks settle only against real final placements and keep a bounded local record. The research wing now uses a sticky, internally scrolling panel, compact expandable commitment cards, filters, pagination, one global commitment status, copyable hashes and validated Solscan links.

## Boundary

No Agent Markets, inference-credit, treasury, payout or production configuration was changed. No deployment was performed.
