//! Bounded perception, utility policy and steering for authoritative Survival agents.
use super::*;

const SIGHT: u32 = 210;
const MEMORY_LIMIT: usize = 6;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Behavior {
    #[default]
    Observing,
    Exploring,
    Pursuing,
    Attacking,
    Retreating,
    Repositioning,
    Eliminated,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Mind {
    pub state: Behavior,
    pub objective: String,
    pub reason: String,
    pub decision: String,
    pub threat: String,
    pub next_decision_round: u32,
    pub destination: Option<(u16, u16)>,
    pub waypoint: Option<(u16, u16)>,
    pub velocity: (i16, i16), // tenths of a map unit per tick
    pub last_attacker: Option<String>,
    pub recent_events: Vec<String>,
    pub visits: Vec<(u16, u16)>,
    pub last_target_seen: u32,
    pub last_hit_round: u32,
    #[serde(default)]
    pub last_visible_count: u8,
    #[serde(default)]
    pub last_danger: Option<(u16, u16, u32)>,
}
impl Default for Mind {
    fn default() -> Self {
        Self::new(1, 0)
    }
}
impl Mind {
    pub fn new(seed: u32, index: usize) -> Self {
        Self {
            state: Behavior::Observing,
            objective: "Survive the arena".into(),
            reason: "Scanning nearby space".into(),
            decision: "Entered the arena".into(),
            threat: "Unknown".into(),
            next_decision_round: 1 + (seed.wrapping_add(index as u32 * 7) % 5),
            destination: None,
            waypoint: None,
            velocity: (0, 0),
            last_attacker: None,
            recent_events: vec![],
            visits: vec![],
            last_target_seen: 0,
            last_hit_round: 0,
            last_visible_count: 0,
            last_danger: None,
        }
    }
    fn event(&mut self, event: String) {
        if self.recent_events.len() == MEMORY_LIMIT {
            self.recent_events.remove(0);
        }
        self.recent_events.push(event);
    }
}

#[derive(Clone, Copy)]
pub struct Personality {
    pub aggression: f32,
    pub caution: f32,
    pub curiosity: f32,
    pub patience: f32,
    pub pursuit: f32,
    pub preferred_range: u32,
    pub sight: u32,
}
/// Strategy matching is centralized and deterministic; existing profile names remain authoritative.
pub fn personality(config: &AgentConfig) -> Personality {
    let s = config.strategy.to_ascii_lowercase();
    let mut p = Personality {
        aggression: 0.55,
        caution: 0.55,
        curiosity: 0.55,
        patience: 0.55,
        pursuit: 0.55,
        preferred_range: 22,
        sight: SIGHT,
    };
    if ["aggress", "degen", "gambler", "rival", "challeng", "wild"]
        .iter()
        .any(|v| s.contains(v))
    {
        p.aggression = 0.9;
        p.caution = 0.25;
        p.pursuit = 0.85;
        p.preferred_range = 18;
    }
    if [
        "defen", "conserv", "observer", "mentor", "builder", "careful",
    ]
    .iter()
    .any(|v| s.contains(v))
    {
        p.aggression = 0.3;
        p.caution = 0.9;
        p.patience = 0.8;
        p.preferred_range = 26;
    }
    if ["opportun", "analyst", "strateg", "quant", "trader", "adapt"]
        .iter()
        .any(|v| s.contains(v))
    {
        p.aggression = 0.62;
        p.caution = 0.67;
        p.patience = 0.75;
        p.pursuit = 0.68;
        p.preferred_range = 24;
    }
    if ["explor", "social", "random"].iter().any(|v| s.contains(v)) {
        p.curiosity = 0.95;
        p.patience = 0.35;
        p.sight = 240;
    }
    if config
        .research_hint
        .as_ref()
        .is_some_and(|h| h.avoid_surrounded)
    {
        p.caution = (p.caution + 0.2).min(1.0);
    }
    p
}

pub struct Observation {
    pub visible: Vec<usize>,
    pub nearby_cover: Vec<usize>,
    pub nearest: Option<usize>,
    pub threats: usize,
    pub target_visible: bool,
    pub vulnerable: Option<usize>,
}
pub fn observe(sim: &Simulation, i: usize, p: Personality) -> Observation {
    let a = &sim.agents[i];
    let mut visible = Vec::new();
    let mut nearest = None;
    let mut threats = 0;
    let mut vulnerable = None;
    let nearby_cover = sim
        .obstacles
        .iter()
        .enumerate()
        .filter_map(|(k, o)| {
            let cx = o.x + o.width / 2;
            let cy = o.y + o.height / 2;
            ((a.x as i32 - cx as i32).pow(2) + (a.y as i32 - cy as i32).pow(2) < 180 * 180)
                .then_some(k)
        })
        .collect();
    for (j, b) in sim.agents.iter().enumerate() {
        if i == j || b.status != AgentStatus::Alive {
            continue;
        }
        let d = dist(a, b);
        if d > p.sight {
            continue;
        }
        // Cover blocks direct sight; a recently encountered opponent is remembered, not seen.
        if sim
            .obstacles
            .iter()
            .any(|o| segment_hits_rect((a.x, a.y), (b.x, b.y), o, 0))
        {
            continue;
        }
        if d < 100 {
            threats += 1;
        }
        if nearest.is_none_or(|n: usize| d < dist(a, &sim.agents[n])) {
            nearest = Some(j);
        }
        if b.hp + 20 < a.hp && vulnerable.is_none_or(|n: usize| d < dist(a, &sim.agents[n])) {
            vulnerable = Some(j);
        }
        visible.push(j);
    }
    let target_visible = a
        .target_id
        .as_ref()
        .is_some_and(|id| visible.iter().any(|j| sim.agents[*j].id == *id));
    Observation {
        visible,
        nearby_cover,
        nearest,
        threats,
        target_visible,
        vulnerable,
    }
}
fn segment_hits_rect(a: (u16, u16), b: (u16, u16), o: &Obstacle, pad: i32) -> bool {
    let (ax, ay) = (a.0 as f32, a.1 as f32);
    let (bx, by) = (b.0 as f32, b.1 as f32);
    let (minx, maxx, miny, maxy) = (
        (o.x as i32 - pad) as f32,
        (o.x as i32 + o.width as i32 + pad) as f32,
        (o.y as i32 - pad) as f32,
        (o.y as i32 + o.height as i32 + pad) as f32,
    );
    let mut lo = 0.0f32;
    let mut hi = 1.0f32;
    for (start, delta, min, max) in [(ax, bx - ax, minx, maxx), (ay, by - ay, miny, maxy)] {
        if delta.abs() < 0.001 {
            if start < min || start > max {
                return false;
            }
            continue;
        }
        let t1 = (min - start) / delta;
        let t2 = (max - start) / delta;
        lo = lo.max(t1.min(t2));
        hi = hi.min(t1.max(t2));
        if lo > hi {
            return false;
        }
    }
    true
}

pub struct Decision {
    pub state: Behavior,
    pub target: Option<usize>,
    pub destination: Option<(u16, u16)>,
    pub reason: String,
    pub action: String,
}
pub trait SurvivalPolicy {
    fn choose(
        &self,
        sim: &Simulation,
        i: usize,
        perception: &Observation,
        p: Personality,
    ) -> Decision;
}
pub struct UtilityPolicy;
impl SurvivalPolicy for UtilityPolicy {
    fn choose(&self, sim: &Simulation, i: usize, o: &Observation, p: Personality) -> Decision {
        let a = &sim.agents[i];
        let existing = o
            .visible
            .iter()
            .copied()
            .find(|j| a.target_id.as_deref() == Some(sim.agents[*j].id.as_str()));
        let target = o.visible.iter().copied().max_by(|&left, &right| {
            let score = |j: usize| {
                let b = &sim.agents[j];
                let d = dist(a, b) as f32;
                let backup = o
                    .visible
                    .iter()
                    .filter(|&&k| k != j && dist(b, &sim.agents[k]) < 85)
                    .count() as f32;
                300.0 - d * (1.1 - p.aggression * 0.3)
                    + (100 - b.hp) as f32 * (p.aggression * 0.7 + p.patience * 0.3)
                    + if Some(j) == existing {
                        30.0 + p.pursuit * 35.0
                    } else {
                        0.0
                    }
                    + if a.mind.last_attacker.as_deref() == Some(b.id.as_str())
                        && sim.round.saturating_sub(a.mind.last_hit_round) < 20
                    {
                        25.0 * p.aggression
                    } else {
                        0.0
                    }
                    - backup * 40.0 * p.caution
            };
            score(left)
                .total_cmp(&score(right))
                .then_with(|| sim.agents[right].id.cmp(&sim.agents[left].id))
        });
        let outnumbered = o.threats >= 2 && a.hp < 75 && p.caution > 0.45;
        let disadvantaged = o
            .nearest
            .is_some_and(|j| a.hp < 30 && sim.agents[j].hp > a.hp + 20 && p.caution > 0.65);
        if o.nearest.is_some() && (outnumbered || disadvantaged) {
            let j = o.nearest.unwrap();
            let away = escape_point(sim, i, j, o);
            return Decision {
                state: Behavior::Retreating,
                target: Some(j),
                destination: Some(away),
                reason: format!("{} nearby threats; {} HP", o.threats, a.hp),
                action: format!("Withdrew from {}", sim.config.agents[j].name),
            };
        }
        let fight_in_view = sim.engagements.iter().any(|e| {
            e.status == EngagementStatus::Fighting
                && o.visible.iter().any(|&j| {
                    sim.agents[j].id == e.attacker_id
                        && sim.agents[j].hp > 45
                        && dist(a, &sim.agents[j]) > 70
                })
                && o.visible
                    .iter()
                    .any(|&k| sim.agents[k].id == e.target_id && sim.agents[k].hp > 45)
        });
        if p.patience > 0.7 && a.hp > 50 && o.vulnerable.is_none() && fight_in_view {
            return Decision {
                state: Behavior::Observing,
                target: None,
                destination: None,
                reason: "Two healthy opponents are engaged nearby".into(),
                action: "Watched nearby fight for an opening".into(),
            };
        }
        if let Some(j) = target {
            let b = &sim.agents[j];
            let d = dist(a, b);
            if d <= ATTACK_RANGE {
                let reposition =
                    a.cooldown > 0 && ((sim.round + i as u32) % 5 == 0 || o.threats > 1);
                if reposition {
                    return Decision {
                        state: Behavior::Repositioning,
                        target: Some(j),
                        destination: Some(orbit_point(sim, i, j)),
                        reason: format!("Attack cooling down; {} nearby threats", o.threats),
                        action: format!("Circled {}", sim.config.agents[j].name),
                    };
                }
                return Decision {
                    state: Behavior::Attacking,
                    target: Some(j),
                    destination: None,
                    reason: format!(
                        "{} in melee range at {} HP",
                        sim.config.agents[j].name, b.hp
                    ),
                    action: format!("Engaged {}", sim.config.agents[j].name),
                };
            }
            let dest = approach_point(sim, i, j, p.preferred_range);
            return Decision {
                state: Behavior::Pursuing,
                target: Some(j),
                destination: Some(dest),
                reason: format!("Visible opponent at {} units; {} HP", d, b.hp),
                action: format!("Pursued {}", sim.config.agents[j].name),
            };
        }
        let destination = explore_point(sim, i, p.curiosity);
        Decision {
            state: Behavior::Exploring,
            target: None,
            destination: Some(destination),
            reason: "No opponent in sight; checking less visited ground".into(),
            action: "Explored nearby arena".into(),
        }
    }
}
pub fn decide(sim: &mut Simulation, i: usize, o: &Observation, p: Personality) {
    let d = UtilityPolicy.choose(sim, i, o, p);
    let old = sim.agents[i].target_id.clone();
    let old_state = sim.agents[i].mind.state;
    let new = d.target.map(|j| sim.agents[j].id.clone());
    if old != new {
        if old.is_some() {
            sim.agents[i].metrics.target_changes += 1;
        }
        let event = if old.is_some() {
            EventType::TargetChanged
        } else {
            EventType::TargetSelected
        };
        if new.is_some() {
            emit(
                sim,
                event,
                sim.agents[i].id.clone(),
                new.clone(),
                format!("{}: {}", sim.config.agents[i].name, d.action),
            );
        }
    }
    if d.state == Behavior::Retreating && old_state != Behavior::Retreating {
        emit(
            sim,
            EventType::RetreatStarted,
            sim.agents[i].id.clone(),
            new.clone(),
            format!("{}: {}", sim.config.agents[i].name, d.reason),
        );
    } else if d.state == Behavior::Pursuing && old_state != Behavior::Pursuing {
        emit(
            sim,
            EventType::ChaseStarted,
            sim.agents[i].id.clone(),
            new.clone(),
            format!("{}: {}", sim.config.agents[i].name, d.reason),
        );
    }
    let a = &mut sim.agents[i];
    let mind = &mut a.mind;
    let was_retreating = mind.state == Behavior::Retreating;
    if mind.state != d.state || old != new {
        mind.event(d.action.clone());
    }
    mind.state = d.state;
    mind.objective = match d.state {
        Behavior::Retreating => "Survive local threat",
        Behavior::Exploring => "Find a safe opportunity",
        Behavior::Repositioning => "Improve combat position",
        Behavior::Eliminated => "Match complete",
        _ => "Win the encounter",
    }
    .into();
    mind.reason = d.reason;
    mind.decision = d.action.clone();
    mind.threat = format!("{} nearby opponents", o.threats);
    if mind.destination != d.destination {
        mind.waypoint = None;
    }
    mind.destination = d.destination;
    a.target_id = new;
    a.recent_action = d.action;
    a.movement_intent = match d.state {
        Behavior::Retreating => MovementIntent::Retreat,
        Behavior::Pursuing => MovementIntent::Chase,
        Behavior::Exploring | Behavior::Repositioning => MovementIntent::Reposition,
        _ => MovementIntent::Idle,
    };
    if d.state == Behavior::Retreating && !was_retreating {
        a.metrics.retreat_count += 1;
    }
    mind.next_decision_round =
        sim.round + 3 + ((sim.seed ^ ((i as u32 + 1) * 7919) ^ sim.round) % 5);
    if o.target_visible {
        mind.last_target_seen = sim.round;
    }
}

fn clamp_point(x: f32, y: f32) -> (u16, u16) {
    (
        x.clamp(12.0, (MAP_WIDTH - 12) as f32) as u16,
        y.clamp(12.0, (MAP_HEIGHT - 12) as f32) as u16,
    )
}
fn approach_point(sim: &Simulation, i: usize, j: usize, range: u32) -> (u16, u16) {
    let a = &sim.agents[i];
    let b = &sim.agents[j];
    let predicted = clamp_point(
        b.x as f32 + b.mind.velocity.0 as f32 / 10.0 * 2.0,
        b.y as f32 + b.mind.velocity.1 as f32 / 10.0 * 2.0,
    );
    let dx = a.x as f32 - predicted.0 as f32;
    let dy = a.y as f32 - predicted.1 as f32;
    let len = (dx * dx + dy * dy).sqrt().max(1.0);
    let side = if ((sim.seed as usize + i * 13) % 2) == 0 {
        1.0
    } else {
        -1.0
    };
    let lateral = 12.0 * side;
    clamp_point(
        predicted.0 as f32 + dx / len * range.min(26) as f32 - dy / len * lateral,
        predicted.1 as f32 + dy / len * range.min(26) as f32 + dx / len * lateral,
    )
}
fn orbit_point(sim: &Simulation, i: usize, j: usize) -> (u16, u16) {
    let a = &sim.agents[i];
    let b = &sim.agents[j];
    let dx = a.x as f32 - b.x as f32;
    let dy = a.y as f32 - b.y as f32;
    let len = (dx * dx + dy * dy).sqrt().max(1.0);
    let side = if (sim.seed as usize + i) % 2 == 0 {
        1.0
    } else {
        -1.0
    };
    clamp_point(
        b.x as f32 + dx / len * 30.0 - dy / len * 24.0 * side,
        b.y as f32 + dy / len * 30.0 + dx / len * 24.0 * side,
    )
}
fn escape_point(sim: &Simulation, i: usize, j: usize, observed: &Observation) -> (u16, u16) {
    let a = &sim.agents[i];
    let b = &sim.agents[j];
    let dx = a.x as f32 - b.x as f32;
    let dy = a.y as f32 - b.y as f32;
    let len = (dx * dx + dy * dy).sqrt().max(1.0);
    let mut best = (a.x, a.y);
    let mut best_score = f32::MIN;
    for (forward, side) in [(1.0, 0.0), (0.7, 0.7), (0.7, -0.7), (0.0, 1.0), (0.0, -1.0)] {
        let candidate = clamp_point(
            a.x as f32 + (dx * forward - dy * side) / len * 90.0,
            a.y as f32 + (dy * forward + dx * side) / len * 90.0,
        );
        if blocked(candidate.0, candidate.1, &sim.obstacles) {
            continue;
        }
        let moved = ((candidate.0 as i32 - a.x as i32).pow(2)
            + (candidate.1 as i32 - a.y as i32).pow(2)) as f32;
        let enemy_distance = ((candidate.0 as i32 - b.x as i32).pow(2)
            + (candidate.1 as i32 - b.y as i32).pow(2)) as f32;
        let protected = observed
            .nearby_cover
            .iter()
            .any(|&k| segment_hits_rect((b.x, b.y), candidate, &sim.obstacles[k], 0));
        let score = enemy_distance.sqrt() + moved.sqrt() * 0.3 + if protected { 35.0 } else { 0.0 };
        if score > best_score {
            best_score = score;
            best = candidate;
        }
    }
    best
}
fn explore_point(sim: &Simulation, i: usize, curiosity: f32) -> (u16, u16) {
    let a = &sim.agents[i];
    if sim
        .agents
        .iter()
        .filter(|agent| agent.status == AgentStatus::Alive)
        .count()
        <= 3
    {
        return (MAP_WIDTH / 2, MAP_HEIGHT / 2);
    }
    let mut best = (a.x, a.y);
    let mut score = f32::MIN;
    for k in 0..8 {
        let angle = (k as f32 + (sim.seed % 17) as f32 * 0.07) * std::f32::consts::TAU / 8.0;
        let radius = 95.0 + curiosity * 70.0;
        let candidate = clamp_point(
            a.x as f32 + angle.cos() * radius,
            a.y as f32 + angle.sin() * radius,
        );
        if blocked(candidate.0, candidate.1, &sim.obstacles) {
            continue;
        }
        if (candidate.0 as i32 - a.x as i32).pow(2) + (candidate.1 as i32 - a.y as i32).pow(2)
            < 50 * 50
        {
            continue;
        }
        let visited = a
            .mind
            .visits
            .iter()
            .filter(|(x, y)| {
                ((*x as i32 - candidate.0 as i32).pow(2) + (*y as i32 - candidate.1 as i32).pow(2))
                    < 90 * 90
            })
            .count();
        let danger = a.mind.last_danger.is_some_and(|(x, y, round)| {
            sim.round.saturating_sub(round) < 50
                && (x as i32 - candidate.0 as i32).pow(2) + (y as i32 - candidate.1 as i32).pow(2)
                    < 100 * 100
        });
        let value = -(visited as f32) * 80.0 - (if danger { 90.0 } else { 0.0 })
            + ((sim.seed as usize + i * 31 + k * 17) % 23) as f32;
        if value > score {
            score = value;
            best = candidate;
        }
    }
    best
}
pub fn remember_hit(sim: &mut Simulation, victim: usize, attacker: usize, amount: u16) {
    let name = sim.config.agents[attacker].name.clone();
    let id = sim.agents[attacker].id.clone();
    let position = (sim.agents[victim].x, sim.agents[victim].y);
    let mind = &mut sim.agents[victim].mind;
    mind.last_attacker = Some(id);
    mind.last_hit_round = sim.round;
    mind.last_danger = Some((position.0, position.1, sim.round));
    mind.next_decision_round = sim.round + 1;
    mind.event(format!("Took {} damage from {}", amount, name));
}
pub fn remember_attack(sim: &mut Simulation, attacker: usize, victim: usize, amount: u16) {
    let name = sim.config.agents[victim].name.clone();
    sim.agents[attacker]
        .mind
        .event(format!("Hit {} for {} damage", name, amount));
}

fn next_waypoint(sim: &Simulation, i: usize, dest: (u16, u16)) -> (u16, u16) {
    let a = &sim.agents[i];
    if !sim
        .obstacles
        .iter()
        .any(|o| segment_hits_rect((a.x, a.y), dest, o, 14))
    {
        return dest;
    }
    let start = cell_for(a.x, a.y);
    let end = cell_for(dest.0, dest.1);
    let total = ((MAP_WIDTH / TILE) * (MAP_HEIGHT / TILE)) as usize;
    let mut parents = vec![usize::MAX; total];
    let mut queue = VecDeque::new();
    parents[start] = start;
    queue.push_back(start);
    while let Some(cell) = queue.pop_front() {
        if cell == end {
            break;
        }
        for n in neighbors(cell).into_iter().flatten() {
            if parents[n] != usize::MAX {
                continue;
            }
            let (x, y) = cell_xy(n);
            if blocked(x, y, &sim.obstacles) {
                continue;
            }
            parents[n] = cell;
            queue.push_back(n);
        }
    }
    if parents[end] == usize::MAX {
        return dest;
    }
    let mut cursor = end;
    while parents[cursor] != start && cursor != start {
        cursor = parents[cursor];
    }
    cell_xy(cursor)
}
pub fn navigate(sim: &Simulation, i: usize) -> AgentState {
    let mut agent = sim.agents[i].clone();
    let Some(destination) = agent.mind.destination else {
        agent.mind.velocity = (0, 0);
        return agent;
    };
    let reached = |p: (u16, u16)| {
        (agent.x as i32 - p.0 as i32).pow(2) + (agent.y as i32 - p.1 as i32).pow(2) < 18 * 18
    };
    if (agent.x as i32 - destination.0 as i32).pow(2)
        + (agent.y as i32 - destination.1 as i32).pow(2)
        < 5 * 5
    {
        agent.mind.destination = None;
        agent.mind.next_decision_round = sim.round + 1;
        agent.mind.velocity = (0, 0);
        return agent;
    }
    if agent.mind.waypoint.is_none_or(reached) {
        agent.mind.waypoint = Some(next_waypoint(sim, i, destination));
    }
    let waypoint = agent.mind.waypoint.unwrap();
    let dx = waypoint.0 as f32 - agent.x as f32;
    let dy = waypoint.1 as f32 - agent.y as f32;
    let length = (dx * dx + dy * dy).sqrt().max(1.0);
    let mut sx = 0.0;
    let mut sy = 0.0;
    for (j, b) in sim.agents.iter().enumerate() {
        if i == j || b.status != AgentStatus::Alive {
            continue;
        }
        let d = dist(&agent, b);
        if d > 0 && d < 30 {
            let force = (30 - d) as f32 / 30.0;
            sx += (agent.x as f32 - b.x as f32) / d as f32 * force;
            sy += (agent.y as f32 - b.y as f32) / d as f32 * force;
        }
    }
    let limit = match agent.mind.state {
        Behavior::Retreating => 12.0,
        Behavior::Pursuing => 18.0,
        _ => 16.0,
    };
    let speed = if length < 30.0 {
        length.max(5.0).min(limit)
    } else {
        limit
    };
    let desired_x = (dx / length + sx * 0.65) * speed;
    let desired_y = (dy / length + sy * 0.65) * speed;
    let vx = agent.mind.velocity.0 as f32 / 10.0;
    let vy = agent.mind.velocity.1 as f32 / 10.0;
    let next_vx = vx + (desired_x - vx).clamp(-5.0, 5.0);
    let next_vy = vy + (desired_y - vy).clamp(-5.0, 5.0);
    let old = (agent.x, agent.y);
    let mut point = clamp_point(agent.x as f32 + next_vx, agent.y as f32 + next_vy);
    if blocked(point.0, point.1, &sim.obstacles) {
        point = (old.0, clamp_point(old.0 as f32, old.1 as f32 + next_vy).1);
        if blocked(point.0, point.1, &sim.obstacles) {
            point = (clamp_point(old.0 as f32 + next_vx, old.1 as f32).0, old.1);
        }
        if blocked(point.0, point.1, &sim.obstacles) {
            point = old;
        }
        agent.mind.waypoint = None;
    }
    agent.x = point.0;
    agent.y = point.1;
    agent.mind.velocity = (
        ((point.0 as i32 - old.0 as i32) * 10) as i16,
        ((point.1 as i32 - old.1 as i32) * 10) as i16,
    );
    if point != old {
        agent.direction =
            if (point.0 as i32 - old.0 as i32).abs() > (point.1 as i32 - old.1 as i32).abs() {
                if point.0 < old.0 {
                    "left"
                } else {
                    "right"
                }
            } else if point.1 < old.1 {
                "up"
            } else {
                "down"
            }
            .into();
    }
    if sim.round % 12 == i as u32 % 12 {
        let visits = &mut agent.mind.visits;
        if visits.len() == MEMORY_LIMIT {
            visits.remove(0);
        }
        visits.push(point);
    }
    agent
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config(strategies: &[&str]) -> Config {
        Config {
            seed: 41,
            match_number: 1,
            max_rounds: 1800,
            agents: strategies
                .iter()
                .enumerate()
                .map(|(i, s)| AgentConfig {
                    id: format!("agent-{}", i + 1),
                    name: (*s).into(),
                    sprite: "assets/agents/01-founder.png".into(),
                    strategy: (*s).into(),
                    wins: 0,
                    losses: 0,
                    research_hint: None,
                })
                .collect(),
        }
    }
    #[test]
    fn perception_has_radius_and_cover() {
        let mut sim = start(config(&["Explorer", "Rival", "Observer"]), "now".into()).unwrap();
        sim.agents[0].x = 100;
        sim.agents[0].y = 185;
        sim.agents[1].x = 320;
        sim.agents[1].y = 185;
        sim.agents[2].x = 850;
        sim.agents[2].y = 500;
        let o = observe(&sim, 0, personality(&sim.config.agents[0]));
        assert!(
            o.visible.is_empty(),
            "cover and distance hide both opponents"
        );
        assert!(!o.nearby_cover.is_empty());
        sim.agents[1].x = 160;
        sim.agents[1].y = 185;
        assert_eq!(
            observe(&sim, 0, personality(&sim.config.agents[0])).visible,
            vec![1]
        );
    }
    #[test]
    fn personality_changes_choice_under_same_pressure() {
        let mut sim = start(
            config(&["Aggressive", "Conservative", "Rival"]),
            "now".into(),
        )
        .unwrap();
        sim.agents[0].x = 100;
        sim.agents[0].y = 100;
        sim.agents[0].hp = 50;
        sim.agents[1].x = 115;
        sim.agents[1].y = 100;
        sim.agents[1].hp = 50;
        sim.agents[2].x = 145;
        sim.agents[2].y = 100;
        let aggressive = UtilityPolicy.choose(
            &sim,
            0,
            &observe(&sim, 0, personality(&sim.config.agents[0])),
            personality(&sim.config.agents[0]),
        );
        let cautious = UtilityPolicy.choose(
            &sim,
            1,
            &observe(&sim, 1, personality(&sim.config.agents[1])),
            personality(&sim.config.agents[1]),
        );
        assert_ne!(aggressive.state, Behavior::Retreating);
        assert_eq!(cautious.state, Behavior::Retreating);
        assert_ne!(
            approach_point(
                &sim,
                0,
                2,
                personality(&sim.config.agents[0]).preferred_range
            ),
            approach_point(
                &sim,
                0,
                2,
                personality(&sim.config.agents[1]).preferred_range
            )
        );
    }
    #[test]
    fn steering_keeps_cover_clear_and_memory_is_bounded() {
        let mut sim = start(config(&["Explorer", "Rival"]), "now".into()).unwrap();
        sim.agents[0].x = 160;
        sim.agents[0].y = 185;
        sim.agents[0].mind.destination = Some((320, 185));
        for _ in 0..45 {
            let next = navigate(&sim, 0);
            assert!(!blocked(next.x, next.y, &sim.obstacles));
            sim.agents[0] = next;
            sim.round += 1;
        }
        assert!(sim.agents[0].x > 200 || sim.agents[0].y != 185);
        for n in 0..20 {
            sim.round += 1;
            remember_hit(&mut sim, 0, 1, n);
        }
        assert_eq!(sim.agents[0].mind.recent_events.len(), MEMORY_LIMIT);
        assert!(sim.agents[0].mind.visits.len() <= MEMORY_LIMIT);
        assert_eq!(sim.agents[0].mind.last_attacker.as_deref(), Some("agent-2"));
        assert_eq!(sim.agents[0].mind.last_danger.map(|d| d.2), Some(sim.round));
    }
}
