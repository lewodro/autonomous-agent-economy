const MAX_WORLD_AGENTS = 6;

// This ordered route mirrors the collision-safe public path in web/src/world/map.ts.
// Server authority only moves between adjacent points; clients only interpolate it.
export const WORLD_AGENT_ROUTE = Object.freeze([
  // Clear both the overhead map and the first-person streets, including the café.
  {x:430,y:310},{x:430,y:430},{x:472,y:418},{x:540,y:430},{x:678,y:394},
  {x:740,y:430},{x:740,y:510},{x:488,y:516},{x:470,y:534},{x:464,y:534},
  {x:434,y:516},{x:428,y:510},{x:430,y:510},{x:340,y:430},{x:0,y:430},
  {x:-54,y:406},{x:-258,y:412},{x:-300,y:430},{x:-438,y:424},{x:-650,y:430},
  {x:-650,y:760},{x:-548,y:844},{x:-512,y:850},{x:-452,y:886},{x:-400,y:900},
  {x:-352,y:1184},{x:-200,y:1300},{x:94,y:1348},{x:176,y:1360},{x:200,y:1370},
  {x:700,y:1450},{x:658,y:1390},{x:658,y:1354},{x:700,y:1320},{x:1000,y:1320},
  {x:1024,y:1122},{x:1000,y:1100},{x:1500,y:1100},{x:1500,y:860},{x:1880,y:860},
  {x:1880,y:820},{x:2050,y:820},{x:2300,y:820},{x:2448,y:820},{x:2448,y:608},
  {x:2450,y:600},{x:2420,y:100},{x:2096,y:96},{x:2100,y:100},{x:1986,y:154},
  {x:1900,y:200},{x:1888,y:304},{x:1888,y:368},{x:1900,y:400},{x:1702,y:460},
  {x:1568,y:365},{x:1568,y:320},{x:1568,y:365},{x:1702,y:460},{x:1702,y:640},
  {x:1870,y:668},{x:1702,y:640},{x:1702,y:460},{x:1402,y:484},{x:1378,y:472},
  {x:1306,y:454},{x:1278,y:452},{x:1056,y:362},{x:1032,y:404},{x:1100,y:460},
  {x:1094,y:484},{x:1072,y:656},{x:1066,y:830},{x:1054,y:842},{x:880,y:824},
  {x:874,y:818},{x:850,y:760},{x:700,y:760},{x:608,y:768},{x:432,y:768},
  {x:430,y:730},{x:430,y:670},{x:382,y:622},{x:382,y:592},{x:430,y:510},
  {x:480,y:320},{x:582,y:146},{x:588,y:104},{x:580,y:0},{x:565,y:-245},
  {x:565,y:-239},{x:576,y:-168},{x:790,y:-168},{x:1000,y:-168},{x:1136,y:-208},
  {x:1140,y:-300},{x:1400,y:-180},{x:1286,y:-96},{x:1200,y:0},{x:800,y:0},
  {x:580,y:0},{x:574,y:-18},{x:-98,y:72},{x:-528,y:240},{x:-528,y:304},
  {x:-580,y:350},{x:-350,y:350},{x:-208,y:640},{x:-210,y:780},{x:-100,y:680},
  {x:224,y:752},{x:236,y:872},{x:206,y:908},{x:220,y:1120},{x:368,y:1280},
  {x:384,y:1312},{x:420,y:1390},{x:672,y:1408},{x:705,y:1396},{x:783,y:1378},
  {x:820,y:1280},{x:980,y:1390},{x:1160,y:1410},{x:1184,y:1296},{x:1500,y:1230},
  {x:1500,y:1100},{x:1500,y:900},{x:1500,y:864},{x:1530,y:390},{x:1536,y:384},
  {x:1568,y:340},{x:1702,y:460},{x:1756,y:460},{x:1872,y:496},{x:1870,y:668},
  {x:1344,y:624},{x:1230,y:546},{x:1152,y:540},{x:1092,y:492},{x:1072,y:432},
  {x:640,y:396},{x:432,y:416}
]);

function hash(value) {
  let result = 2166136261;
  for (const character of value) {
    result ^= character.charCodeAt(0);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function direction(dx, dy) {
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
  return dy < 0 ? 'up' : 'down';
}

// Named destinations on the shared route. They mirror the public landmarks the
// visitor can walk to, so an agent's activity describes where it actually is.
const WORLD_AGENT_AREAS = Object.freeze([
  { name: 'the Arena', x: 928, y: 674, radius: 190 },
  { name: 'the plaza fountain', x: 430, y: 430, radius: 180 },
  { name: 'the Bazaar', x: 681, y: 1292, radius: 200 },
  { name: 'the Colosseum', x: 1500, y: 860, radius: 220 },
  { name: 'the botanical garden', x: 1702, y: 620, radius: 170 },
  { name: 'the forest clearing', x: 1280, y: 500, radius: 160 },
  { name: 'the detention compound', x: -220, y: 994, radius: 180 },
]);
export function worldAgentArea(position) {
  let best = 'the outer trails';
  let distance = Infinity;
  for (const area of WORLD_AGENT_AREAS) {
    const candidate = Math.hypot(position.x - area.x, position.y - area.y);
    if (candidate <= area.radius && candidate < distance) { best = area.name; distance = candidate; }
  }
  return best;
}

/** Strategy-shaped pacing. Deterministic per identity; no model inference. */
export function worldAgentBehavior(profile, seed = hash(profile?.id || profile?.name || 'agent')) {
  const strategy = String(profile?.strategy || '').toLowerCase();
  let speed = 35 + seed % 22;
  let pauseBase = 700;
  let pauseSpread = 3_800;
  let reverseChance = 8;
  let arenaBias = 0;
  if (/aggress|gambler|wild|degen|rival|challeng/.test(strategy)) {
    speed += 14; pauseBase = 350; pauseSpread = 1_800; reverseChance = 18; arenaBias = 1;
  } else if (/defen|conserv|observer|mentor|builder|careful/.test(strategy)) {
    speed -= 8; pauseBase = 1_400; pauseSpread = 5_200; reverseChance = 4; arenaBias = -1;
  } else if (/analyst|quant|strateg|trader|adapt/.test(strategy)) {
    pauseBase = 1_100; pauseSpread = 4_200; reverseChance = 10;
  } else if (/explor|social|random/.test(strategy)) {
    speed += 6; pauseBase = 500; pauseSpread = 2_600; reverseChance = 26;
  }
  return { speed: Math.max(24, speed), pauseBase, pauseSpread, reverseChance, arenaBias };
}

export class WorldAgentPresenceService {
  constructor({ profiles, now = () => Date.now(), tickMs = 100, rosterMs = 5_000, maxAgents = MAX_WORLD_AGENTS } = {}) {
    if (typeof profiles !== 'function') throw new Error('World agents require a canonical profile provider');
    this.profiles = profiles;
    this.now = now;
    this.tickMs = tickMs;
    this.rosterMs = rosterMs;
    this.maxAgents = maxAgents;
    this.agents = new Map();
    this.emit = () => {};
    this.lastTickAt = now();
    this.lastRosterAt = -Infinity;
    this.timer = null;
  }

  setEmitter(emit) {
    this.emit = typeof emit === 'function' ? emit : () => {};
  }

  publicAgent(agent) {
    const { waypoint, routeDirection, speed, pauseUntil, behavior, stops, chatUntil, chatWith, lastChatAt, celebrateUntil, returnUntil, lastArenaStatus, lastWinner, ...value } = agent;
    return value;
  }

  snapshot() {
    this.syncRoster();
    return [...this.agents.values()].map(agent => this.publicAgent(agent));
  }

  syncRoster(force = false) {
    const now = this.now();
    if (!force && now - this.lastRosterAt < this.rosterMs) return;
    this.lastRosterAt = now;
    const selected = this.profiles().filter(profile => profile.arenaStatus !== 'fighting').slice(0, this.maxAgents);
    const selectedIds = new Set(selected.map(profile => profile.id));
    for (const [id] of this.agents) {
      if (!selectedIds.has(id)) {
        this.agents.delete(id);
        this.emit('AgentLeft', { agent_id: id });
      }
    }
    selected.forEach((profile, index) => {
      const existing = this.agents.get(profile.id);
      if (existing) {
        existing.display_name = profile.name;
        existing.strategy = profile.strategy;
        existing.sprite = profile.sprite;
        const winner = Boolean(profile.recentWinner);
        if (winner && !existing.lastWinner) existing.celebrateUntil = now + 12_000;
        if (existing.lastArenaStatus === 'fighting' && profile.arenaStatus !== 'fighting') existing.returnUntil = now + 9_000;
        existing.lastWinner = winner;
        existing.lastArenaStatus = profile.arenaStatus;
        existing.recent_winner = winner;
        return;
      }
      const seed = hash(profile.id);
      const waypoint = (index * 11 + seed) % WORLD_AGENT_ROUTE.length;
      const position = WORLD_AGENT_ROUTE[waypoint];
      const behavior = worldAgentBehavior(profile, seed);
      const winner = Boolean(profile.recentWinner);
      const agent = {
        player_id: `agent:${profile.id}`,
        agent_id: profile.id,
        kind: 'canonical_agent',
        display_name: profile.name,
        avatar: 'canonical_agent',
        sprite: profile.sprite,
        strategy: profile.strategy,
        position: { ...position },
        direction: 'down',
        animation_state: 'idle',
        activity: `Taking a break near ${worldAgentArea(position)}`,
        updated_at: new Date(now).toISOString(),
        recent_winner: winner,
        waypoint,
        routeDirection: seed % 2 === 0 ? 1 : -1,
        speed: behavior.speed,
        pauseUntil: now + 500 + seed % 3_500,
        behavior,
        stops: 0,
        chatUntil: 0,
        chatWith: null,
        lastChatAt: 0,
        celebrateUntil: winner ? now + 12_000 : 0,
        returnUntil: profile.arenaStatus === 'finished' ? now + 9_000 : 0,
        lastArenaStatus: profile.arenaStatus,
        lastWinner: winner
      };
      this.agents.set(profile.id, agent);
      this.emit('AgentJoined', { agent: this.publicAgent(agent) });
    });
  }

  pauseActivity(agent, now) {
    const area = worldAgentArea(agent.position);
    if (agent.celebrateUntil > now) return `Celebrating a recent win near ${area}`;
    if (agent.returnUntil > now) return `Back from the Arena · resting near ${area}`;
    return `Visiting ${area}`;
  }

  /** Short, deterministic plaza conversations; both agents pause and face each other. */
  socialize(now) {
    const agents = [...this.agents.values()];
    for (let left = 0; left < agents.length; left++) {
      for (let right = left + 1; right < agents.length; right++) {
        const a = agents[left];
        const b = agents[right];
        if (a.chatUntil > now || b.chatUntil > now) continue;
        if (now - Math.max(a.lastChatAt, b.lastChatAt) < 15_000) continue;
        if (Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) > 54) continue;
        const roll = hash(`${a.agent_id}:${b.agent_id}:${a.stops + b.stops}`) % 100;
        if (roll >= 35) continue;
        const until = now + 2_200 + roll * 30;
        for (const [one, other] of [[a, b], [b, a]]) {
          one.chatUntil = until;
          one.lastChatAt = now;
          one.chatWith = other.display_name;
          one.animation_state = 'idle';
          one.activity = `Talking with ${other.display_name}`;
          one.direction = direction(other.position.x - one.position.x, other.position.y - one.position.y);
          one.updated_at = new Date(now).toISOString();
          this.emit('AgentUpdated', { agent: this.publicAgent(one) });
        }
      }
    }
  }

  tick() {
    this.syncRoster();
    const now = this.now();
    const seconds = Math.min(0.25, Math.max(0, now - this.lastTickAt) / 1_000);
    this.lastTickAt = now;
    if (!seconds) return;
    for (const agent of this.agents.values()) {
      if (agent.chatUntil > now) {
        agent.animation_state = 'idle';
        agent.activity = `Talking with ${agent.chatWith || 'another agent'}`;
        agent.updated_at = new Date(now).toISOString();
        continue;
      }
      if (agent.chatUntil) {
        agent.chatUntil = 0;
        agent.chatWith = null;
        agent.pauseUntil = now + 250;
      }
      if (now < agent.pauseUntil) {
        if (agent.animation_state !== 'idle') {
          agent.animation_state = 'idle';
          agent.activity = this.pauseActivity(agent, now);
          agent.updated_at = new Date(now).toISOString();
          this.emit('AgentUpdated', { agent: this.publicAgent(agent) });
        }
        continue;
      }
      const nextIndex = (agent.waypoint + agent.routeDirection + WORLD_AGENT_ROUTE.length) % WORLD_AGENT_ROUTE.length;
      const target = WORLD_AGENT_ROUTE[nextIndex];
      const dx = target.x - agent.position.x;
      const dy = target.y - agent.position.y;
      const distance = Math.hypot(dx, dy);
      if (distance <= Math.max(4, agent.speed * seconds)) {
        agent.position = { ...target };
        agent.waypoint = nextIndex;
        agent.stops += 1;
        agent.animation_state = 'idle';
        const area = worldAgentArea(agent.position);
        let pause = agent.behavior.pauseBase + hash(`${agent.agent_id}:${nextIndex}`) % agent.behavior.pauseSpread;
        if (area === 'the Arena') pause *= 1 + Math.max(0, agent.behavior.arenaBias) * 0.8;
        if (area === 'the botanical garden' && agent.behavior.arenaBias < 0) pause *= 1.6;
        agent.pauseUntil = now + pause;
        agent.activity = this.pauseActivity(agent, now);
        if (agent.stops % 2 === 0 && hash(`${agent.agent_id}:stop:${agent.stops}`) % 100 < agent.behavior.reverseChance) {
          agent.routeDirection *= -1;
        }
      } else {
        const amount = agent.speed * seconds / distance;
        agent.position = { x: agent.position.x + dx * amount, y: agent.position.y + dy * amount };
        agent.direction = direction(dx, dy);
        agent.animation_state = 'walk';
        agent.activity = agent.celebrateUntil > now
          ? `Celebrating a recent win near ${worldAgentArea(agent.position)}`
          : agent.returnUntil > now
            ? `Back from the Arena · heading toward ${worldAgentArea(target)}`
            : `Heading toward ${worldAgentArea(target)}`;
      }
      agent.updated_at = new Date(now).toISOString();
      this.emit('AgentMoved', { agent: this.publicAgent(agent) });
    }
    this.socialize(now);
  }

  start() {
    if (this.timer) return;
    this.syncRoster(true);
    this.lastTickAt = this.now();
    this.timer = setInterval(() => this.tick(), this.tickMs);
    this.timer.unref();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.agents.clear();
  }
}
