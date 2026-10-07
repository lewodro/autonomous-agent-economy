/** Public, presentation-neutral contract for the Rust-authoritative Survival room. */
export type SurvivalStrategy='aggressive'|'defensive'|'opportunist'|'cooperative';
export type SurvivalAgentStatus='alive'|'moving'|'engaged'|'eliminated'|'winner';
export type SurvivalMovementIntent='approach'|'circle'|'retreat'|'guard'|'idle';
export interface SurvivalPosition {x:number;y:number}
export interface SurvivalResearch {target_id:string;observed_attacks:number;observed_guards:number;note:string}
export interface SurvivalEngagement {id:string;actor_id:string;target_id:string;turn:number;active:boolean}
export interface SurvivalAgentState {
  id:string;name:string;sprite:string;strategy:SurvivalStrategy;position:SurvivalPosition;hp:number;max_hp:number;status:SurvivalAgentStatus;
  current_target:string|null;active_engagement:SurvivalEngagement|null;movement_intent:SurvivalMovementIntent;
  last_action:string;attacks:number;damage_dealt:number;research:SurvivalResearch[];
}
export type SurvivalEvent=
  |{type:'match_started';seq:number;match_id:string;seed:number}
  |{type:'round_started';seq:number;turn:number}
  |{type:'agent_targeted';seq:number;turn:number;agent_id:string;target_id:string;reason:string}
  |{type:'movement_intent_set';seq:number;turn:number;agent_id:string;target_id:string;intent:SurvivalMovementIntent}
  |{type:'agent_moved';seq:number;turn:number;agent_id:string;from:SurvivalPosition;to:SurvivalPosition;intent:SurvivalMovementIntent}
  |{type:'engagement_started';seq:number;turn:number;engagement_id:string;actor_id:string;target_id:string}
  |{type:'damage_applied';seq:number;turn:number;engagement_id:string;actor_id:string;target_id:string;damage:number;hp_after:number}
  |{type:'research_recorded';seq:number;turn:number;agent_id:string;target_id:string;summary:string}
  |{type:'agent_eliminated';seq:number;turn:number;agent_id:string;eliminated_by:string|null}
  |{type:'winner_declared';seq:number;turn:number;winner_id:string;reason:string}
  |{type:'match_ended';seq:number;turn:number;winner_id:string|null;reason:string};
export interface SurvivalHistoryEntry {run_number:number;match_id:string;seed:number;turn:number;winner_id:string|null;completed_at:string;agents:{id:string;hp:number;status:SurvivalAgentStatus}[]}
export interface SurvivalSnapshot {
  schema_version:1;room_id:'survival-main';run_number:number;match_id:string;mode:'survival';status:'live'|'finished';
  turn:number;max_turns:number;alive:number;winner_id:string|null;agents:SurvivalAgentState[];
  active_engagements:SurvivalEngagement[];events:SurvivalEvent[];event_cursor:number;research_events:SurvivalEvent[];history:SurvivalHistoryEntry[];
}
/** GET /api/arena/survival?after_seq=N returns a full current state plus bounded new events. */
export const SURVIVAL_SNAPSHOT_ENDPOINT='/api/arena/survival';
