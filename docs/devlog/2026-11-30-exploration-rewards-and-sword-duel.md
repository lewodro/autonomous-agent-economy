---
date: 2026-11-30
title: Turn exploration into rewards, equipment and a real Sword Duel
summary: Discovery groups now pay one-time credits, the Bazaar sells server-authoritative equipment, and equipped gear changes cave combat and a new authoritative Sword Duel.
category: world
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/a82f5e81477e5082a184b58bd3e547d2ba76b541
pr: https://github.com/lewodro/autonomous-agent-economy/pull/110
---
## Discovery rewards
Two server-owned landmark groups of five and six entries pay 5 internal credits each, 10 in total, through the existing idempotent farm command and ledger. Refreshes, duplicate requests, reconnects and guest-to-account migration cannot re-claim them, and the journal shows progress, a claimed state and a credit toast.

## Marketplace equipment
A centrally priced catalog adds the Wooden Sword, Iron Sword, Steel Sword, Frostblade, Light Armor and Health Potion with original pixel icons. Buy, equip, unequip and potion use are atomic, server-authoritative and idempotent; insufficient credits are rejected and one player cannot change another player's inventory.

## Combat
The cave route builds a bounded loadout from the account. Weapon damage and reach, armor mitigation and potion healing change real cave outcomes, and the new Sword Duel resolves through the existing authoritative challenge path. Ownership, credits and inventory stay server-owned, and no second currency or wallet path was added.
