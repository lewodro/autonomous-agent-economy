import { HttpArenaGateway, type AgentProfile, type ArenaRoom, type ArenaStatistics, type ArenaStreak, type LiveDuel, type LiveDuelBoard, type MatchRecord } from './gateway.js';
import { acceptsSurvivalUpdate, loadSurvivalSnapshot, SurvivalRenderer, hitTest, type Selection, type SurvivalEvent, type SurvivalSnapshot } from './survival.js';
import { loadFollowing, saveFollowing, toggleFollowing } from './following.js';
import { loadPreferences, publishGameplay, publishPreference, syncGameplayProfile } from './gameplay-profile.js';
import { SCOUT_LIMIT, loadScoutState, saveScoutState, scoutButtonState, scoutRecord, settleScouts, toggleScoutPick } from './scouting.js';
import { loadProgress, syncScoutingPicks, type WorldProgress } from './progress.js';
const gateway=new HttpArenaGateway(),rooms=document.getElementById('rooms')!,status=document.getElementById('lobby-status')!,agents=document.getElementById('arena-agents')!;
const survivalView=document.getElementById('survival-view')!,roomsView=document.getElementById('rooms-view')!;
const survivalRoster=document.getElementById('survival-roster')!,survivalResult=document.getElementById('survival-result')!,survivalScout=document.getElementById('survival-scout')!;
const feedList=document.getElementById('arena-feed-list')!,feedStatus=document.getElementById('arena-feed-status')!;
const followingList=document.getElementById('following-list') as HTMLElement;
const followingEmpty=document.getElementById('following-empty') as HTMLElement;
const followingStatus=document.getElementById('following-status') as HTMLElement;
const followingToggle=document.getElementById('following-only') as HTMLButtonElement;
const liveFollowingEmpty=document.getElementById('live-following-empty') as HTMLElement;
const rivalryList=document.getElementById('rivalry-list') as HTMLElement;
const rivalryEmpty=document.getElementById('rivalry-empty') as HTMLElement;
const rivalriesStatus=document.getElementById('rivalries-status') as HTMLElement;
const reduceMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
let stopped=false;window.addEventListener('pagehide',()=>stopped=true);
let gameMode='survival',modeReady=false,snapshot:SurvivalSnapshot|undefined,selection:Selection|undefined,survivalRenderer:SurvivalRenderer|undefined,preferredFocus:string|undefined;
let followed=new Set(loadFollowing()),followingOnly=false,statsCache:ArenaStatistics|undefined,profileCache:AgentProfile[]=[],scoutState=loadScoutState();
let followingSignature='',rivalrySignature='';
const survivalCanvas=document.getElementById('survival-field') as HTMLCanvasElement;
const survivalStatus=document.getElementById('survival-status')!;
const lastStatValues=new Map<string,string>();
function flashStat(id:string,value:string):void{
  const node=document.getElementById(id);if(!node)return;
  const before=lastStatValues.get(id);node.textContent=value;
  if(before!==undefined&&before!==value){node.classList.remove('is-flashing');void node.offsetWidth;node.classList.add('is-flashing');}
  lastStatValues.set(id,value);
}

/* ---------------------------------------------------------------
   Motion helpers. Everything is bounded: CSS transitions do the
   work, no permanent animation loop is created here.
   --------------------------------------------------------------- */
function withFlip(container:HTMLElement,key:string,mutate:()=>void):void{
  if(reduceMotion.matches){mutate();return;}
  const before=new Map<string,DOMRect>();
  for(const child of Array.from(container.children)){
    if(!(child instanceof HTMLElement))continue;
    const value=child.dataset[key];if(value)before.set(value,child.getBoundingClientRect());
  }
  mutate();
  for(const child of Array.from(container.children)){
    if(!(child instanceof HTMLElement))continue;
    const value=child.dataset[key],previous=value?before.get(value):undefined;
    if(!previous)continue;
    const now=child.getBoundingClientRect(),dy=previous.top-now.top,dx=previous.left-now.left;
    if(!dx&&!dy)continue;
    child.style.transition='none';child.style.transform=`translate(${dx}px,${dy}px)`;
    requestAnimationFrame(()=>{child.style.transition='';child.style.transform='';});
  }
}

/* ---------------------------------------------------------------
   Live feed. Only real server events and observed room transitions
   are rendered; nothing is invented to keep the Arena busy.
   --------------------------------------------------------------- */
type FeedKind='event'|'fight'|'elimination'|'result'|'room';
interface FeedEntry{key:string;kind:FeedKind;tag:string;round:string;text:string}
const feedEntries:FeedEntry[]=[];
const feedKeys=new Set<string>();
const FEED_LIMIT=8;
function feedKindFor(type:SurvivalEvent['type']):FeedKind{
  if(type==='DamageTaken'||type==='AttackLanded'||type==='AttackStarted')return 'fight';
  if(type==='AgentEliminated')return 'elimination';
  if(type==='WinnerDeclared'||type==='SurvivalMatchCompleted')return 'result';
  return 'event';
}
const EVENT_TAGS:Record<string,string>={
  SurvivalMatchStarted:'START',SurvivalMatchCompleted:'RESULT',AgentSpawned:'SPAWN',TargetSelected:'TARGET',
  TargetChanged:'TARGET',ChaseStarted:'CHASE',AttackStarted:'ATTACK',AttackLanded:'HIT',DamageTaken:'DAMAGE',
  RetreatStarted:'RETREAT',AgentCornered:'CORNER',AgentEscaped:'ESCAPE',AgentEliminated:'OUT',
  LeaderChanged:'LEADER',WinnerDeclared:'WINNER',ResearchUpdated:'RESEARCH',
};
function pushFeed(entry:FeedEntry):void{
  if(feedKeys.has(entry.key))return;
  feedKeys.add(entry.key);feedEntries.unshift(entry);
  while(feedEntries.length>FEED_LIMIT){const dropped=feedEntries.pop();if(dropped)feedKeys.delete(dropped.key);}
}
function renderFeed():void{
  const desired=feedEntries.map(entry=>entry.key);
  const desiredSet=new Set(desired);
  withFlip(feedList,'feedKey',()=>{
    // Retire items that fell out of the retained history with a real exit phase.
    for(const child of Array.from(feedList.children)){
      if(!(child instanceof HTMLElement)||!child.dataset.feedKey)continue;
      if(desiredSet.has(child.dataset.feedKey)||child.classList.contains('is-leaving'))continue;
      child.classList.add('is-leaving');
      const remove=()=>child.remove();
      child.addEventListener('transitionend',remove,{once:true});
      window.setTimeout(remove,reduceMotion.matches?0:260);
    }
    // Fill in missing items newest-first at the top of the log.
    const existing=new Set(Array.from(feedList.children).filter(node=>node instanceof HTMLElement&&node.dataset.feedKey).map(node=>(node as HTMLElement).dataset.feedKey));
    let anchor:Element|null=feedList.firstElementChild;
    for(let index=desired.length-1;index>=0;index--){
      const entry=feedEntries[index]!;
      if(existing.has(entry.key))continue;
      const item=document.createElement('li');item.className='feed-item';item.dataset.feedKey=entry.key;item.dataset.kind=entry.kind;
      const tag=document.createElement('span');tag.className='feed-item__tag';tag.textContent=entry.tag;
      const round=document.createElement('span');round.className='feed-item__round';round.textContent=entry.round;
      const text=document.createElement('span');text.className='feed-item__text';text.textContent=entry.text;
      item.append(tag,round,text);
      if(!reduceMotion.matches){item.classList.add('is-entering');requestAnimationFrame(()=>requestAnimationFrame(()=>item.classList.remove('is-entering')));}
      feedList.insertBefore(item,anchor);
      anchor=item;
    }
    if(!feedEntries.length&&!feedList.querySelector('.feed-empty')){
      const empty=document.createElement('li');empty.className='feed-empty';empty.textContent='Waiting for the next authoritative event…';
      feedList.append(empty);
    }
    if(feedEntries.length)feedList.querySelector('.feed-empty')?.remove();
  });
}
function observeSurvivalEvents(s:SurvivalSnapshot):void{
  for(const event of s.events){
    pushFeed({key:`surv-${s.match_id}-${event.seq}`,kind:feedKindFor(event.type),tag:EVENT_TAGS[event.type]||'EVENT',round:`R${event.round}`,text:event.summary});
  }
  renderFeed();
}

/* ---------------------------------------------------------------
   Survival participant strip: real sprites, health and eliminations.
   --------------------------------------------------------------- */
const rosterChips=new Map<string,HTMLButtonElement>();
let rosterSignature='';
function paintRoster(s:SurvivalSnapshot):void{
  const signature=`${s.match_id}|${s.agents.map(agent=>`${agent.id}:${agent.status}:${agent.hp}`).join(',')}|${selection?.kind||''}:${selection?.id||''}`;
  if(signature===rosterSignature)return;
  rosterSignature=signature;
  const seen=new Set<string>();
  withFlip(survivalRoster,'rosterAgent',()=>{
    for(const agent of s.agents){
      seen.add(agent.id);let chip=rosterChips.get(agent.id);
      if(!chip){
        chip=document.createElement('button');chip.type='button';chip.className='roster-chip is-entering';chip.dataset.rosterAgent=agent.id;
        const img=document.createElement('img');img.src='/'+agent.sprite;img.alt='';img.width=30;img.height=30;img.decoding='async';
        const body=document.createElement('div');body.className='roster-chip__body';
        const name=document.createElement('span');const bar=document.createElement('i');const fill=document.createElement('b');
        bar.append(fill);body.append(name,bar);chip.append(img,body);
        survivalRoster.append(chip);rosterChips.set(agent.id,chip);
        if(!reduceMotion.matches)requestAnimationFrame(()=>requestAnimationFrame(()=>chip!.classList.remove('is-entering')));
      }
      chip.querySelector('span')!.textContent=agent.name;
      const ratio=Math.max(0,Math.min(1,agent.hp/agent.max_hp));
      chip.querySelector<HTMLElement>('i b')!.style.width=`${Math.round(ratio*100)}%`;
      chip.classList.toggle('is-eliminated',agent.status==='eliminated'||agent.status==='spectating');
      chip.classList.toggle('is-hurt',agent.status!=='eliminated'&&ratio<=.3);
      chip.setAttribute('aria-label',`Inspect ${agent.name}: ${agent.status}, ${agent.hp} of ${agent.max_hp} HP`);
      chip.setAttribute('aria-pressed',String(selection?.kind==='agent'&&selection.id===agent.id));
      chip.title=`${agent.name} · ${agent.insight?.archetype||agent.strategy} · ${agent.status} · ${agent.hp}/${agent.max_hp} HP`;
    }
    for(const [id,chip] of rosterChips)if(!seen.has(id)){chip.remove();rosterChips.delete(id);}
  });
}

/* ---------------------------------------------------------------
   Scouting activity. Picks are settled only from real final
   placements in the authoritative finished snapshot.
   --------------------------------------------------------------- */
let scoutSignature='';
let serverScout:WorldProgress|null=null,scoutSyncedMatch='';
function syncScout(matchId:string,picks:Array<{agentId:string;name:string}>):void{
  void syncScoutingPicks(matchId,picks.map(pick=>({agent_id:pick.agentId,name:pick.name}))).then(progress=>{
    if(!progress)return;
    serverScout=progress;
    scoutSignature='';
    if(snapshot)paintScout(snapshot);
  });
}
void loadProgress().then(progress=>{
  if(!progress)return;
  serverScout=progress;
  scoutSignature='';
  if(snapshot)paintScout(snapshot);
});
function paintScout(s:SurvivalSnapshot):void{
  if(s.status==='finished'){
    const placements=new Map(s.agents.map(agent=>[agent.id,agent.metrics.final_placement]));
    scoutState=saveScoutState(settleScouts(scoutState,s.match_id,placements));
    if(s.match_id!==scoutSyncedMatch){
      scoutSyncedMatch=s.match_id;
      syncScout(s.match_id,scoutRecord(scoutState,s.match_id).picks);
    }
  }
  const record=scoutRecord(scoutState,s.match_id);
  const signature=`${s.match_id}|${record.picks.map(pick=>pick.agentId).join(',')}|${record.finished}|${scoutState.stats.matches}:${scoutState.stats.best}|${serverScout?.scouting.matches??0}:${serverScout?.scouting.winners??0}`;
  if(signature===scoutSignature)return;
  scoutSignature=signature;
  survivalScout.replaceChildren();
  const head=document.createElement('div');head.className='survival-scout__head';
  const label=document.createElement('p');label.className='eyebrow';label.textContent=`SCOUT PICKS · ${record.picks.length}/${SCOUT_LIMIT}`;
  const stats=document.createElement('span');stats.className='survival-scout__record';
  stats.textContent=`${scoutState.stats.matches} matches · ${scoutState.stats.winners} winners called · ${scoutState.stats.top3} top-3 · best ${scoutState.stats.best}${serverScout?` · account ${serverScout.scouting.matches} settled · ${serverScout.scouting.winners} called`:''}`;
  head.append(label,stats);survivalScout.append(head);
  const slots=document.createElement('div');slots.className='survival-scout__slots';
  if(!record.picks.length){const hint=document.createElement('p');hint.className='survival-scout__hint';hint.textContent='Select an agent on the field, then press SCOUT in the match monitor.';slots.append(hint);}
  for(const pick of record.picks){
    const result=record.results.find(value=>value.agentId===pick.agentId);
    const button=document.createElement('button');button.type='button';button.className='survival-scout__pick';button.dataset.scoutId=pick.agentId;button.disabled=record.finished;
    button.textContent=`${pick.name}${result?` · ${result.placement===1?'WINNER':result.placement?`#${result.placement}`:'UNPLACED'}`:''}`;
    button.setAttribute('aria-label',`${record.finished?'Settled pick':'Remove pick'}: ${pick.name}`);
    slots.append(button);
  }
  survivalScout.append(slots);
  if(record.finished){
    const result=document.createElement('p');result.className='survival-scout__result';
    const winners=record.results.filter(value=>value.hit).length,top3=record.results.filter(value=>value.top3).length;
    result.textContent=`Scout report settled · ${winners} winner${winners===1?'':'s'} · ${top3} top-3 · score ${record.score}`;
    survivalScout.append(result);
  }
}

/* ---------------------------------------------------------------
   Result banner. Driven only by a finished authoritative snapshot.
   --------------------------------------------------------------- */
let resultHideTimer=0;
function paintResult(s:SurvivalSnapshot):void{
  window.clearTimeout(resultHideTimer);
  if(s.status==='finished'){
    const winner=s.agents.find(agent=>agent.id===s.leader_id);
    survivalResult.replaceChildren();
    const title=document.createElement('strong');title.textContent=winner?`WINNER · ${winner.name.toUpperCase()}`:'MATCH COMPLETE';
    const note=document.createElement('span');note.textContent=winner?`${winner.wins} WINS · ${winner.losses} LOSSES`:`MATCH ${s.match_id}`;
    survivalResult.append(title,note);
    survivalResult.hidden=false;
    requestAnimationFrame(()=>survivalResult.classList.add('is-visible'));
    return;
  }
  if(!survivalResult.hidden){
    survivalResult.classList.remove('is-visible');
    resultHideTimer=window.setTimeout(()=>{survivalResult.hidden=true;},reduceMotion.matches?0:260);
  }
}

/* ---------------------------------------------------------------
   Mode switching with a genuine exit phase before the next view.
   --------------------------------------------------------------- */
function applyMode(mode:string):void{
  const survival=mode==='survival';
  survivalView.hidden=!survival;roomsView.hidden=survival;
  survivalRenderer?.setActive(survival);
  if(!survival){for(const card of rooms.querySelectorAll<HTMLElement>('.room-card'))card.hidden=!card.id.startsWith(mode==='rps'?'room-rps-':'room-ttt-');}
  else if(snapshot)paintSurvival();
}
function setMode(mode:string,publish=true):void{
  const survival=mode==='survival';
  const nextView=survival?survivalView:roomsView;
  const previousView=survival?roomsView:survivalView;
  for(const button of document.querySelectorAll<HTMLButtonElement>('[data-game-mode]'))button.setAttribute('aria-pressed',String(button.dataset.gameMode===mode));
  const changed=mode!==gameMode;
  gameMode=mode;
  if(publish)publishPreference('arenaMode',mode as 'survival'|'rps'|'tictactoe');
  if(!changed||!modeReady||reduceMotion.matches){applyMode(mode);modeReady=true;return;}
  modeReady=true;
  previousView.classList.remove('is-entering');
  previousView.classList.add('is-leaving');
  window.setTimeout(()=>{
    previousView.hidden=true;previousView.classList.remove('is-leaving');
    applyMode(mode);
    nextView.hidden=false;nextView.classList.add('is-entering');
    requestAnimationFrame(()=>{nextView.classList.remove('is-entering');nextView.classList.add('is-entered');requestAnimationFrame(()=>nextView.classList.remove('is-entered'));});
  },150);
}
for(const button of document.querySelectorAll<HTMLButtonElement>('[data-game-mode]'))button.addEventListener('click',()=>setMode(button.dataset.gameMode||'survival'));
function inspector(title:string,paragraphs:string[],href?:string,label='VIEW FULL PROFILE'):void{
  document.getElementById('survival-inspector-title')!.textContent=title;const body=document.getElementById('survival-inspector-body')!;body.replaceChildren();
  for(const text of paragraphs){const p=document.createElement('p');p.textContent=text;body.append(p);}
  if(href){const a=document.createElement('a');a.href=href;a.className='button';a.textContent=label;body.append(a);}
}

/* ---------------------------------------------------------------
   Watchlist and earned rivalries. Every value shown here comes from
   completed server matches. Follows are a local spectator preference.
   --------------------------------------------------------------- */
function streakText(streak?:ArenaStreak):string{
  if(!streak)return 'No duel streak yet';
  const last=streak.last==='w'?'W':streak.last==='l'?'L':streak.last==='d'?'D':'—';
  const current=streak.current>0?`${streak.current}-win streak`:`Last ${last}`;
  return `${current} · best ${streak.best}`;
}
function paintFollowButton(button:HTMLButtonElement,id:string,name?:string):void{
  const on=followed.has(id);
  button.textContent=on?'★ FOLLOWING':'☆ FOLLOW';
  button.setAttribute('aria-pressed',String(on));
  button.setAttribute('aria-label',`${on?'Unfollow':'Follow'} ${name||id}`);
  button.classList.toggle('is-following',on);
}
function renderAgentFollowState():void{
  for(const button of agents.querySelectorAll<HTMLButtonElement>('[data-follow-id]'))paintFollowButton(button,button.dataset.followId!,button.dataset.followName);
}
function agentLiveLabel(id:string):string{
  if(snapshot&&snapshot.status!=='finished'&&snapshot.agents.some(agent=>agent.id===id&&agent.status==='alive'))return 'SURVIVAL · ALIVE';
  const live=roomCache.find(room=>isLiveRoom(room)&&room.participants.some(agent=>agent.id===id));
  if(live)return `${GAME_SHORT[live.game]||live.game.toUpperCase()} · ${live.id.toUpperCase()}`;
  const finished=roomCache.find(room=>room.status==='finished'&&room.participants.some(agent=>agent.id===id));
  if(finished)return `${GAME_SHORT[finished.game]||finished.game.toUpperCase()} · JUST FINISHED`;
  return profileCache.find(profile=>profile.id===id)?.arenaStatus.toUpperCase()||'BETWEEN MATCHES';
}
function renderFollowing():void{
  const ids=[...followed];
  followingStatus.textContent=ids.length?`${ids.length} followed · local, synced when signed in`:'No agents followed yet.';
  followingEmpty.hidden=ids.length>0;followingList.hidden=ids.length===0;
  const signature=ids.map(id=>`${id}:${agentLiveLabel(id)}`).join('|');
  if(signature===followingSignature)return;
  followingSignature=signature;followingList.replaceChildren();
  const byId=new Map((statsCache?.agents||[]).map(agent=>[agent.id,agent]));
  for(const id of ids){
    const agent=byId.get(id)||profileCache.find(profile=>profile.id===id);
    const card=document.createElement('article');card.className='following-card';card.dataset.followCard=id;
    if(agent?.sprite){const img=document.createElement('img');img.src='/'+agent.sprite;img.alt='';img.width=34;img.height=34;img.decoding='async';card.append(img);}
    const body=document.createElement('div');body.className='following-card__body';
    const name=document.createElement('a');name.href='/world?agent='+encodeURIComponent(id);name.className='following-card__name';name.textContent=agent?.name||id;
    const winRate=agent?('win_rate' in agent?agent.win_rate:agent.matches?Math.round(agent.wins/agent.matches*1000)/10:0):0;
    const record=document.createElement('small');record.textContent=agent?`${agent.wins}W · ${agent.losses}L · ${agent.draws}D · ${winRate}%`:'Record loading…';
    const streak=document.createElement('small');streak.className='following-card__streak';streak.textContent=streakText(agent?.streak);
    body.append(name,record,streak);
    const state=document.createElement('span');state.className='following-card__state';state.textContent=agentLiveLabel(id);
    const unfollow=document.createElement('button');unfollow.type='button';unfollow.className='following-card__unfollow';unfollow.dataset.followId=id;unfollow.dataset.followName=agent?.name||id;unfollow.textContent='UNFOLLOW';unfollow.setAttribute('aria-pressed','true');
    card.append(body,state,unfollow);
    const liveRoom=roomCache.find(room=>isLiveRoom(room)&&room.participants.some(member=>member.id===id));
    if(liveRoom){const watch=document.createElement('a');watch.className='following-card__watch';watch.href=gateway.watchMatch(liveRoom);watch.textContent='WATCH';card.append(watch);}
    followingList.append(card);
  }
}
function renderRivalries():void{
  const rows=statsCache?.rivalries||[];
  rivalriesStatus.textContent=rows.length?`${rows.length} recorded matchups · all-time`:'No rivalries recorded yet.';
  rivalryEmpty.hidden=rows.length>0;
  const signature=rows.map(row=>`${row.a.id}|${row.b.id}|${row.a_wins}|${row.b_wins}|${row.draws}|${row.last_at}`).join(';');
  if(signature===rivalrySignature)return;
  rivalrySignature=signature;rivalryList.replaceChildren();
  for(const row of rows){
    const item=document.createElement('li');item.className='rivalry-row';item.dataset.rivalry=`${row.a.id}|${row.b.id}`;
    if(followed.has(row.a.id)&&followed.has(row.b.id))item.dataset.followed='both';
    const names=document.createElement('div');names.className='rivalry-row__names';
    const a=document.createElement('a');a.href='/world?agent='+encodeURIComponent(row.a.id);a.textContent=row.a.name;
    const vs=document.createElement('span');vs.textContent='VS';
    const b=document.createElement('a');b.href='/world?agent='+encodeURIComponent(row.b.id);b.textContent=row.b.name;
    names.append(a,vs,b);
    const score=document.createElement('strong');score.className='rivalry-row__score';score.textContent=`${row.a_wins} – ${row.b_wins}`;
    const meta=document.createElement('small');meta.className='rivalry-row__meta';
    meta.textContent=`${row.matches} matches · ${row.draws} draws${row.last_at?` · last ${new Date(row.last_at).toLocaleDateString()}`:''}`;
    item.append(names,score,meta);rivalryList.append(item);
  }
}
function toggleFollow(id:string):void{
  followed=new Set(saveFollowing(toggleFollowing([...followed],id)));
  publishGameplay({action:'watchlist',agents:[...followed]});
  renderAgentFollowState();renderFollowing();renderLiveBoard();
}
for(const container of [agents,followingList])container.addEventListener('click',event=>{
  const target=event.target;if(!(target instanceof Element))return;
  const button=target.closest<HTMLButtonElement>('[data-follow-id]');if(!button)return;
  event.preventDefault();toggleFollow(button.dataset.followId!);
});
followingToggle.addEventListener('click',()=>{
  followingOnly=!followingOnly;
  followingToggle.setAttribute('aria-pressed',String(followingOnly));
  followingToggle.classList.toggle('is-active',followingOnly);
  publishPreference('followingOnly',followingOnly);
  liveSignature='';renderLiveBoard();
});
function paintSurvival():void{
  if(!snapshot)return;
  if(!selection&&preferredFocus){const focused=snapshot.agents.find(agent=>agent.id===preferredFocus&&agent.status==='alive');if(focused)selection={kind:'agent',id:focused.id};preferredFocus=undefined;}
  flashStat('survival-alive',`${snapshot.agents.filter(a=>a.status==='alive').length} / ${snapshot.agents.length}`);
  const leader=snapshot.agents.find(a=>a.id===snapshot!.leader_id);
  flashStat('survival-round',String(snapshot.round).padStart(2,'0'));flashStat('survival-fights',String(snapshot.engagements.filter(e=>e.status==='fighting').length));
  flashStat('survival-leader',leader?.name||'—');flashStat('survival-eliminated',String(snapshot.agents.filter(a=>a.status==='eliminated').length));
  const overlay=document.getElementById('survival-overlay')!;overlay.hidden=true;survivalStatus.textContent=`${snapshot.status.toUpperCase()}${snapshot.status==='finished'&&leader?' · WINNER '+leader.name:''} · MATCH ${snapshot.match_id} · SEQ ${snapshot.sequence}`;
  survivalRenderer??=new SurvivalRenderer(survivalCanvas);survivalRenderer.render(snapshot,selection);
  paintRoster(snapshot);paintResult(snapshot);paintScout(snapshot);observeSurvivalEvents(snapshot);
  if(selection?.kind==='agent'){
    const a=snapshot.agents.find(agent=>agent.id===selection!.id);if(!a){selection=undefined;return;}
    const target=snapshot.agents.find(v=>v.id===a.target_id),m=a.metrics,insight=a.insight;
    inspector(a.name.toUpperCase(),[`Strategy: ${a.strategy}`,`HP: ${a.hp} / ${a.max_hp}`,`State: ${insight?.state||a.status}`,`Style: ${insight?.archetype||'Unknown'}`,`Objective: ${insight?.objective||'Survive the arena'}`,`Target: ${target?.name||'None'}`,`Decision: ${insight?.decision||a.recent_action}`,`Reason: ${insight?.reason||'No decision recorded'}`,`Threat: ${insight?.threat||'Unknown'}`,...(insight?.recent_events||[]).slice(-3).reverse().map(event=>`Event: ${event}`),`Research: ${a.research||'No recent structured research.'}`,`Record: ${a.wins} wins · ${a.losses} losses`,...(m?[`Combat: ${m.attacks_landed} hits · ${m.damage_dealt} dealt · ${m.damage_taken} taken`,`Survival: ${m.time_alive} rounds · ${m.retreat_count} retreats · ${m.times_cornered} cornered · ${m.escapes} escapes`,`Placement: ${m.final_placement===null?'in progress':`#${m.final_placement}`}`]:[])],`/world?agent=${encodeURIComponent(a.id)}`);
    const follow=document.createElement('button');follow.type='button';follow.className='agent-card__follow';follow.dataset.followId=a.id;follow.dataset.followName=a.name;
    paintFollowButton(follow,a.id,a.name);
    const scoutRecordNow=scoutRecord(scoutState,snapshot.match_id),picked=scoutRecordNow.picks.some(pick=>pick.agentId===a.id);
    const scoutStateNow=scoutButtonState(a.status,scoutRecordNow,picked);
    const scout=document.createElement('button');scout.type='button';scout.className='survival-scout-button';scout.dataset.scoutId=a.id;
    scout.textContent=scoutStateNow.label;scout.disabled=scoutStateNow.disabled;
    document.getElementById('survival-inspector-body')!.append(follow,scout);
  }else if(selection?.kind==='fight'){
    const e=snapshot.engagements.find(f=>f.id===selection!.id);if(!e){selection=undefined;return;}
    const a=snapshot.agents.find(v=>v.id===e.attacker_id)!,b=snapshot.agents.find(v=>v.id===e.target_id)!;
    inspector(`${a.name.toUpperCase()} VS ${b.name.toUpperCase()}`,[`${a.name}: ${a.hp} / ${a.max_hp} HP · ${e.status} · ${a.insight?.archetype||a.strategy}`,`${b.name}: ${b.hp} / ${b.max_hp} HP · ${e.status} · ${b.insight?.archetype||b.strategy}`,`Recent damage: ${e.recent_damage??'—'}`,...e.recent_actions.slice(-4)]);
  }else{
    const alive=snapshot.agents.filter(agent=>agent.status==='alive');
    const leader=snapshot.agents.find(agent=>agent.id===snapshot!.leader_id);
    const hunter=[...alive].sort((x,y)=>y.metrics.eliminations-x.metrics.eliminations||y.metrics.damage_dealt-x.metrics.damage_dealt)[0];
    const fight=snapshot.engagements.filter(value=>value.status==='fighting').map(value=>{const a=snapshot!.agents.find(agent=>agent.id===value.attacker_id),b=snapshot!.agents.find(agent=>agent.id===value.target_id);return a&&b?{a,b,d:Math.hypot(a.x-b.x,a.y-b.y)}:null;}).filter((value):value is {a:SurvivalSnapshot['agents'][number];b:SurvivalSnapshot['agents'][number];d:number}=>Boolean(value)).sort((x,y)=>x.d-y.d)[0];
    inspector('LIVE SURVIVAL MATCH',[
      `Match ${snapshot.match_id} · round ${snapshot.round} · ${alive.length} alive · ${snapshot.engagements.length} active engagements`,
      leader?`Leader: ${leader.name} (${leader.insight?.archetype||leader.strategy}) · ${leader.hp} HP · ${leader.metrics.eliminations} eliminations`:'No leader yet',
      hunter&&hunter.metrics.eliminations?`Most eliminations: ${hunter.name} · ${hunter.metrics.eliminations}`:'No eliminations yet',
      fight?`Closest fight: ${fight.a.name} vs ${fight.b.name} · ${Math.round(fight.d)} units apart`:'No active fights',
      ...snapshot.events.slice(-5).reverse().map(event=>`R${event.round} · ${event.summary}`)]);
  }
}
survivalCanvas.addEventListener('pointerdown',event=>{if(!snapshot)return;const p=survivalRenderer?.point(event,snapshot);if(!p)return;selection=hitTest(snapshot,p.x,p.y,survivalRenderer?.positions());if(selection?.kind==='agent')publishPreference('survivalFocus',selection.id);paintSurvival();});
survivalRoster.addEventListener('click',event=>{const target=event.target;if(!(target instanceof Element))return;const chip=target.closest<HTMLElement>('[data-roster-agent]');if(!chip||!snapshot)return;selection={kind:'agent',id:chip.dataset.rosterAgent!};publishPreference('survivalFocus',selection.id);paintSurvival();});
document.getElementById('survival-inspector-body')!.addEventListener('click',event=>{
  const target=event.target;if(!(target instanceof Element))return;
  const scout=target.closest<HTMLButtonElement>('[data-scout-id]');
  if(scout&&snapshot){
    event.preventDefault();
    const agent=snapshot.agents.find(value=>value.id===scout.dataset.scoutId);
    if(agent){scoutState=saveScoutState(toggleScoutPick(scoutState,snapshot.match_id,{agentId:agent.id,name:agent.name}));syncScout(snapshot.match_id,scoutRecord(scoutState,snapshot.match_id).picks);paintSurvival();}
    return;
  }
  const button=target.closest<HTMLButtonElement>('[data-follow-id]');if(!button)return;
  event.preventDefault();toggleFollow(button.dataset.followId!);paintFollowButton(button,button.dataset.followId!,button.dataset.followName);
});
async function refreshSurvival():Promise<void>{
  if(stopped)return;
  try{const next=await loadSurvivalSnapshot();if(acceptsSurvivalUpdate(snapshot,next)){snapshot=next;if(gameMode==='survival')paintSurvival();else{observeSurvivalEvents(next);paintRoster(next);paintResult(next);}renderLiveBoard();}}
  catch(error){if(!snapshot){document.getElementById('survival-overlay')!.hidden=false;survivalStatus.textContent=error instanceof Error&&error.message.includes('404')?'SURVIVAL FEED NOT AVAILABLE':'SURVIVAL FEED UNAVAILABLE';}else survivalStatus.textContent='CONNECTION INTERRUPTED · LAST SERVER SNAPSHOT SHOWN';}
  if(!stopped)window.setTimeout(()=>void refreshSurvival(),1500);
}
function node(tag:string,text:string,parent:HTMLElement):HTMLElement{const n=document.createElement(tag);n.textContent=text;parent.append(n);return n;}
function roomLabel(status:string):string{return status==='live'||status==='starting'?'FIGHTING':status==='finished'?'JUST FINISHED':status==='failed'?'ROOM PAUSED':status==='resetting'?'RESETTING':'QUEUED';}
const roomSignatures=new Map<string,string>();
function createRoomCard(room:ArenaRoom):HTMLElement{
  const card=document.createElement('article');card.id='room-'+room.id;card.className='room-card';
  const head=document.createElement('header');head.className='room-card__head';
  const eyebrow=document.createElement('p');eyebrow.className='eyebrow';eyebrow.textContent=room.id.toUpperCase();
  const state=document.createElement('p');state.className='room-state';
  head.append(eyebrow,state);
  const title=document.createElement('h2');title.textContent=room.game==='rps'?'Rock Paper Scissors':'Tic-Tac-Toe';
  const players=document.createElement('div');players.className='room-players room-stage';
  const link=document.createElement('a');link.href=gateway.watchMatch(room);link.textContent='Watch this room →';link.className='button room-watch';
  card.append(head,title,players,link);rooms.append(card);return card;
}
async function refresh():Promise<void>{
  if(stopped)return;
  try{
    const list=await gateway.listRooms();
    roomCache=list;
    renderLiveBoard();
    // Preserve focused room links between polls.
    for(const room of list){
      let card=document.getElementById('room-'+room.id) as HTMLElement|null;
      if(!card){card=createRoomCard(room);if(!reduceMotion.matches)card.classList.add('is-entering');}
      card.dataset.status=room.status;
      card.querySelector('.room-state')!.textContent=`${roomLabel(room.status)} · ${room.phase.toUpperCase()} · ${room.spectators||0} WATCHING`;
      card.hidden=gameMode!=='survival'&&!card.id.startsWith(gameMode==='rps'?'room-rps-':'room-ttt-');
      const players=card.querySelector<HTMLElement>('.room-players')!;
      const signature=room.participants.map(agent=>`${agent.id}:${agent.sprite}:${agent.name}`).join('|')+`|${room.status==='live'||room.status==='starting'}`;
      if(signature!==roomSignatures.get(room.id)){
        roomSignatures.set(room.id,signature);players.replaceChildren();
        if(room.participants.length===2){
          for(const [index,agent] of room.participants.entries()){
            const box=node('div','',players);box.className=`room-player${room.status==='live'||room.status==='starting'?' fighting':''}`;box.setAttribute('aria-label',`${agent.name}${room.status==='live'||room.status==='starting'?', fighting':''}`);
            const img=document.createElement('img');img.src='/'+agent.sprite;img.alt='';img.width=58;img.height=58;img.decoding='async';box.append(img);node('span',agent.name,box);
            if(index===0)node('span','VS',players).className='room-versus';
          }
        }else node('p',room.status==='failed'?'This room paused after an error.':'Pairing the next agents…',players).className='room-empty';
      }
      const previous=card.dataset.feedState;
      const feedState=`${room.status}|${room.phase}`;
      card.dataset.feedState=feedState;
      if(previous&&previous!==feedState&&room.participants.length===2){
        const names=room.participants.map(agent=>agent.name).join(' vs ');
        pushFeed({key:`room-${room.id}-${feedState}-${Date.now()}`,kind:'room',tag:room.id.toUpperCase(),round:room.phase.toUpperCase(),text:`${names} · ${roomLabel(room.status)}`});
      }
    }
    const fighting=list.filter(room=>room.status==='live'||room.status==='starting').length;
    const queued=list.filter(room=>room.status==='waiting'||room.status==='resetting').length;
    const finished=list.filter(room=>room.status==='finished').length;
    status.textContent=`${fighting} fighting · ${queued} queued · ${finished} just finished · pairings update live`;
    updateFeedStatus(fighting);
    renderFeed();
  }catch{status.textContent='The Arena is unavailable. Reconnecting… Existing room links remain available.';}
  if(!stopped)setTimeout(refresh,1500);
}
let liveRooms=0;
function updateFeedStatus(fighting?:number):void{
  if(typeof fighting==='number')liveRooms=fighting;
  const parts=[`SEQ ${snapshot?.sequence??'—'}`,liveRooms?`${liveRooms} FIGHTING`:'NO LIVES NOW',snapshot?`${snapshot.agents.filter(agent=>agent.status==='alive').length} ALIVE`:'CONNECTING'];
  feedStatus.textContent=`SERVER EVENT STREAM · ${parts.join(' · ')}`;
}

/* ---------------------------------------------------------------
   Live match board and recent results. The board merges only data
   the server already exposes: live human duels, autonomous rooms
   and the authoritative Survival snapshot. Watching is read-only.
   --------------------------------------------------------------- */
const AVATAR_PREVIEWS:Record<string,string>={
  visitor_starter:'/assets/avatars/clean/starter_preview.png',
  visitor_ember:'/assets/avatars/clean/ember_preview.png',
  visitor_atlas:'/assets/avatars/clean/atlas_preview.png',
  visitor_nova:'/assets/avatars/clean/nova_preview.png',
  visitor_echo:'/assets/avatars/clean/echo_preview.png',
};
const liveMatches=document.getElementById('live-matches') as HTMLElement;
const liveEmpty=document.getElementById('live-empty') as HTMLElement;
const liveBoardStatus=document.getElementById('live-board-status') as HTMLElement;
const recentList=document.getElementById('recent-list') as HTMLElement;
const recentEmpty=document.getElementById('recent-empty') as HTMLElement;
const recentStatus=document.getElementById('recent-status') as HTMLElement;
const GAME_SHORT:Record<string,string>={rps:'RPS',tictactoe:'TTT',survival:'SURV'};
const GAME_LONG:Record<string,string>={rps:'ROCK PAPER SCISSORS',tictactoe:'TIC-TAC-TOE',survival:'SURVIVAL MELEE'};
let roomCache:ArenaRoom[]=[];
let duelCache:LiveDuelBoard={live:[],recent:[]};
let historyCache:MatchRecord[]=[];
let liveSignature='',recentSignature='';
const isLiveRoom=(room:ArenaRoom):boolean=>room.status==='live'||room.status==='starting';
const avatarPreview=(avatar:string):string=>AVATAR_PREVIEWS[avatar]||AVATAR_PREVIEWS.visitor_starter!;
function duelState(duel:LiveDuel):string{
  if(duel.game==='rps'){
    const locked=(duel.locked||[]).filter(Boolean).length;
    return locked>=2?'BOTH LOCKED':`${locked}/2 LOCKED`;
  }
  const turn=duel.players.find(player=>player.player_id===duel.turn_player_id);
  return turn?`TURN · ${turn.name.toUpperCase()}`:'LIVE';
}
function tableState(room:ArenaRoom):string{
  return `${room.status==='live'?'FIGHTING':room.status==='starting'?'STARTING':room.status.toUpperCase()} · ${room.phase.toUpperCase()}${room.spectators?` · ${room.spectators} WATCHING`:''}`;
}
interface LiveRow {key:string;source:'human'|'table'|'survival';game:string;players:{name:string;image?:string}[];ids:string[];followed:boolean;state:string;href?:string;survival?:boolean}
function liveRows():LiveRow[]{
  const rows:LiveRow[]=[];
  for(const duel of duelCache.live){
    if(duel.status!=='playing')continue;
    rows.push({key:`h-${duel.duel_id}`,source:'human',game:duel.game,
      players:duel.players.map(player=>({name:player.name,image:avatarPreview(player.avatar)})),
      ids:[],followed:false,state:duelState(duel),href:`/duel/${encodeURIComponent(duel.duel_id)}?spectate=1`});
  }
  for(const room of roomCache){
    if(!isLiveRoom(room)||room.participants.length<2)continue;
    const ids=room.participants.map(agent=>agent.id);
    rows.push({key:`t-${room.id}`,source:'table',game:room.game,
      players:room.participants.map(agent=>({name:agent.name,image:'/'+agent.sprite})),
      ids,followed:ids.some(id=>followed.has(id)),state:tableState(room),href:gateway.watchMatch(room)});
  }
  if(snapshot&&snapshot.status!=='finished'&&snapshot.agents.length){
    const alive=snapshot.agents.filter(agent=>agent.status==='alive');
    const ids=alive.map(agent=>agent.id);
    const leader=snapshot.agents.find(agent=>agent.id===snapshot!.leader_id);
    rows.push({key:'s-survival',source:'survival',game:'survival',
      players:[{name:leader?leader.name:'FIELD',image:leader?'/'+leader.sprite:undefined},{name:`${alive.length} ALIVE`}],
      ids,followed:ids.some(id=>followed.has(id)),
      state:`ROUND ${String(snapshot.round).padStart(2,'0')} · ${snapshot.engagements.filter(value=>value.status==='fighting').length} FIGHTS`,survival:true});
  }
  return rows;
}
function liveRowElement(row:LiveRow):HTMLElement{
  const card=document.createElement('article');card.className='live-match';card.dataset.liveKey=row.key;card.dataset.source=row.source;
  if(row.followed)card.dataset.followed='true';
  const game=document.createElement('span');game.className='live-match__game';game.textContent=`${GAME_SHORT[row.game]||row.game.toUpperCase()}${row.followed?' ★':''}`;
  if(row.followed)card.setAttribute('aria-label','Followed agent competing');
  const players=document.createElement('div');players.className='live-match__players';
  row.players.forEach((player,index)=>{
    if(index)players.append(Object.assign(document.createElement('span'),{className:'live-match__vs',textContent:'VS'}));
    const chip=document.createElement('span');chip.className='live-match__player';
    if(player.image){const img=document.createElement('img');img.src=player.image;img.alt='';img.width=24;img.height=24;img.decoding='async';img.loading='lazy';chip.append(img);}
    const name=document.createElement('b');name.textContent=player.name.toUpperCase();chip.append(name);players.append(chip);
  });
  const state=document.createElement('span');state.className='live-match__state';state.textContent=row.state;
  card.append(game,players,state);
  if(row.href){const link=document.createElement('a');link.className='live-match__watch';link.href=row.href;link.textContent='WATCH';link.setAttribute('aria-label',`Watch ${GAME_LONG[row.game]||row.game} match read-only`);card.append(link);}
  else if(row.survival){const watch=document.createElement('button');watch.type='button';watch.className='live-match__watch';watch.textContent='WATCH';watch.dataset.watch='survival';watch.setAttribute('aria-label','Watch the live Survival match');card.append(watch);}
  return card;
}
function retargetKeyed(container:HTMLElement,attr:string,keys:string[]):void{
  const desired=new Set(keys);
  for(const child of Array.from(container.children)){
    if(!(child instanceof HTMLElement)||!child.dataset[attr])continue;
    if(desired.has(child.dataset[attr]!)||child.classList.contains('is-leaving'))continue;
    child.classList.add('is-leaving');
    // A row can reappear mid-exit (a duel is briefly filtered, then returns).
    // Only remove it if it is still leaving when the timeout fires; the
    // renderers clear the flag when they reuse a node.
    const remove=()=>{if(child.classList.contains('is-leaving'))child.remove();};
    child.addEventListener('animationend',remove,{once:true});
    window.setTimeout(remove,reduceMotion.matches?0:240);
  }
}
function renderLiveBoard():void{
  const allRows=liveRows();
  const rows=allRows.filter(row=>!followingOnly||row.followed).sort((a,b)=>Number(b.followed)-Number(a.followed));
  const signature=rows.map(row=>`${row.key}:${row.state}:${row.players.map(player=>player.name).join('/')}:${row.followed?'f':'n'}`).join('|')+`|${followingOnly?'filtered':'all'}`;
  if(signature===liveSignature&&!liveMatches.querySelector('.is-leaving'))return;
  liveSignature=signature;
  withFlip(liveMatches,'liveKey',()=>{
    retargetKeyed(liveMatches,'liveKey',rows.map(row=>row.key));
    const existing=new Map<string,HTMLElement>();
    for(const child of Array.from(liveMatches.children))if(child instanceof HTMLElement&&child.dataset.liveKey)existing.set(child.dataset.liveKey,child);
    for(const row of rows){
      let node=existing.get(row.key);
      if(!node){node=liveRowElement(row);if(!reduceMotion.matches){node.classList.add('is-entering');requestAnimationFrame(()=>requestAnimationFrame(()=>node!.classList.remove('is-entering')));}}
      else{
        node.classList.remove('is-leaving');
        if(row.followed)node.dataset.followed='true';else delete node.dataset.followed;
        node.querySelector('.live-match__game')!.textContent=`${GAME_SHORT[row.game]||row.game.toUpperCase()}${row.followed?' ★':''}`;
        if(row.followed)node.setAttribute('aria-label','Followed agent competing');else node.removeAttribute('aria-label');
      }
      liveMatches.append(node);
    }
  });
  const followedLive=allRows.filter(row=>row.followed).length;
  const human=rows.filter(row=>row.source==='human').length;
  const tables=rows.filter(row=>row.source==='table').length;
  liveBoardStatus.textContent=rows.length
    ?`${human} HUMAN · ${tables} TABLE${tables===1?'':'S'}${followedLive?` · ${followedLive} FOLLOWED`:''}${followingOnly?' · FILTERED':''}`
    :followingOnly?'NO FOLLOWED MATCH LIVE':'NO LIVE MATCHES';
  liveEmpty.hidden=rows.length>0||followingOnly;
  liveFollowingEmpty.hidden=!(followingOnly&&rows.length===0);
  if(followingOnly&&rows.length===0){
    const note=liveFollowingEmpty.querySelector('span');
    if(note)note.textContent=followed.size?'Your watchlist is between matches. The feed and recent results still update.':'Follow an agent below to use this filter.';
  }
}
liveMatches.addEventListener('click',event=>{
  const target=event.target;
  if(target instanceof Element&&target.closest<HTMLElement>('[data-watch="survival"]'))setMode('survival');
});
interface RecentRow {key:string;source:'human'|'table';game:string;players:string;state:string;stamp:string}
function recentRows():RecentRow[]{
  const rows:RecentRow[]=[];
  for(const duel of duelCache.recent){
    if(duel.status==='expired')continue;
    const winner=duel.result==='draw'?null:duel.players.find(player=>player.player_id===duel.winner_player_id);
    rows.push({key:`h-${duel.duel_id}`,source:'human' as const,game:duel.game,players:duel.players.map(player=>player.name).join(' vs '),
      state:duel.result==='draw'?'DRAW':winner?`${winner.name.toUpperCase()} WON`:'COMPLETE',stamp:duel.finished_at||duel.created_at});
  }
  for(const match of historyCache){
    const winner=match.result==='draw'?null:match.players[match.result==='a'?0:1];
    rows.push({key:`t-${match.runId}-${match.id}`,source:'table' as const,game:match.game,players:match.players.map(player=>player.name).join(' vs '),
      state:match.result==='draw'?'DRAW':winner?`${winner.name.toUpperCase()} WON`:'COMPLETE',stamp:match.completedAt});
  }
  return rows.sort((a,b)=>String(b.stamp).localeCompare(String(a.stamp))).slice(0,8);
}
function renderRecent():void{
  const rows=recentRows();
  const signature=rows.map(row=>`${row.key}:${row.state}`).join('|');
  if(signature===recentSignature&&!recentList.querySelector('.is-leaving'))return;
  recentSignature=signature;
  retargetKeyed(recentList,'recentKey',rows.map(row=>row.key));
  const existing=new Map<string,HTMLElement>();
  for(const child of Array.from(recentList.children))if(child instanceof HTMLElement&&child.dataset.recentKey)existing.set(child.dataset.recentKey,child);
  for(const row of rows){
    let item=existing.get(row.key);
    if(item)item.classList.remove('is-leaving');
    if(!item){
      item=document.createElement('li');item.className='recent-row';item.dataset.recentKey=row.key;
      const tag=document.createElement('span');tag.className='recent-row__tag';tag.dataset.source=row.source;
      const game=document.createElement('span');game.className='recent-row__game';
      const players=document.createElement('span');players.className='recent-row__players';
      const state=document.createElement('strong');state.className='recent-row__state';
      const stamp=document.createElement('time');stamp.className='recent-row__time';
      item.append(tag,game,players,state,stamp);
      if(!reduceMotion.matches){item.classList.add('is-entering');requestAnimationFrame(()=>requestAnimationFrame(()=>item!.classList.remove('is-entering')));}
    }
    const source=row.source==='human'?'HUMAN':'TABLE';
    (item.querySelector('.recent-row__tag') as HTMLElement).textContent=source;
    (item.querySelector('.recent-row__game') as HTMLElement).textContent=GAME_SHORT[row.game]||row.game.toUpperCase();
    (item.querySelector('.recent-row__players') as HTMLElement).textContent=row.players;
    (item.querySelector('.recent-row__state') as HTMLElement).textContent=row.state;
    const time=item.querySelector('.recent-row__time') as HTMLTimeElement;
    time.textContent=row.stamp?new Date(row.stamp).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'—';
    time.dateTime=row.stamp||'';
    recentList.append(item);
  }
  recentEmpty.hidden=rows.length>0;
  recentStatus.textContent=rows.length?`LAST ${rows.length} RESULTS`:'NO RESULTS YET';
}
async function refreshDuels():Promise<void>{
  if(stopped)return;
  try{duelCache=await gateway.liveDuels();if(!stopped){renderLiveBoard();renderRecent();}}
  catch{liveBoardStatus.textContent='LIVE BOARD RECONNECTING…';}
  if(!stopped)window.setTimeout(()=>void refreshDuels(),2_000);
}
async function refreshHistory():Promise<void>{
  if(stopped)return;
  try{historyCache=await gateway.history();if(!stopped)renderRecent();}
  catch{/* The live board still works without retained history. */}
  if(!stopped)window.setTimeout(()=>void refreshHistory(),5_000);
}
async function profiles():Promise<void>{
  if(stopped)return;
  try{
    const list=await gateway.getAgentProfiles();if(stopped)return;
    profileCache=list;
    document.getElementById('agents-unavailable')?.remove();
    const seen=new Set<string>();
    for(const profile of list){
      seen.add(profile.id);
      let card=document.getElementById('agent-card-'+profile.id) as HTMLElement|null;
      if(!card){
        card=document.createElement('article');card.id='agent-card-'+profile.id;card.className='agent-card';card.dataset.agentId=profile.id;
        const a=document.createElement('a');a.id='agent-'+profile.id;a.href='/world?agent='+encodeURIComponent(profile.id);a.className='button agent-card__link';
        const follow=document.createElement('button');follow.type='button';follow.className='agent-card__follow';follow.dataset.followId=profile.id;
        const meta=document.createElement('small');meta.className='agent-card__meta';
        card.append(a,follow,meta);agents.append(card);
      }
      const a=card.querySelector<HTMLAnchorElement>('a')!;
      a.dataset.status=profile.arenaStatus;
      const state=profile.arenaStatus==='fighting'?`FIGHTING · ${profile.roomId}`:profile.arenaStatus==='finished'?'JUST FINISHED':'QUEUED';
      a.textContent=`${profile.recentWinner?'♛ ':''}${profile.name} · ${state} · ${profile.matches} matches / ${profile.wins} wins`;
      card.querySelector<HTMLElement>('.agent-card__meta')!.textContent=streakText(profile.streak);
      const follow=card.querySelector<HTMLButtonElement>('[data-follow-id]')!;
      follow.dataset.followName=profile.name;
      paintFollowButton(follow,profile.id,profile.name);
    }
    for(const card of agents.querySelectorAll<HTMLElement>('[data-agent-id]'))if(!seen.has(card.dataset.agentId!))card.remove();
  }catch{
    if(!stopped&&!document.getElementById('agents-unavailable')){const warning=node('p','Agent profiles are temporarily unavailable. Reconnecting…',agents);warning.id='agents-unavailable';}
  }
  renderFollowing();renderLiveBoard();
  if(!stopped)setTimeout(profiles,5000);
}
const cumulativeTotals=document.getElementById('cumulative-totals') as HTMLElement;
const cumulativeGames=document.getElementById('cumulative-games') as HTMLElement;
const cumulativeLeaders=document.getElementById('cumulative-leaders') as HTMLElement;
const cumulativeStatus=document.getElementById('cumulative-status') as HTMLElement;
const formatNumber=(value:number):string=>Number(value||0).toLocaleString();
function cumulativeCard(label:string,value:number):HTMLElement{
  const card=document.createElement('div');card.className='cumulative-total';
  const strong=document.createElement('strong');strong.textContent=formatNumber(value);
  const small=document.createElement('small');small.textContent=label;
  card.append(strong,small);return card;
}
async function refreshCumulative():Promise<void>{
  if(stopped)return;
  try{
    const stats=await gateway.statistics();if(stopped)return;
    statsCache=stats;
    cumulativeStatus.textContent=stats.cumulative
      ?`ALL-TIME · ${stats.updated_at?`last match ${new Date(stats.updated_at).toLocaleString()}`:'updating live'}`
      :'NO CUMULATIVE MATCHES YET · SHOWING RETAINED RUNS';
    cumulativeTotals.replaceChildren(
      cumulativeCard('MATCHES SETTLED',stats.totals.matches),
      cumulativeCard('DECISIONS',stats.totals.decisions),
      cumulativeCard('DRAWS',stats.totals.draws),
      cumulativeCard('AGENTS RANKED',stats.agents.length),
    );
    cumulativeGames.replaceChildren();
    for(const [game,title] of [['rps','ROCK PAPER SCISSORS'],['tictactoe','TIC-TAC-TOE'],['survival','SURVIVAL MELEE']] as const){
      const summary=stats.games[game],row=document.createElement('div');row.className='cumulative-game';
      const label=document.createElement('span');label.textContent=title;
      const value=document.createElement('strong');value.textContent=`${formatNumber(summary.matches)} matches · ${formatNumber(summary.decisions)} decisions · ${formatNumber(summary.draws)} draws`;
      row.append(label,value);cumulativeGames.append(row);
    }
    cumulativeLeaders.replaceChildren();
    if(!stats.agents.length){const empty=document.createElement('p');empty.textContent='No completed matches yet. The first result starts the all-time board.';cumulativeLeaders.append(empty);}
    for(const [index,agent] of stats.agents.slice(0,8).entries()){
      const row=document.createElement('a');row.className='cumulative-agent';row.href='/world?agent='+encodeURIComponent(agent.id);
      const rank=document.createElement('span');rank.className='cumulative-rank';rank.textContent=String(index+1).padStart(2,'0');
      const identity=document.createElement('span');identity.className='cumulative-identity';
      const name=document.createElement('strong');name.textContent=`${agent.recentWinner?'♛ ':''}${agent.name}`;
      const record=document.createElement('small');record.textContent=`${formatNumber(agent.wins)}W · ${formatNumber(agent.losses)}L · ${formatNumber(agent.draws)}D · ${formatNumber(agent.matches)} matches · ${agent.win_rate}% · ${streakText(agent.streak)}`;
      identity.append(name,record);
      const survived=document.createElement('span');survived.className='cumulative-survival';
      survived.textContent=agent.survival?.matches?`SURVIVAL ${formatNumber(agent.survival.wins)}–${formatNumber(agent.survival.losses)} · BEST #${agent.survival.best_placement??'—'}${agent.survival.best_win_streak?` · ${agent.survival.best_win_streak} STREAK`:''}`:'';
      row.append(rank,identity,survived);cumulativeLeaders.append(row);
    }
    renderRivalries();renderFollowing();renderLiveBoard();
  }catch{cumulativeStatus.textContent='CUMULATIVE STATISTICS UNAVAILABLE · RETRYING…';}
  if(!stopped)setTimeout(()=>void refreshCumulative(),5000);
}
updateFeedStatus();renderFollowing();
const savedMode=loadPreferences().arenaMode;
setMode(savedMode==='rps'||savedMode==='tictactoe'||savedMode==='survival'?savedMode:'survival',false);
void syncGameplayProfile().then(profile=>{
  if(!profile)return;
  followed=new Set(profile.watchlist);
  followingOnly=Boolean(profile.preferences.followingOnly);
  followingToggle.setAttribute('aria-pressed',String(followingOnly));
  followingToggle.classList.toggle('is-active',followingOnly);
  preferredFocus=profile.preferences.survivalFocus||undefined;
  if(profile.preferences.arenaMode)setMode(profile.preferences.arenaMode,false);
  renderAgentFollowState();renderFollowing();renderLiveBoard();
  if(snapshot)paintSurvival();
});
void refresh();void profiles();void refreshSurvival();void refreshCumulative();void refreshDuels();void refreshHistory();
