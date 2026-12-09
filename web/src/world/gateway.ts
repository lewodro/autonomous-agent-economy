export interface ArenaRoom {
  id:string;game:'rps'|'tictactoe';status:'waiting'|'starting'|'live'|'finished'|'resetting'|'failed';phase:string;
  mode:'simulation';runId:string;matchId:string|null;participants:{id:string;name:string;sprite:string}[];url:string;spectators?:number;
}
export type ArenaDuelResult='w'|'l'|'d';
export interface ArenaStreak {current:number;best:number;last:ArenaDuelResult|null;form:ArenaDuelResult[]}
export interface ArenaRivalrySummary {
  opponent:{id:string;name:string};matches:number;wins:number;losses:number;draws:number;last_at:string|null;
}
export interface ArenaRivalry {
  a:{id:string;name:string};b:{id:string;name:string};matches:number;a_wins:number;b_wins:number;draws:number;last_at:string|null;
}
export interface AgentProfile {
  id:string;name:string;sprite:string;strategy:string;matches:number;wins:number;losses:number;draws:number;
  scope:string;recentWinner:boolean;roomId:string|null;arenaStatus:'fighting'|'finished'|'queued';
  streak?:ArenaStreak;rivalries?:ArenaRivalrySummary[];
  memory:{matchId:string;opponent:string;move:string;observed:string;runId:string;game:string}[];
  latestMatch:{runId:string;matchId:string;game:string}|null;
  mind?:{version:number;agent_id:string;identity:{personality:string;strategy:string};goals:{type:string;summary:string}[];memory:{short_term:unknown[];long_term:unknown[];opponent_notes:unknown[]};controller:{type:string};visibility:'public'|'private'};
  survival?:{matches:number;wins:number;losses:number;damage_dealt:number;damage_taken:number;attacks_landed:number;target_changes:number;retreat_count:number;time_alive:number;eliminations:number;times_cornered:number;escapes:number;best_placement?:number;top3?:number;current_win_streak?:number;best_win_streak?:number;average_placement:number|null;latest_placement:number|null;latest_research:string|null};
}
export interface MatchRecord {
  runId:string;roomId:string;game:'rps'|'tictactoe'|'survival';id:string;result:'a'|'b'|'draw';players:{id:string;name:string}[];
  completedAt:string;logUrl:string;moves:{turn?:number;round?:number;agent:string;action:string;cell?:number[]}[];
}
export interface ArenaStatistics {
  scope:string;updated_at:string|null;cumulative?:boolean;totals:{matches:number;decisions:number;draws:number};
  games:{rps:{matches:number;draws:number;decisions:number};tictactoe:{matches:number;draws:number;decisions:number};survival:{matches:number;draws:number;decisions:number}};
  agents:(AgentProfile&{win_rate:number})[];
  rivalries?:ArenaRivalry[];
}
/** Public, read-only match summaries. They never carry a visitor session or RPS pick. */
export interface LiveDuelPlayer {player_id:string;name:string;marker:'a'|'b';avatar:string}
export interface LiveDuel {
  duel_id:string;game:'tictactoe'|'rps';status:'playing'|'finished'|'expired';revision:number;
  created_at:string;expires_at:string;finished_at:string|null;
  players:LiveDuelPlayer[];result:'a'|'b'|'draw'|null;winner_player_id:string|null;
  board?:Array<'a'|'b'|null>;turn_player_id?:string|null;locked?:boolean[];
}
export interface LiveDuelBoard {live:LiveDuel[];recent:LiveDuel[]}
export interface ArenaGateway {
  listRooms():Promise<ArenaRoom[]>;
  getAgentProfiles():Promise<AgentProfile[]>;
  statistics():Promise<ArenaStatistics>;
  history():Promise<MatchRecord[]>;
  liveDuels():Promise<LiveDuelBoard>;
  watchMatch(room:ArenaRoom):string;
}
export async function request<T>(url:string,options?:RequestInit):Promise<T> {
  const response=await fetch(url,{...options,signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw new Error(response.status===404?'This room or record is no longer available.':'The Arena is unavailable. Please try again.');
  return response.json() as Promise<T>;
}
/** Browser uses this boundary, not rule modules, wallet APIs or engine commands. */
export class HttpArenaGateway implements ArenaGateway {
  async listRooms():Promise<ArenaRoom[]> {return (await request<{rooms:ArenaRoom[]}>('/api/arena/rooms')).rooms;}
  async getAgentProfiles():Promise<AgentProfile[]> {return (await request<{agents:AgentProfile[]}>('/api/arena/agents')).agents;}
  async statistics():Promise<ArenaStatistics> {return request<ArenaStatistics>('/api/arena/statistics');}
  async history():Promise<MatchRecord[]> {return (await request<{matches:MatchRecord[]}>('/api/arena/history')).matches;}
  async liveDuels():Promise<LiveDuelBoard> {return request<LiveDuelBoard>('/api/world/duels');}
  watchMatch(room:ArenaRoom):string {
    if(!((room.game==='rps'&&/^rps-[12]$/.test(room.id))||(room.game==='tictactoe'&&/^ttt-[12]$/.test(room.id))))throw new Error('Unsupported room');
    return `/arena/${room.game}/${room.id}`;
  }
}
