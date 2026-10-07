//! Deterministic melee survival mode, isolated from the Last Seat economy rules.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const VERSION: &str = "arena-survival-v1";
const MAX_AGENTS: usize = 20;
const MAX_EVENTS: usize = 20_000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentConfig {
    pub id: String,
    pub name: String,
    pub sprite: String,
    pub strategy: Strategy,
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Strategy {
    Aggressive,
    Defensive,
    Opportunist,
    Cooperative,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub seed: u32,
    pub max_turns: u32,
    pub agents: Vec<AgentConfig>,
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Alive,
    Moving,
    Engaged,
    Eliminated,
    Winner,
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MovementIntent {
    Approach,
    Circle,
    Retreat,
    Guard,
    Idle,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Position {
    pub x: u16,
    pub y: u16,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Research {
    pub target_id: String,
    pub observed_attacks: u32,
    pub observed_guards: u32,
    pub note: String,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AgentState {
    pub id: String,
    pub position: Position,
    pub hp: i32,
    pub max_hp: i32,
    pub status: Status,
    pub current_target: Option<String>,
    pub active_engagement: Option<Engagement>,
    pub movement_intent: MovementIntent,
    pub last_action: String,
    pub attacks: u32,
    pub damage_dealt: u32,
    pub research: Vec<Research>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Engagement {
    pub id: String,
    pub actor_id: String,
    pub target_id: String,
    pub turn: u32,
    pub active: bool,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    MatchStarted {
        seq: usize,
        match_id: String,
        seed: u32,
    },
    RoundStarted {
        seq: usize,
        turn: u32,
    },
    AgentTargeted {
        seq: usize,
        turn: u32,
        agent_id: String,
        target_id: String,
        reason: String,
    },
    MovementIntentSet {
        seq: usize,
        turn: u32,
        agent_id: String,
        target_id: String,
        intent: MovementIntent,
    },
    AgentMoved {
        seq: usize,
        turn: u32,
        agent_id: String,
        from: Position,
        to: Position,
        intent: MovementIntent,
    },
    EngagementStarted {
        seq: usize,
        turn: u32,
        engagement_id: String,
        actor_id: String,
        target_id: String,
    },
    DamageApplied {
        seq: usize,
        turn: u32,
        engagement_id: String,
        actor_id: String,
        target_id: String,
        damage: u8,
        hp_after: i32,
    },
    ResearchRecorded {
        seq: usize,
        turn: u32,
        agent_id: String,
        target_id: String,
        summary: String,
    },
    AgentEliminated {
        seq: usize,
        turn: u32,
        agent_id: String,
        eliminated_by: Option<String>,
    },
    WinnerDeclared {
        seq: usize,
        turn: u32,
        winner_id: String,
        reason: String,
    },
    MatchEnded {
        seq: usize,
        turn: u32,
        winner_id: Option<String>,
        reason: String,
    },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Replay {
    pub version: String,
    pub match_id: String,
    pub config: Config,
    pub turn: u32,
    pub rng: u32,
    pub agents: Vec<AgentState>,
    pub events: Vec<Event>,
    pub winner_id: Option<String>,
    pub ended: bool,
}

fn push(r: &mut Replay, make: impl FnOnce(usize) -> Event) -> Result<(), String> {
    if r.events.len() >= MAX_EVENTS {
        return Err("Survival event limit reached".into());
    }
    let seq = r.events.len();
    r.events.push(make(seq));
    Ok(())
}
fn hash(s: &str) -> String {
    Sha256::digest(s.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn random(r: &mut Replay) -> u32 {
    let mut x = r.rng;
    if x == 0 {
        x = 0x9e3779b9;
    }
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    r.rng = x;
    x
}
fn distance(a: &Position, b: &Position) -> u32 {
    let dx = a.x as i32 - b.x as i32;
    let dy = a.y as i32 - b.y as i32;
    ((dx * dx + dy * dy) as f64).sqrt() as u32
}
fn name(r: &Replay, id: &str) -> String {
    r.config
        .agents
        .iter()
        .find(|a| a.id == id)
        .map(|a| a.name.clone())
        .unwrap_or_else(|| id.into())
}

pub fn start(config: Config) -> Result<Replay, String> {
    if !(2..=MAX_AGENTS).contains(&config.agents.len())
        || config.max_turns == 0
        || config.max_turns > 500
        || config.seed == 0
    {
        return Err("Survival requires 2-20 agents, a nonzero seed, and 1-500 turns".into());
    }
    let mut ids = std::collections::BTreeSet::new();
    for a in &config.agents {
        if a.id.is_empty()
            || a.id.len() > 80
            || a.name.is_empty()
            || a.name.len() > 80
            || a.sprite.len() > 240
            || !ids.insert(a.id.clone())
        {
            return Err("Invalid or duplicate Survival agent".into());
        }
    }
    let n = config.agents.len();
    let agents = config
        .agents
        .iter()
        .enumerate()
        .map(|(i, a)| {
            let angle = std::f64::consts::TAU * i as f64 / n as f64 - std::f64::consts::FRAC_PI_2;
            AgentState {
                id: a.id.clone(),
                position: Position {
                    x: (500.0 + 330.0 * angle.cos()).round() as u16,
                    y: (350.0 + 270.0 * angle.sin()).round() as u16,
                },
                hp: 100,
                max_hp: 100,
                status: Status::Alive,
                current_target: None,
                active_engagement: None,
                movement_intent: MovementIntent::Idle,
                last_action: "idle".into(),
                attacks: 0,
                damage_dealt: 0,
                research: vec![],
            }
        })
        .collect();
    let seed = config.seed;
    let digest = hash(&serde_json::to_string(&config).map_err(|e| e.to_string())?);
    let mut r = Replay {
        version: VERSION.into(),
        match_id: format!("surv-{}", &digest[..20]),
        config,
        turn: 0,
        rng: seed,
        agents,
        events: vec![],
        winner_id: None,
        ended: false,
    };
    let id = r.match_id.clone();
    push(&mut r, |seq| Event::MatchStarted {
        seq,
        match_id: id,
        seed,
    })?;
    Ok(r)
}

pub fn step(r: &mut Replay) -> Result<Vec<Event>, String> {
    if r.version != VERSION {
        return Err("Unsupported Survival replay version".into());
    }
    if r.ended {
        return Err("Survival match already ended".into());
    }
    if r.events.len() > MAX_EVENTS {
        return Err("Survival event limit reached".into());
    }
    let begin = r.events.len();
    r.turn += 1;
    let turn = r.turn;
    for a in &mut r.agents {
        a.active_engagement = None;
        if a.hp > 0 {
            a.status = Status::Alive;
        }
    }
    push(r, |seq| Event::RoundStarted { seq, turn })?;
    let alive: Vec<usize> = r
        .agents
        .iter()
        .enumerate()
        .filter(|(_, a)| a.hp > 0)
        .map(|(i, _)| i)
        .collect();
    let mut targets = vec![None; r.agents.len()];
    let mut intents = vec![MovementIntent::Idle; r.agents.len()];
    for &i in &alive {
        let strategy = r.config.agents[i].strategy;
        let target = alive
            .iter()
            .copied()
            .filter(|&j| j != i)
            .min_by_key(|&j| {
                let threat = r.agents[j].attacks.min(30);
                distance(&r.agents[i].position, &r.agents[j].position).saturating_sub(threat * 2)
            })
            .ok_or("No target")?;
        let tid = r.agents[target].id.clone();
        let aid = r.agents[i].id.clone();
        let attacks = r.agents[target].attacks;
        let reason = if attacks > 0 {
            format!(
                "{} has attacked {} times; studying the threat",
                name(r, &tid),
                attacks
            )
        } else {
            format!("{} is the nearest surviving opponent", name(r, &tid))
        };
        targets[i] = Some(target);
        push(r, |seq| Event::AgentTargeted {
            seq,
            turn,
            agent_id: aid,
            target_id: tid,
            reason,
        })?;
        let intent = match strategy {
            Strategy::Aggressive => MovementIntent::Approach,
            Strategy::Defensive => {
                if r.agents[i].hp < 45 {
                    MovementIntent::Retreat
                } else {
                    MovementIntent::Guard
                }
            }
            Strategy::Opportunist => {
                if attacks > 1 {
                    MovementIntent::Approach
                } else {
                    MovementIntent::Circle
                }
            }
            Strategy::Cooperative => MovementIntent::Circle,
        };
        intents[i] = intent;
        let aid = r.agents[i].id.clone();
        let tid = r.agents[target].id.clone();
        push(r, |seq| Event::MovementIntentSet {
            seq,
            turn,
            agent_id: aid,
            target_id: tid,
            intent,
        })?;
    }
    // Movement is resolved from the same turn-start snapshot so ordering cannot give an agent extra moves.
    let old: Vec<Position> = r.agents.iter().map(|a| a.position.clone()).collect();
    let mut next = old.clone();
    for &i in &alive {
        let j = targets[i].unwrap();
        let dx = (old[j].x as i32 - old[i].x as i32) as f64;
        let dy = (old[j].y as i32 - old[i].y as i32) as f64;
        let d = (dx * dx + dy * dy).sqrt().max(1.0);
        let amount = match intents[i] {
            MovementIntent::Approach => 42.0,
            MovementIntent::Retreat => -24.0,
            MovementIntent::Circle => 24.0,
            MovementIntent::Guard | MovementIntent::Idle => 0.0,
        };
        let side = if intents[i] == MovementIntent::Circle {
            ((i % 2) as f64 * 2.0 - 1.0) * 12.0
        } else {
            0.0
        };
        next[i] = Position {
            x: (old[i].x as f64 + (dx / d * amount - dy / d * side))
                .round()
                .clamp(0.0, 1000.0) as u16,
            y: (old[i].y as f64 + (dy / d * amount + dx / d * side))
                .round()
                .clamp(0.0, 700.0) as u16,
        };
    }
    for &i in &alive {
        if old[i] != next[i] {
            let aid = r.agents[i].id.clone();
            let from = old[i].clone();
            let to = next[i].clone();
            let intent = intents[i];
            r.agents[i].position = to.clone();
            r.agents[i].movement_intent = intent;
            r.agents[i].status = Status::Moving;
            r.agents[i].last_action = format!("{:?}", intent).to_lowercase();
            push(r, |seq| Event::AgentMoved {
                seq,
                turn,
                agent_id: aid,
                from,
                to,
                intent,
            })?;
        }
    }
    let mut bouts = vec![];
    for &i in &alive {
        let j = targets[i].unwrap();
        if distance(&r.agents[i].position, &r.agents[j].position) <= 74 {
            let engagement_id = format!("{}-{}-{}", r.match_id, turn, r.agents[i].id);
            let actor = r.agents[i].id.clone();
            let target = r.agents[j].id.clone();
            push(r, |seq| Event::EngagementStarted {
                seq,
                turn,
                engagement_id: engagement_id.clone(),
                actor_id: actor,
                target_id: target,
            })?;
            let strategy = r.config.agents[i].strategy;
            let base = match strategy {
                Strategy::Aggressive => 16,
                Strategy::Defensive => 9,
                Strategy::Opportunist => {
                    if r.agents[j].hp < 40 {
                        20
                    } else {
                        13
                    }
                }
                Strategy::Cooperative => 11,
            };
            let roll = (random(r) % 7) as u8;
            let hit = (base as u8 + roll).min(28);
            bouts.push((i, j, engagement_id, hit));
        }
    }
    let mut knocked = vec![];
    for (i, j, eid, hit) in bouts {
        let actor = r.agents[i].id.clone();
        let target = r.agents[j].id.clone();
        r.agents[i].attacks += 1;
        let engagement = Engagement {
            id: eid.clone(),
            actor_id: actor.clone(),
            target_id: target.clone(),
            turn,
            active: true,
        };
        r.agents[i].active_engagement = Some(engagement.clone());
        r.agents[j].active_engagement = Some(engagement);
        r.agents[i].status = Status::Engaged;
        r.agents[j].status = Status::Engaged;
        let target_attacks = r.agents[j].attacks;
        let note = format!(
            "Observed {} attacks from {}; adjusted target assessment",
            target_attacks,
            name(r, &target)
        );
        let entry = r.agents[i]
            .research
            .iter_mut()
            .find(|x| x.target_id == target);
        if let Some(x) = entry {
            x.observed_attacks = target_attacks;
            x.note = note.clone()
        } else {
            r.agents[i].research.push(Research {
                target_id: target.clone(),
                observed_attacks: target_attacks,
                observed_guards: 0,
                note: note.clone(),
            })
        };
        push(r, |seq| Event::ResearchRecorded {
            seq,
            turn,
            agent_id: actor.clone(),
            target_id: target.clone(),
            summary: note,
        })?;
        let applied = (r.agents[j].hp.min(hit as i32)).max(0) as u8;
        r.agents[i].damage_dealt += applied as u32;
        let hp = (r.agents[j].hp - applied as i32).max(0);
        r.agents[j].hp = hp;
        push(r, |seq| Event::DamageApplied {
            seq,
            turn,
            engagement_id: eid,
            actor_id: actor,
            target_id: target.clone(),
            damage: applied,
            hp_after: hp,
        })?;
        if hp == 0 {
            knocked.push((j, Some(i)));
        }
    }
    for (i, by) in knocked {
        if r.agents[i].status == Status::Eliminated {
            continue;
        }
        r.agents[i].status = Status::Eliminated;
        r.agents[i].current_target = None;
        r.agents[i].active_engagement = None;
        let id = r.agents[i].id.clone();
        let byid = by.map(|x| r.agents[x].id.clone());
        push(r, |seq| Event::AgentEliminated {
            seq,
            turn,
            agent_id: id,
            eliminated_by: byid,
        })?;
    }
    for &i in &alive {
        if r.agents[i].hp > 0 {
            r.agents[i].current_target = targets[i]
                .filter(|&j| r.agents[j].hp > 0)
                .map(|j| r.agents[j].id.clone());
            if r.agents[i].active_engagement.is_none() {
                r.agents[i].status = Status::Alive;
            }
            if r.agents[i].research.len() > 32 {
                let excess = r.agents[i].research.len() - 32;
                r.agents[i].research.drain(..excess);
            }
        }
    }
    let survivors: Vec<_> = r
        .agents
        .iter()
        .filter(|a| a.hp > 0)
        .map(|a| a.id.clone())
        .collect();
    let winner = if survivors.len() == 1 {
        Some(survivors[0].clone())
    } else if turn >= r.config.max_turns {
        r.agents
            .iter()
            .filter(|a| a.hp > 0)
            .max_by_key(|a| (a.hp, a.damage_dealt, std::cmp::Reverse(a.id.clone())))
            .map(|a| a.id.clone())
    } else {
        None
    };
    if let Some(w) = winner {
        r.ended = true;
        r.winner_id = Some(w.clone());
        if let Some(a) = r.agents.iter_mut().find(|a| a.id == w) {
            a.status = Status::Winner;
        }
        let reason = if survivors.len() == 1 {
            "last agent standing"
        } else {
            "highest HP at turn limit"
        }
        .to_string();
        push(r, |seq| Event::WinnerDeclared {
            seq,
            turn,
            winner_id: w.clone(),
            reason: reason.clone(),
        })?;
        push(r, |seq| Event::MatchEnded {
            seq,
            turn,
            winner_id: Some(w),
            reason,
        })?;
    } else if survivors.is_empty() {
        r.ended = true;
        push(r, |seq| Event::MatchEnded {
            seq,
            turn,
            winner_id: None,
            reason: "all agents eliminated".into(),
        })?;
    }
    Ok(r.events[begin..].to_vec())
}

pub fn verify(r: &Replay) -> Result<(), String> {
    let mut expected = start(r.config.clone())?;
    if r.version != VERSION || r.match_id != expected.match_id {
        return Err("Invalid Survival replay identity".into());
    }
    for _ in 0..r.turn {
        step(&mut expected)?;
    }
    if &expected != r {
        return Err("Survival replay does not match deterministic simulation".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config() -> Config {
        Config {
            seed: 42,
            max_turns: 80,
            agents: (0..4)
                .map(|i| AgentConfig {
                    id: format!("a{i}"),
                    name: format!("Agent {i}"),
                    sprite: String::new(),
                    strategy: [
                        Strategy::Aggressive,
                        Strategy::Defensive,
                        Strategy::Opportunist,
                        Strategy::Cooperative,
                    ][i],
                })
                .collect(),
        }
    }
    #[test]
    fn seeded_melee_is_repeatable_and_verifiable() {
        let mut a = start(config()).unwrap();
        let mut b = a.clone();
        while !a.ended {
            step(&mut a).unwrap();
            step(&mut b).unwrap();
            assert_eq!(a, b);
        }
        verify(&a).unwrap();
        assert!(a
            .events
            .iter()
            .any(|e| matches!(e, Event::DamageApplied { .. })));
        assert!(a
            .events
            .iter()
            .any(|e| matches!(e, Event::ResearchRecorded { .. })));
        let mut remaining: std::collections::BTreeMap<String, i32> = a
            .config
            .agents
            .iter()
            .map(|agent| (agent.id.clone(), 100))
            .collect();
        for event in &a.events {
            if let Event::DamageApplied {
                target_id,
                damage,
                hp_after,
                ..
            } = event
            {
                let expected = (remaining[target_id] - *damage as i32).max(0);
                assert_eq!(*hp_after, expected, "each damage event applies once");
                remaining.insert(target_id.clone(), expected);
            }
        }
    }
    #[test]
    fn exposes_movement_target_damage_elimination_and_winner() {
        let mut r = start(config()).unwrap();
        while !r.ended {
            step(&mut r).unwrap();
        }
        assert!(r.agents.iter().any(|a| a.position.x <= 1000 && a.hp <= 100));
        assert!(r
            .events
            .iter()
            .any(|e| matches!(e, Event::MovementIntentSet { .. })));
        assert!(r
            .events
            .iter()
            .any(|e| matches!(e, Event::AgentEliminated { .. })));
        assert!(r
            .events
            .iter()
            .any(|e| matches!(e, Event::WinnerDeclared { .. })));
    }
    #[test]
    fn rejects_duplicate_agent_ids() {
        let mut c = config();
        c.agents[1].id = c.agents[0].id.clone();
        assert!(start(c).is_err());
    }
}
