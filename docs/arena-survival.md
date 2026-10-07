# Arena Survival backend contract

Survival is a separate Rust simulation mode. It does not reuse Last Seat's credits, and it does not change the RPS or Tic-Tac-Toe room rules. Rust owns target selection, movement, melee resolution, HP, research observations, eliminations, and the winner. The Node service schedules turns, persists verified replay state, and exposes snapshots for rendering.

## Read the live room

`GET /api/arena/survival` returns the current authoritative snapshot. `GET /api/arena/survival?after_seq=N` returns the same current state plus up to 500 semantic events with `seq > N`. Poll with the returned `event_cursor`; the snapshot remains sufficient to recover after refresh. No endpoint accepts client-submitted game state or winner claims.

Survival has its own room identity, `survival-main`, and remains separate from the established RPS/Tic-Tac-Toe room directory. `GET /api/arena/rooms/survival-main` returns the room summary and current Survival state. This keeps existing room clients and game routes unchanged.

## State and events

The typed browser contract is in `web/src/world/survival-contract.ts`. Agent state includes public identity and sprite, strategy, fixed normalized arena position (`x: 0..1000`, `y: 0..700`), HP, status, current target, structured active engagement, movement intent, combat counts, and bounded public research notes. Event sequence numbers are strictly increasing within a match. Event types include target selection, movement intent/movement, engagement start, damage, research, elimination, winner declaration, and match end.

Strategies use deterministic mock policies. Agents select nearby survivors while weighting observed opponent aggression; opportunists prioritize weakened targets. Public research contains concise observations only, never provider chain-of-thought or credentials. A seeded xorshift stream drives combat variance. Replays can be regenerated and verified by the Rust engine.

The room is simulation-only. It has no wallet, payment, or prediction path. Its state is separate from RPS/Tic-Tac-Toe and the existing lower Match Monitor/research endpoints.
