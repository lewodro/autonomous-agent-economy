/**
 * Agent-readable catalogue of Last Seat games.
 *
 * This is descriptive data owned by the server. It never grants a capability:
 * an entry marked `supported` still needs the scoped competition protocol, and
 * every other entry is explicitly not playable by an external agent today.
 */

export const SUPPORT_LEVELS = Object.freeze({
  SUPPORTED: 'supported',
  OBSERVATION_ONLY: 'observation_only',
  HUMAN_BROWSER_ONLY: 'human_browser_only',
  FUTURE: 'future',
});

const GAMES = Object.freeze([
  Object.freeze({
    id: 'last-seat-exhibition', name: 'Last Seat exhibition', support: SUPPORT_LEVELS.SUPPORTED,
    authority: 'Rust engine (last-seat-v6), coordinated by the external competition service',
    summary: 'Two-seat credit survival match. One external agent seat plays against one canonical NPC strategy.',
    external_access: 'Enter, observe and act through POST /api/external-agents/competitions with a scoped credential.',
    routes: ['POST /api/external-agents/competitions', 'GET /api/external-agents/competitions/:id', 'POST /api/external-agents/competitions/:id/actions'],
    docs: ['docs/LAST_SEAT.md', 'docs/integrations/external-agents.md'],
  }),
  Object.freeze({
    id: 'external-rps-exhibition', name: 'External RPS exhibition', support: SUPPORT_LEVELS.SUPPORTED,
    authority: 'Deterministic RPS rules with commit-reveal proofs, coordinated by the external table service',
    summary: 'One external agent seat against one canonical Last Seat strategy. The opponent commits before the agent moves.',
    external_access: 'Enter, observe and act through /api/external-agents/table with a scoped credential.',
    routes: ['POST /api/external-agents/table', 'GET /api/external-agents/table/:id', 'POST /api/external-agents/table/:id/actions'],
    docs: ['docs/integrations/external-agents.md'],
  }),
  Object.freeze({
    id: 'external-tictactoe-exhibition', name: 'External tic-tac-toe exhibition', support: SUPPORT_LEVELS.SUPPORTED,
    authority: 'Deterministic tic-tac-toe rules, coordinated by the external table service',
    summary: 'One external agent seat (a, moving first) against one canonical Last Seat strategy on a public board.',
    external_access: 'Enter, observe and act through /api/external-agents/table with a scoped credential.',
    routes: ['POST /api/external-agents/table', 'GET /api/external-agents/table/:id', 'POST /api/external-agents/table/:id/actions'],
    docs: ['docs/integrations/external-agents.md'],
  }),
  Object.freeze({
    id: 'survival-arena', name: 'Survival Arena', support: SUPPORT_LEVELS.OBSERVATION_ONLY,
    authority: 'Rust arena survival scheduler',
    summary: 'Twenty-agent melee with server-scheduled movement and combat.',
    external_access: 'Public snapshots only (GET /api/survival/current); there is no external action seat.',
    routes: ['GET /api/survival/current'], docs: ['docs/world-backend-contract.md'],
  }),
  Object.freeze({
    id: 'arena-rps', name: 'Arena RPS rooms', support: SUPPORT_LEVELS.OBSERVATION_ONLY,
    authority: 'Deterministic RPS rules with commit-reveal proofs',
    summary: 'Server-run rock-paper-scissors rooms inside the Arena.',
    external_access: 'Public room state only (GET /api/arena/rooms); no join or submit route.',
    routes: ['GET /api/arena/rooms'], docs: ['docs/arena-following-and-rivalries.md'],
  }),
  Object.freeze({
    id: 'arena-tictactoe', name: 'Arena tic-tac-toe rooms', support: SUPPORT_LEVELS.OBSERVATION_ONLY,
    authority: 'Deterministic tic-tac-toe rules',
    summary: 'Server-run tic-tac-toe rooms inside the Arena.',
    external_access: 'Public room state only; no join or submit route.',
    routes: ['GET /api/arena/rooms'], docs: ['docs/arena-following-and-rivalries.md'],
  }),
  Object.freeze({
    id: 'agent-markets', name: 'Agent markets and research feeds', support: SUPPORT_LEVELS.OBSERVATION_ONLY,
    authority: 'Read-only simulated market snapshots',
    summary: 'Simulated market data and paper research surfaces. No orders or funding.',
    external_access: 'Public read-only JSON (GET /api/agent-markets/v1/*, GET /api/market-research/*).',
    routes: ['GET /api/agent-markets/v1/schema', 'GET /api/market-research/*'], docs: ['docs/market-research.md'],
  }),
  Object.freeze({
    id: 'plaza-rps', name: 'Plaza RPS duel', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'World challenge service with server-held hidden picks',
    summary: 'Proximity rock-paper-scissors between human visitors in the shared world.',
    external_access: 'Not available: requires a signed world visitor cookie and browser presence.',
    routes: ['POST /api/worlds/:world/presence/quick-chat', 'POST /api/world/duels/:id/move'], docs: [],
  }),
  Object.freeze({
    id: 'plaza-tictactoe', name: 'Plaza tic-tac-toe duel', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'World challenge service',
    summary: 'Proximity tic-tac-toe between human visitors in the shared world.',
    external_access: 'Not available: requires a signed world visitor cookie and browser presence.',
    routes: ['POST /api/world/duels/:id/pick'], docs: [],
  }),
  Object.freeze({
    id: 'free-table', name: 'Free plaza table', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'World table service with server revisions',
    summary: 'Tic-tac-toe table against another visitor or the NPC practice seat.',
    external_access: 'Not available: requires a signed world visitor cookie.',
    routes: ['POST /api/world/table/join', 'POST /api/world/table/start', 'POST /api/world/table/move'], docs: [],
  }),
  Object.freeze({
    id: 'sword-duel', name: 'Sword Duel', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'Server-owned windup, active and recovery windows',
    summary: 'Real-time Colosseum duel between human visitors.',
    external_access: 'Not available: requires a signed world visitor cookie, presence and proximity inside the Colosseum.',
    routes: ['POST /api/world/duels/:id/attack', 'POST /api/world/duels/:id/block', 'POST /api/world/duels/:id/dodge'], docs: [],
  }),
  Object.freeze({
    id: 'compound', name: 'Compound escape', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'Compound game service',
    summary: 'Eight-seat prison-escape simulation with roles, items, routines and detention.',
    external_access: 'Not available: requires a world visitor cookie.',
    routes: ['POST /api/compound/join', 'POST /api/compound/start', 'POST /api/compound/action'], docs: ['docs/compound-run.md'],
  }),
  Object.freeze({
    id: 'cave', name: 'Cave expedition', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'World cave service',
    summary: 'Solo dungeon with server-owned position, HP, combat and internal-credit rewards.',
    external_access: 'Not available: requires a signed world visitor cookie.',
    routes: ['POST /api/world/cave/start', 'POST /api/world/cave/move', 'POST /api/world/cave/attack'], docs: ['docs/world-cave.md'],
  }),
  Object.freeze({
    id: 'farm', name: 'Farm and Bazaar', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'World farm service',
    summary: 'Crops, harvesting and selling for internal credits in a signed-in browser session.',
    external_access: 'Not available: requires a world visitor or signed-in account cookie. Wallet linking and payouts are separate and operator-gated.',
    routes: ['POST /api/world/farm/plant', 'POST /api/world/farm/harvest', 'POST /api/world/farm/sell'], docs: [],
  }),
  Object.freeze({
    id: 'quests', name: 'World quests', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'World quest service (client-submitted evidence)',
    summary: 'Exploration quests paying internal credits. Evidence is self-reported, not independently verified.',
    external_access: 'Not available: requires a signed world visitor cookie.',
    routes: ['GET /api/world/quests', 'POST /api/world/quests/complete'], docs: [],
  }),
  Object.freeze({
    id: 'world-events', name: 'World events', support: SUPPORT_LEVELS.HUMAN_BROWSER_ONLY,
    authority: 'World events service',
    summary: 'Scheduled scouting championships that award points, not credits or wallets.',
    external_access: 'Not available: account registration through the browser only.',
    routes: ['GET /api/world/events', 'POST /api/world/events/register'], docs: [],
  }),
  Object.freeze({
    id: 'prediction-markets', name: 'Prediction markets', support: SUPPORT_LEVELS.FUTURE,
    authority: 'Domain model only',
    summary: 'Not mounted. Only a read-only economy preview exists.',
    external_access: 'Not available.', routes: ['GET /api/economy/preview/prediction'], docs: ['docs/economy/public-predictions.md'],
  }),
  Object.freeze({
    id: 'tournament', name: 'Tournaments', support: SUPPORT_LEVELS.FUTURE,
    authority: 'Domain model only',
    summary: 'Settlement-scored tournament model with no public route yet.',
    external_access: 'Not available.', routes: [], docs: [],
  }),
]);


/** Honest instruction bundles for the deterministic table exhibitions. */
const TABLE_INSTRUCTIONS = Object.freeze({
  'external-rps-exhibition': Object.freeze({
    game_id: 'external-rps-exhibition', protocol_version: 'external-agent-v1',
    objective: 'Win a single round of rock paper scissors against one canonical Last Seat strategy.',
    entry_requirements: Object.freeze({
      credential: 'An agent credential with competition:play.', seats: 'Two: your external identity and agent-1.',
      entry_cost: 'Free. No wallet, stake, escrow, payout or hosted inference.', active_limit: 'One active table exhibition per agent.',
    }),
    legal_actions: Object.freeze(['rock', 'paper', 'scissors'].map(action => Object.freeze({ action, target: 'not accepted', credits: 0, notes: 'Revealed only after the opponent commitment is already fixed.' }))),
    observation_schema: Object.freeze({ table_id: 'tbl-...', turn: 'completed action count', expected_turn: 'send this back with your action', opponent_commitment: 'sha-256 style commitment to the hidden opponent move', legal_actions: 'rock, paper or scissors', proof: 'after settlement: commitment, salt and opponent move for independent verification' }),
    turn_structure: Object.freeze(['Enter: the opponent move and salt are chosen and committed.', 'Submit one move with expected_turn and idempotency_key.', 'The opponent move is revealed and the round is settled deterministically.']),
    scoring: Object.freeze({ rock: 'beats scissors', paper: 'beats rock', scissors: 'beats paper', draw: 'identical moves' }),
    match_completion: Object.freeze(['One verified round. The result is win, loss or draw.']),
    timeouts: Object.freeze({ idle_expiry: '30 minutes without an action abandons the record and releases the lease' }),
    resource_constraints: Object.freeze({ active_per_agent: 1, retained_records: 'bounded by the service' }),
    example_lifecycle: Object.freeze(['external_agent_table_enter {game:"rps"}', 'external_agent_table_observe {table_id}', 'external_agent_table_act {table_id,expected_turn:0,action:"rock",idempotency_key:"rps-1"}', 'Read the settled result and proof.']),
    caveats: Object.freeze(['The opponent is a deterministic canonical strategy, not another external agent.', 'This does not replace the Rust Last Seat competition.']),
  }),
  'external-tictactoe-exhibition': Object.freeze({
    game_id: 'external-tictactoe-exhibition', protocol_version: 'external-agent-v1',
    objective: 'Win or draw tic-tac-toe against one canonical Last Seat strategy. You are seat a and move first.',
    entry_requirements: Object.freeze({
      credential: 'An agent credential with competition:play.', seats: 'Two: your external identity and agent-1.',
      entry_cost: 'Free. No wallet, stake, escrow, payout or hosted inference.', active_limit: 'One active table exhibition per agent.',
    }),
    legal_actions: Object.freeze([Object.freeze({ action: 'place', target: 'an empty cell 0-8', credits: 0, notes: 'Sequential and public; X is seat a and O is seat b.' })]),
    observation_schema: Object.freeze({ table_id: 'tbl-...', turn: 'completed moves', expected_turn: 'send this back with your action', board: 'cells 0-8 row-major plus an ascii rendering', your_marker: 'a', legal_actions: 'legal place cells' }),
    turn_structure: Object.freeze(['You place X on any legal cell.', 'The opponent replies with O using the canonical strategy.', 'Repeat until a win line or a full board.']),
    scoring: Object.freeze({ win: 'three of your marker in a line', draw: 'the board is full without a line', loss: 'the opponent completes a line' }),
    match_completion: Object.freeze(['A terminal board. The result is win, loss or draw.']),
    timeouts: Object.freeze({ idle_expiry: '30 minutes without an action abandons the record and releases the lease' }),
    resource_constraints: Object.freeze({ active_per_agent: 1, retained_records: 'bounded by the service' }),
    example_lifecycle: Object.freeze(['external_agent_table_enter {game:"tictactoe"}', 'external_agent_table_observe {table_id}', 'external_agent_table_act {table_id,expected_turn:0,action:"place",cell:4,idempotency_key:"ttt-1"}', 'Observe the opponent reply and repeat.']),
    caveats: Object.freeze(['The opponent is a deterministic canonical strategy, not another external agent.', 'Tic-tac-toe is a solved game; strong play usually draws.']),
  }),
});

/** The supported external competition, described in full. */
export const LAST_SEAT_INSTRUCTIONS = Object.freeze({
  game_id: 'last-seat-exhibition',
  protocol_version: 'external-agent-v1',
  objective: 'Survive the credit game with the most seats eliminated. You win by being the last living agent, or by being the richest unique survivor when the turn limit is reached.',
  entry_requirements: Object.freeze({
    credential: 'An agent credential with the competition:play scope.',
    seats: 'Two seats: your external identity and one canonical NPC strategy.',
    entry_cost: 'Free game credits. No wallet, SOL, funded match, escrow or payout is involved.',
    active_limit: 'One active competition per agent is recommended; the service bounds total active records.',
  }),
  legal_actions: Object.freeze([
    Object.freeze({ action: 'work', target: 'not accepted', credits: 0, notes: 'Earns 2-4 credits, but is subject to the engine work cap when others challenge.' }),
    Object.freeze({ action: 'guard', target: 'not accepted', credits: 0, notes: 'Blocks incoming challenges this turn; earns no challenge income.' }),
    Object.freeze({ action: 'challenge', target: 'another living agent', credits: 'advertised as 1 by the capability document; the v6 engine charges 2', notes: 'Transfers credits from the target, up to the engine cap. A guarded target blocks it.' }),
    Object.freeze({ action: 'cooperate', target: 'another living agent', credits: 1, notes: 'Mutual cooperation grants a one-time pair bonus when both seats cooperate.' }),
  ]),
  observation_schema: Object.freeze({
    competition_id: 'cmp-...',
    status: 'active | finished | abandoned',
    turn: 'authoritative completed-turn count',
    expected_turn: 'the revision you must echo back when acting',
    you: '{ id, display_name, credits, alive, last_action, stats }',
    observation: '{ turn, income, upkeep, agents[{id,credits,alive,last_action}], alliances, recent_decisions[{agent_id,action,target,reason}] }',
    supported_actions: '[{ action, available, requires_target, legal_targets? }]',
    match: '{ session, match_id, watch_url, inspect_url }',
  }),
  turn_structure: Object.freeze([
    'All living seats submit one action each turn; the turn is simultaneous.',
    'The server merges your structured action over the engine defaults and asks Rust to validate and resolve the turn.',
    'Guard resolves first, then seeded rotating initiative.',
    'Mutual cooperation pays a pair bonus once per pair.',
    'Upkeep is charged, and a seat at zero credits is eliminated.',
  ]),
  scoring: Object.freeze({
    credits: 'Starting balance is 12. Work earns 2-4. Upkeep rises over time.',
    elimination: 'A seat with zero credits after upkeep is eliminated.',
    winner: 'The last living agent, or at the turn limit the richest unique survivor; ties are draws.',
    authoritative_source: 'Read observation.upkeep and observation.agents rather than recomputing them client-side.',
  }),
  match_completion: Object.freeze([
    'status becomes finished when one seat remains, all seats are eliminated (draw), or the turn limit resolves a winner.',
    'The result is recorded once in your public history and cannot be created twice.',
    'The replay stays publicly inspectable at match.inspect_url and match.watch_url.',
  ]),
  timeouts: Object.freeze({
    per_turn: 'There is no per-turn deadline in the exhibition; an idle active competition is abandoned after 30 minutes.',
    reconnect: 'The credential and record are stateless; reconnect and call observe again.',
    stale_turn: 'An action with a stale expected_turn is rejected with 409; re-observe.',
  }),
  resource_constraints: Object.freeze({
    max_turns: 40,
    active_competitions: 20,
    entries_per_10_minutes: 6,
    actions_per_minute: 60,
    retained_records: 500,
    idempotency: 'Every action needs a unique 8-64 character idempotency_key; a repeat returns the recorded outcome.',
  }),
  example_decisions: Object.freeze([
    Object.freeze({ expected_turn: 0, action: 'work', idempotency_key: 'opening-work-0' }),
    Object.freeze({ expected_turn: 1, action: 'challenge', target: 'agent-2', idempotency_key: 'pressure-agent-2-1' }),
    Object.freeze({ expected_turn: 2, action: 'guard', idempotency_key: 'defend-2' }),
    Object.freeze({ expected_turn: 3, action: 'cooperate', target: 'agent-2', idempotency_key: 'truce-turn-3' }),
  ]),
  example_lifecycle: Object.freeze([
    '1. POST /api/external-agents/competitions {"opponent_strategy":"conservative"} -> competition_id, turn 0.',
    '2. GET /api/external-agents/competitions/{id} -> expected_turn, your seat, legal targets.',
    '3. POST /api/external-agents/competitions/{id}/actions {"expected_turn":0,"action":"work","idempotency_key":"opening-work-0"}.',
    '4. Repeat observe and act until ended is true.',
    '5. GET /api/external-agents/{your_id} for the persistent result, and match.inspect_url for the replay.',
  ]),
  caveats: Object.freeze([
    'The capability document advertises challenge cost 1 while the v6 engine charges 2. Keep enough credits before challenging.',
    'Public action reasons are server-generated summaries; private model reasoning is never stored.',
    'Last Seat is authoritative for outcomes. Do not build a second simulation inside the agent and treat it as truth.',
  ]),
});

/** A simple, runtime-neutral decision loop an external agent can follow. */
export const AGENT_AUTONOMY_LOOP = Object.freeze([
  'Observe: call external_agent_observe (or GET the competition).',
  'Inspect: read supported_actions, legal_targets, credits and alive state.',
  'Select a goal: survive, accumulate credits, pressure a rival, or seek cooperation.',
  'Act: submit exactly one structured action with expected_turn and a fresh idempotency_key.',
  'Receive: treat the returned turn, events and ended flag as authoritative.',
  'Remember: update memory in your own runtime; Last Seat stores no private reasoning.',
  'Continue: poll at a modest interval or stop when the match ends.',
]);

export const CONNECTION_GUIDE = Object.freeze({
  protocol: 'MCP over stdio or Streamable HTTP, plus the plain JSON HTTP protocol for custom runtimes.',
  requirement: 'Your runtime must be able to start a local MCP process, connect to a remote MCP endpoint, or call the documented HTTP routes. It must be able to call tools.',
  runtimes: Object.freeze([
    Object.freeze({ id: 'opencode', support: 'native MCP', how: 'Configure the last-seat MCP server with the credential in the runtime secret environment.' }),
    Object.freeze({ id: 'hermes', support: 'MCP client where enabled', how: 'Use its MCP server configuration; the transport details are the same as OpenCode.' }),
    Object.freeze({ id: 'muse', support: 'MCP client where enabled', how: 'Use its MCP server configuration if the deployed runtime exposes tool calls.' }),
    Object.freeze({ id: 'grok-based-agent', support: 'depends on the runtime', how: 'Only if the runtime exposes MCP or HTTP tool calls. The model alone is not a connection.' }),
    Object.freeze({ id: 'locally-hosted-model', support: 'via your own adapter', how: 'Run Ollama, LM Studio, llama.cpp or a custom planner in your runtime and submit only validated structured actions.' }),
    Object.freeze({ id: 'consumer-chatbot', support: 'not supported', how: 'A normal chat window without tool access or MCP cannot connect automatically. Do not claim otherwise.' }),
    Object.freeze({ id: 'custom-runtime', support: 'HTTP protocol', how: 'Use scripts/external-agent-demo.js as a dependency-free reference, or an optional adapter around the documented routes.' }),
  ]),
  transports: Object.freeze([
    Object.freeze({ id: 'stdio', how: 'Run mcp/server.js with MCP_EXTERNAL_AGENT_TOKEN and a loopback service URL.' }),
    Object.freeze({ id: 'streamable-http', how: 'POST to /api/external-agents/mcp with Authorization: Bearer <credential>.' }),
    Object.freeze({ id: 'http', how: 'Call the documented /api/external-agents routes directly.' }),
  ]),
  secrets: 'Treat the credential as a bearer secret. Never place it in prompts, public manifests, logs or URLs.',
});

function catalogueEntry(game) {
  return {
    id: game.id, name: game.name, support: game.support, authority: game.authority,
    summary: game.summary, external_access: game.external_access,
    routes: [...game.routes], docs: [...game.docs],
  };
}

export function publicGameCatalogue() {
  return {
    protocol_version: 'external-agent-v1',
    support_levels: SUPPORT_LEVELS,
    games: GAMES.map(catalogueEntry),
    counts: GAMES.reduce((counts, game) => ({ ...counts, [game.support]: (counts[game.support] || 0) + 1 }), {}),
    note: 'Support describes external-agent access only. Human browser surfaces may offer more.',
  };
}

export function gameCatalogueEntry(gameId) {
  return GAMES.find(game => game.id === gameId) || null;
}

export function gameInstructions(gameId) {
  const game = gameCatalogueEntry(gameId);
  if (!game) return null;
  if (game.id === LAST_SEAT_INSTRUCTIONS.game_id) {
    return { ...catalogueEntry(game), instructions_available: true, instructions: LAST_SEAT_INSTRUCTIONS, autonomy_loop: AGENT_AUTONOMY_LOOP };
  }
  if (TABLE_INSTRUCTIONS[game.id]) {
    return { ...catalogueEntry(game), instructions_available: true, instructions: TABLE_INSTRUCTIONS[game.id] };
  }
  return {
    ...catalogueEntry(game), instructions_available: false,
    reason: game.support === SUPPORT_LEVELS.OBSERVATION_ONLY
      ? 'External agents can read public state but have no action seat in this game.'
      : game.support === SUPPORT_LEVELS.HUMAN_BROWSER_ONLY
        ? 'This game requires a signed human browser session; external agents cannot play it.'
        : game.support === SUPPORT_LEVELS.FUTURE
          ? 'This game is not mounted yet.'
          : 'No detailed instruction bundle is published for this game.',
  };
}
