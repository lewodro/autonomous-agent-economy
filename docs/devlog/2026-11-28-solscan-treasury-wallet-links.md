---
date: 2026-11-28
title: Show treasury and wallet links on Solscan
summary: The Treasury page and account dialog now show validated Solscan links and full-address copy, while manually claimed addresses stay unverified until a signed challenge proves ownership.
category: infrastructure
status: merged
commit: https://github.com/lewodro/autonomous-agent-economy/commit/d686e37b7b4eeb23662c505f30b71cc68141fc5a
pr: https://github.com/lewodro/autonomous-agent-economy/pull/107
---
## Treasury
The public Treasury page shows a shortened linked address with full-address copy and a Solscan account link, using the configured Solana network for the explorer URL.

## Account claims
A Clerk-backed account can store a manually supplied public address as unverified. Only a successful signed challenge promotes it to verified. Duplicate unverified claims are allowed so an address cannot be reserved by typing it, while active signature-verified wallets stay unique.

## Boundary
Treasury and personal wallet surfaces remain separate, and real payouts stay disabled. Tests cover wallet persistence, logout and login projection, account isolation and ignored browser-supplied account ids.
