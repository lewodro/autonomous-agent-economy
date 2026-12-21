import {createHmac} from 'node:crypto';
import {appearanceEqual,sanitizeAppearance as sanitizeAvatarAppearance} from './avatar-appearance.js';
import {QUICK_CHAT_COOLDOWN_MS,QUICK_CHAT_PHRASES,QUICK_CHAT_RADIUS} from './quick-chat.js';

const IDENTIFIER=/^[a-zA-Z0-9_-]{1,64}$/;
const VISITOR_ID=/^[a-f0-9-]{36}$/;
const DIRECTIONS=new Set(['up','down','left','right']);
const ANIMATIONS=new Set(['idle','walk']);
/**
 * The client walks at 150 px/s. The server accepts movement at that same
 * sustained rate, but keeps a bounded credit of unspent movement so a burst of
 * queued updates (one network round trip's worth) can land without being
 * rejected. The credit refills only as time passes, so it cannot be used to
 * move faster than the real walking speed in aggregate.
 */
const MOVEMENT_RATE=0.15;
const MOVEMENT_CREDIT_MS=1_000;
export const WORLD_PLAYABLE_BOUNDS=Object.freeze({minX:-2148,minY:-2524,maxX:4048,maxY:2848});

function fail(code,message,status=400){return Object.assign(new Error(message),{code,status});}

/**
 * One process-wide authoritative presence for the continuous public world.
 * Anonymous visitor cookies own actors; browsers never choose public IDs or capabilities.
 */
export class WorldPresenceService {
  constructor({worldIds=['main'],allowedAvatars=['visitor_starter','visitor_ember','visitor_atlas','visitor_nova','visitor_echo'],bounds=WORLD_PLAYABLE_BOUNDS,maxPlayers=40,maxViewers=100,staleMs=45_000,minUpdateMs=66,minHeartbeatMs=1_000,maxMovementCatchupMs=1_000,quickChatRadius=QUICK_CHAT_RADIUS,quickChatCooldownMs=QUICK_CHAT_COOLDOWN_MS,identitySecret='local-world-presence-identity-secret',agentPresence=null,externalPresence=null,now=()=>Date.now()}={}){
    if(!Array.isArray(worldIds)||!worldIds.length||worldIds.some(id=>typeof id!=='string'||!IDENTIFIER.test(id))||new Set(worldIds).size!==worldIds.length)throw new Error('World presence requires unique, valid configured world IDs');
    if(!Array.isArray(allowedAvatars)||!allowedAvatars.length||allowedAvatars.some(id=>typeof id!=='string'||!IDENTIFIER.test(id))||new Set(allowedAvatars).size!==allowedAvatars.length)throw new Error('World presence requires unique, valid approved avatar IDs');
    if(typeof identitySecret!=='string'||identitySecret.length<32)throw new Error('World presence identity secret must contain at least 32 characters');
    if(!Number.isFinite(maxMovementCatchupMs)||maxMovementCatchupMs<250||maxMovementCatchupMs>2_000)throw new Error('World presence movement catch-up must be between 250 and 2000 ms');
    if(!Number.isFinite(quickChatRadius)||quickChatRadius<1)throw new Error('Quick chat requires a positive proximity radius');
    if(!Number.isFinite(quickChatCooldownMs)||quickChatCooldownMs<250)throw new Error('Quick chat cooldown must be at least 250 ms');
    this.allowedWorlds=new Set(worldIds);this.allowedAvatars=new Set(allowedAvatars);this.bounds=bounds;this.maxPlayers=maxPlayers;this.maxViewers=maxViewers;this.staleMs=staleMs;this.minUpdateMs=minUpdateMs;this.minHeartbeatMs=minHeartbeatMs;this.maxMovementCatchupMs=maxMovementCatchupMs;this.movementCreditCap=Math.min(maxMovementCatchupMs,MOVEMENT_CREDIT_MS)*MOVEMENT_RATE;this.quickChatRadius=quickChatRadius;this.quickChatCooldownMs=quickChatCooldownMs;this.identitySecret=identitySecret;this.agentPresence=agentPresence;this.externalPresence=externalPresence;this.now=now;
    this.worlds=new Map();this.listeners=new Map();this.heartbeats=new Map();
  }
  world(worldId){if(typeof worldId!=='string'||!this.allowedWorlds.has(worldId))throw fail('WORLD_NOT_FOUND','Unknown world',404);let world=this.worlds.get(worldId);if(!world){world=new Map();this.worlds.set(worldId,world);}return world;}
  presenceId(worldId,visitorId){if(!VISITOR_ID.test(visitorId||''))throw fail('VISITOR_SESSION_INVALID','A valid anonymous visitor session is required',401);return`visitor_${createHmac('sha256',this.identitySecret).update(`world-presence-v1:${worldId}:${visitorId}`).digest('hex').slice(0,24)}`;}
  displayName(playerId){return`Watcher ${1000+(Number.parseInt(playerId.slice(-6),16)%9000)}`;}
  publicPlayer(player){const{visitorId,lastUpdateAt,lastMoveAt,lastHeartbeatAt,lastQuickChatAt,movementCredit,...value}=player;return value;}
  snapshot(worldId){this.prune(worldId);return{world_id:worldId,players:[...this.world(worldId).values()].map(player=>this.publicPlayer(player)),agents:worldId==='main'&&this.agentPresence?this.agentPresence.snapshot():[],external_agents:worldId==='main'&&this.externalPresence?this.externalPresence.snapshot():[]};}
  sanitizePosition(position){const x=position?.x,y=position?.y;if(typeof x!=='number'||typeof y!=='number')throw fail('INVALID_POSITION','Position coordinates must be numbers');if(!Number.isFinite(x)||!Number.isFinite(y)||x<this.bounds.minX||y<this.bounds.minY||x>this.bounds.maxX||y>this.bounds.maxY)throw fail('INVALID_POSITION','Position is outside the world bounds');return{x:Math.round(x*10)/10,y:Math.round(y*10)/10};}
  sanitizeAvatar(avatar){if(avatar==null)return'visitor_starter';if(typeof avatar!=='string'||!this.allowedAvatars.has(avatar))throw fail('INVALID_AVATAR','Avatar is not approved');return avatar;}
  sanitizeAppearance(appearance){return sanitizeAvatarAppearance(appearance);}
  emit(worldId,type,payload){const listeners=this.listeners.get(worldId);if(!listeners?.size)return;const event={type,world_id:worldId,...payload};let frame;try{frame=`event: ${type}\ndata: ${JSON.stringify(event)}\n\n`;}catch{return;}for(const res of listeners){if(res.destroyed||res.writableLength>1_000_000){res.destroy();continue;}try{res.write(frame);}catch{res.destroy();}}}
  join(worldId,visitorId,input={}){
    const world=this.world(worldId);this.prune(worldId);const id=this.presenceId(worldId,visitorId),existing=world.get(id);
    if(!existing&&world.size>=this.maxPlayers)throw fail('WORLD_FULL','This world is full',429);
    const position=existing?existing.position:this.sanitizePosition(input.position||{x:160,y:180}),now=this.now();
    // A signed-in session may attach its public identity. The route derives this
    // from the account session; guests can never supply a profile reference.
    let profileRef=existing?.profile_ref??null,displayName=existing?.display_name||this.displayName(id);
    if(input.social!==undefined){
      const social=input.social;
      if(!social||typeof social!=='object'||Array.isArray(social))throw fail('INVALID_SOCIAL_IDENTITY','Social identity is invalid');
      if(social.ref!==null&&(typeof social.ref!=='string'||!/^player_[a-f0-9]{16}$/.test(social.ref)))throw fail('INVALID_SOCIAL_IDENTITY','Social identity is invalid');
      const name=typeof social.display_name==='string'?social.display_name.replace(/[\u0000-\u001f\u007f]/g,'').replace(/\s+/g,' ').trim().slice(0,40):'';
      if(!name)throw fail('INVALID_SOCIAL_IDENTITY','Social identity is invalid');
      profileRef=social.ref;displayName=name;
    }
    const player={player_id:id,visitorId,display_name:displayName,profile_ref:profileRef,avatar:input.avatar===undefined&&existing?existing.avatar:this.sanitizeAvatar(input.avatar),appearance:input.appearance===undefined?existing?.appearance??null:this.sanitizeAppearance(input.appearance),position,direction:DIRECTIONS.has(input.direction)?input.direction:existing?.direction||'down',animation_state:'idle',activity:typeof input.activity==='string'?input.activity.slice(0,80):existing?.activity||'Exploring',updated_at:new Date(now).toISOString(),lastUpdateAt:now,lastMoveAt:existing?.lastMoveAt??existing?.lastUpdateAt??now,lastHeartbeatAt:existing?.lastHeartbeatAt??now-this.minHeartbeatMs,movementCredit:existing?.movementCredit??this.movementCreditCap};
    world.set(id,player);this.emit(worldId,existing?'PlayerUpdated':'PlayerJoined',{player:this.publicPlayer(player)});
    return{...this.snapshot(worldId),player:this.publicPlayer(player),presence_id:id};
  }
  /** Appearance is presentation state; it never changes position, bounds or movement credit. */
  updateAppearance(worldId,visitorId,appearance){
    const player=this.requireVisitor(worldId,visitorId),next=this.sanitizeAppearance(appearance);
    if(appearanceEqual(player.appearance,next))return{player:this.publicPlayer(player)};
    player.appearance=next;player.updated_at=new Date(this.now()).toISOString();
    this.emit(worldId,'PlayerUpdated',{player:this.publicPlayer(player)});
    return{player:this.publicPlayer(player)};
  }
  requireVisitor(worldId,visitorId){const id=this.presenceId(worldId,visitorId),player=this.world(worldId).get(id);if(!player)throw fail('PLAYER_NOT_FOUND','World presence has expired; reconnect to the world',404);return player;}
  identityContext(worldId,visitorId){const presence_id=this.presenceId(worldId,visitorId),player=this.world(worldId).get(presence_id);return{world_id:worldId,presence_id,display_name:player?.display_name||this.displayName(presence_id),avatar:player?.avatar||null,appearance:player?.appearance||null,active:Boolean(player),return_position:player?.position?{x:player.position.x,y:player.position.y}:null};}
  move(worldId,visitorId,{position,direction,animation_state}){
    const player=this.requireVisitor(worldId,visitorId),now=this.now();if(now-player.lastMoveAt<this.minUpdateMs)throw fail('PRESENCE_RATE_LIMITED','Move updates are limited',429);const next=this.sanitizePosition(position),elapsed=Math.min(Math.max(0,now-player.lastMoveAt),this.maxMovementCatchupMs),distance=Math.hypot(next.x-player.position.x,next.y-player.position.y),available=(Number.isFinite(player.movementCredit)?player.movementCredit:this.movementCreditCap)+elapsed*MOVEMENT_RATE;if(distance>available)throw fail('INVALID_POSITION','Movement exceeded the world speed limit');const nextDirection=DIRECTIONS.has(direction)?direction:player.direction,nextAnimation=ANIMATIONS.has(animation_state)?animation_state:'idle',changed=next.x!==player.position.x||next.y!==player.position.y||nextDirection!==player.direction||nextAnimation!==player.animation_state;player.position=next;player.direction=nextDirection;player.animation_state=nextAnimation;player.lastUpdateAt=now;player.lastMoveAt=now;player.movementCredit=Math.max(0,Math.min(this.movementCreditCap,available-distance));player.updated_at=new Date(now).toISOString();if(changed)this.emit(worldId,'PlayerMoved',{player:this.publicPlayer(player)});return{player:this.publicPlayer(player)};
  }
  heartbeat(worldId,visitorId,{activity}={}){const player=this.requireVisitor(worldId,visitorId),now=this.now();if(now-player.lastHeartbeatAt<this.minHeartbeatMs)throw fail('PRESENCE_RATE_LIMITED','Heartbeat updates are limited',429);if(activity!==undefined&&(typeof activity!=='string'||activity.length>80))throw fail('INVALID_ACTIVITY','Activity is invalid');const changed=activity!==undefined&&activity!==player.activity;if(changed)player.activity=activity;player.lastHeartbeatAt=now;player.lastUpdateAt=now;player.updated_at=new Date(now).toISOString();if(changed)this.emit(worldId,'PlayerUpdated',{player:this.publicPlayer(player)});return{player:this.publicPlayer(player)};}
  /** Internal presence record by public ID; callers keep visitor ownership server-side. */
  player(worldId,playerId){return this.world(worldId).get(playerId);}
  /**
   * Nearest other human inside the social radius. Canonical agents are not in
   * this map, so they can never be challenge or quick-chat recipients.
   */
  nearestHuman(worldId,playerId,radius=this.quickChatRadius){
    const me=this.world(worldId).get(playerId);if(!me)return null;
    let nearest=null;
    for(const other of this.world(worldId).values()){
      if(other.player_id===me.player_id)continue;
      const distance=Math.hypot(other.position.x-me.position.x,other.position.y-me.position.y);
      if(distance>radius)continue;
      if(!nearest||distance<nearest.distance||(distance===nearest.distance&&other.player_id<nearest.player.player_id))nearest={player:other,distance};
    }
    return nearest;
  }
  /** Broadcast an ephemeral social event on the existing world presence stream. */
  broadcast(worldId,type,payload){this.emit(worldId,type,payload);}
  /**
   * Relays one allowlisted phrase to the world. Identity comes from the visitor
   * session, the text from the server catalog, and the event is ephemeral: it is
   * never written to player state or returned by a later snapshot.
   */
  quickChat(worldId,visitorId,input={}){
    if(!input||typeof input!=='object'||Array.isArray(input))throw fail('INVALID_QUICK_CHAT','Quick chat payload must be an object');
    const phraseId=input.phrase_id;
    if(typeof phraseId!=='string'||!Object.hasOwn(QUICK_CHAT_PHRASES,phraseId))throw fail('INVALID_QUICK_CHAT','Quick chat accepts an approved phrase ID only');
    for(const key of Object.keys(input))if(key!=='phrase_id')throw fail('INVALID_QUICK_CHAT','Quick chat accepts an approved phrase ID only');
    this.prune(worldId);
    const player=this.requireVisitor(worldId,visitorId),now=this.now(),phrase=QUICK_CHAT_PHRASES[phraseId];
    const nearest=this.nearestHuman(worldId,player.player_id);
    if(!nearest)throw fail('NO_NEARBY_HUMAN','Move closer to another visitor to use quick chat',409);
    if(Number.isFinite(player.lastQuickChatAt)&&now-player.lastQuickChatAt<this.quickChatCooldownMs)throw fail('QUICK_CHAT_RATE_LIMITED','Quick chat is limited',429);
    player.lastQuickChatAt=now;
    const quick_chat={player_id:player.player_id,phrase_id:phraseId,text:phrase.text,direction:phrase.direction,sent_at:new Date(now).toISOString()};
    this.emit(worldId,'PlayerQuickChat',{quick_chat});
    return{quick_chat,target_player_id:nearest.player.player_id};
  }
  leave(worldId,visitorId){const player=this.requireVisitor(worldId,visitorId);this.world(worldId).delete(player.player_id);this.emit(worldId,'PlayerLeft',{player_id:player.player_id});return{left:true};}
  prune(worldId){const world=this.world(worldId),cutoff=this.now()-this.staleMs;for(const player of world.values())if(player.lastUpdateAt<=cutoff){world.delete(player.player_id);this.emit(worldId,'PlayerLeft',{player_id:player.player_id,reason:'stale'});}}
  connect(worldId,res){this.prune(worldId);const group=this.listeners.get(worldId)||new Set();if(group.size>=this.maxViewers)return false;this.listeners.set(worldId,group);group.add(res);let closed=false;const cleanup=()=>{if(closed)return;closed=true;group.delete(res);if(!group.size){this.listeners.delete(worldId);clearInterval(this.heartbeats.get(worldId));this.heartbeats.delete(worldId);}};this.ensureHeartbeat(worldId);res.on('close',cleanup);res.on('error',cleanup);try{res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform',Connection:'keep-alive','X-Accel-Buffering':'no'});res.write(`event: WorldJoined\ndata: ${JSON.stringify(this.snapshot(worldId))}\n\n`);}catch{cleanup();try{res.destroy();}catch{}}return true;}
  /* One keepalive timer per world: one prune and one write loop for all viewers. */
  ensureHeartbeat(worldId){if(this.heartbeats.has(worldId))return;const timer=setInterval(()=>this.heartbeat(worldId),15_000);timer.unref();this.heartbeats.set(worldId,timer);}
  heartbeat(worldId){this.prune(worldId);for(const res of this.listeners.get(worldId)||[]){if(res.destroyed||res.writableLength>1_000_000){res.destroy();continue;}try{res.write(': keepalive\n\n');}catch{res.destroy();}}}
  health(){for(const worldId of this.allowedWorlds)this.prune(worldId);let activePlayers=0,eventStreams=0;for(const worldId of this.allowedWorlds){activePlayers+=this.worlds.get(worldId)?.size||0;eventStreams+=this.listeners.get(worldId)?.size||0;}return{status:'ok',mode:'single_process_authoritative',configured_worlds:this.allowedWorlds.size,active_players:activePlayers,active_agents:this.agentPresence?.snapshot().length||0,active_external_agents:this.externalPresence?.snapshot().length||0,event_streams:eventStreams,limits:{players_per_world:this.maxPlayers,event_streams_per_world:this.maxViewers}};}
  close(){for(const listeners of this.listeners.values())for(const res of listeners)res.destroy();for(const timer of this.heartbeats.values())clearInterval(timer);this.heartbeats.clear();this.agentPresence?.close();void this.externalPresence?.close();this.listeners.clear();this.worlds.clear();}
}
