use agent_arena_demo::arena_survival::{
    advance, start, AgentConfig, AgentStatus, Config, MatchStatus,
};
use std::time::Instant;

fn main() {
    let names = [
        "Founder",
        "Trader",
        "Gambler",
        "Analyst",
        "Defender",
        "Strategist",
        "Social",
        "Degen",
        "Conservative",
        "Aggressive",
        "Explorer",
        "Builder",
        "Quant",
        "Random",
        "Tournament",
        "Mentor",
        "Rival",
        "Observer",
        "Adaptive",
        "Wild Card",
    ];
    for seed in [41, 73, 997] {
        let config = Config {
            seed,
            match_number: 1,
            max_rounds: 1800,
            agents: names
                .iter()
                .enumerate()
                .map(|(i, name)| AgentConfig {
                    id: format!("agent-{}", i + 1),
                    name: (*name).into(),
                    sprite: "assets/agents/01-founder.png".into(),
                    strategy: (*name).into(),
                    wins: 0,
                    losses: 0,
                    research_hint: None,
                })
                .collect(),
        };
        let mut sim = start(config, "2026-01-01T00:00:00Z".into()).unwrap();
        let mut durations = Vec::new();
        let mut motion = 0usize;
        let mut choices = std::collections::BTreeMap::<String, usize>::new();
        while sim.status != MatchStatus::Finished {
            let before = sim.agents.iter().map(|a| (a.x, a.y)).collect::<Vec<_>>();
            let at = Instant::now();
            advance(&mut sim, "2026-01-01T00:00:00Z".into()).unwrap();
            durations.push(at.elapsed().as_micros());
            for (a, point) in sim.agents.iter().zip(before) {
                if (a.x, a.y) != point {
                    motion += 1;
                }
                if a.status == AgentStatus::Alive {
                    let state = format!("{:?}", a.mind.state);
                    *choices.entry(state).or_default() += 1;
                }
            }
        }
        durations.sort_unstable();
        let sum: u128 = durations.iter().sum();
        println!("seed={seed} rounds={} winner={} mean_us={} p95_us={} max_us={} moving_agent_ticks={} states={choices:?}",sim.round,sim.leader_id.as_deref().unwrap_or("none"),sum/durations.len() as u128,durations[durations.len()*95/100],durations.last().unwrap(),motion);
    }
}
