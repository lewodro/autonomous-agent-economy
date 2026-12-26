import { buildReturnLocation, loadReturnLocation, safeReturnPosition, saveReturnLocation, RETURN_REGION, RETURN_RETRIGGER_SUPPRESS_MS } from './return-location.js';
import { KeyboardInput, TouchJoystickInput } from './input.js';
import { parseGraphicsQuality, resolveGraphicsQuality, saveGraphicsPreference } from './graphics-prefs.js';
import { CanvasWorldRenderer, type WorldRenderer } from './renderer.js';
import { preferredWorldView } from './view-selection.js';
import { heldItemFor } from './held-item.js';
import { moveActor, moveToward, followCamera } from './movement.js';
import { EXPLORATION_PROBES, EXPLORATION_SITES, MAP, LANDMARKS, PLAZA_TOUR, QUEST_GIVER, WALLS, WORLD_BOUNDS, safePosition, CAMP_SITES } from './map.js';
import { COLOSSEUM, insideColosseum } from './colosseum.js';
import { nearestInteraction, normalizeInput, type WorldActor, type WorldEvent, type Interactable, type WorldSpeech, type WorldParticle, type WorldResource, type Facing, type Position } from './model.js';
import { DISCOVERY_SITES, REGIONS, discoveryGroups, loadDiscoveries, minimapMarkers, nearbyHumans, quietSigns, regionAt, saveDiscoveries } from './explore.js';
import { CAVE_CREATURES, loadBestiary } from './bestiary.js';
import { QUESTS, questById, questEvidence, questProgress, type QuestDefinition } from './quests.js';
import { addMetAgent, loadDiary, mergeServerQuests, saveDiary, setQuestStatus, type DiaryState } from './diary.js';
import { TUTORIAL_CANVAS, TUTORIAL_SLIDES, TUTORIAL_TRANSITION_MS, drawTutorialSlide, drawTutorialTransition, tutorialStepLabel, type TutorialDirection } from './tutorial.js';
import { WorldMinimap } from './minimap.js';
import { AVATARS, SPRITES, loadSettings, saveSettings } from './sprites.js';
import { DEFAULT_APPEARANCE, appearanceSprites, layerParts, loadAppearanceCatalog, parseAppearance, type Appearance, type AppearanceCatalog } from './appearance.js';
import { publicSpeech, SpeechLimiter, thoughtSeed } from './speech.js';
import { HttpArenaGateway, type AgentProfile, type MatchRecord } from './gateway.js';
import { liveMatchMessages } from './live-statistics.js';
import { loadSurvivalSnapshot } from './survival.js';
import { mountTable } from './table.js';
import { WorldPresenceClient, type PresenceAgent, type PresenceExternalAgent, type PresenceChallenge, type PresenceChallengeAccepted, type PresenceChallengeUpdate, type PresencePlayer, type PresenceQuickChat, type PresenceSocialEvent, type PresenceSnapshot } from './presence-client.js';
import { QUICK_CHAT_BUBBLE_EXIT_MS, QUICK_CHAT_BUBBLE_MS, QUICK_CHAT_HOLD_MS, QUICK_CHAT_PAGE_LABEL, QUICK_CHAT_RADIUS, QUICK_CHAT_VISIBLE_RADIUS, nextQuickChatPage, quickChatForDirection, quickChatPhrase, quickChatPhrases, type QuickChatDirection, type QuickChatPage } from './quick-chat.js';
import { withinFarmGuidance } from './scale.js';
import { interpolateSnapshot } from './scene-projection.js';
import { FarmClient, FarmHud, CROPS, connectAndSignWallet, createAuth, type FarmSnapshot, type FarmTile, type FarmAccount, type CropKind, type DiscoveryGroupView, type EquipmentItem } from './farm.js';
import { equipmentIconCanvas, itemIconCanvas, ITEM_ICON_IDS } from './equipment-art.js';
import { loadLoot, openedChests, visitedCaves } from './frostgate-loot.js';
import { COMING_SOON_CLAIM_PROVIDER, TROPHY_CATALOG, TROPHY_RARITY_LABELS, loadTrophyState, saveTrophyState, syncTrophyState, trophyClaimable, trophyView, unlockedTrophyCount, type TrophyDefinition, type TrophyEvidence, type TrophyState } from './trophies.js';
import { trophyCanvas } from './trophy-art.js';
import { hasRevealedRegion, loadRevealedRegions, showRegionReveal, type RegionRevealId } from './discovery-reveal.js';
import { copyPublicSolanaAddress, shortPublicSolanaAddress, solscanAccountUrl, solscanTransactionUrl } from './solscan.js';
import { SCENIC_SITE_BY_ID } from './scenery.js';
import { HIDDEN_COMPANION } from './companion.js';
import {
  RPS_MOVES, RPS_MOVE_META, RIVALRY_STYLE_COPY,
  advanceRivalryMatch, chooseRivalryMove, emptyRivalryMatch, loadRivalryState,
  recordRivalryMatch, rivalryRecordFor, rivalryStyle, saveRivalryState,
  type RivalryMatchState,
} from './rivalry.js';
import { publishGameplay, syncGameplayProfile } from './gameplay-profile.js';
import { loadProgress, loadProgressLeaderboards, loadRewards, reportActive, type AchievementView, type LeaderboardView, type RewardCampaign, type RewardsView, type SeasonObjective, type WorldProgress } from './progress.js';
import { friendAction, inviteFriend, loadChatHistory, loadSocialMe, loadSocialProfile, markChatRead, relationAction, reportPlayer, sendChat, updateSocialSettings, type ChatChannel, type ChatMessage, type SocialMe, type SocialProfile } from './social.js';
import { countdownLabel, loadEventBoard, registerForEvent, type WorldEventView } from './events.js';
import { BALANCE_CLASSES, CAVE_CONTRACT, CAVE_RELICS, caveSiteLabel, type CaveRunView } from './gameplay-contracts.js';
import { CaveSession, moveInCave, nearestCaveInteraction, type CaveInteraction } from './cave-session.js';
const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
let canvas=$<HTMLCanvasElement>('world-canvas');
const dialog=$<HTMLDialogElement>('interaction-dialog'),character=$<HTMLDialogElement>('character-dialog');
const content=$('interaction-content'),hint=$('world-hint'),connection=$('connection'),liveNotice=$<HTMLDivElement>('world-live');
const quickChatRoot=$<HTMLDivElement>('quick-chat'),quickChatWheel=$<HTMLDivElement>('quick-chat-wheel'),quickChatPrompt=$<HTMLDivElement>('quick-chat-prompt'),quickChatNotice=$<HTMLDivElement>('quick-chat-notice'),quickChatBubbles=$<HTMLDivElement>('quick-chat-bubbles'),quickChatOpenButton=$<HTMLButtonElement>('quick-chat-open'),quickChatNote=$('quick-chat-note'),quickChatOptions=$<HTMLDivElement>('quick-chat-options'),quickChatPageButton=$<HTMLButtonElement>('quick-chat-page');
const challengePrompt=$<HTMLDivElement>('challenge-prompt'),challengeFrom=$<HTMLElement>('challenge-from'),challengeGame=$<HTMLElement>('challenge-game'),challengeAccept=$<HTMLButtonElement>('challenge-accept'),challengeDecline=$<HTMLButtonElement>('challenge-decline'),challengeTimerBar=$<HTMLElement>('challenge-timer'),challengeOutgoing=$<HTMLDivElement>('challenge-outgoing'),challengeOutgoingText=$<HTMLElement>('challenge-outgoing-text'),challengeNotice=$<HTMLDivElement>('challenge-notice');
const challengeTimerFill=challengeTimerBar.querySelector<HTMLElement>('i')!;
const settings=loadSettings(),gateway=new HttpArenaGateway();
const preview=document.body.dataset.preview==='true';
// Reloading the world keeps the saved position, and so does returning from a
// world venue (Arena, Treasury, Compound): each venue persists the visitor on
// the way out. A visit from Last Seat or any other external link starts in the
// plaza again.
const navigation=performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming|undefined;
let referrerPath='';
try{referrerPath=document.referrer?new URL(document.referrer,location.href).pathname:'';}catch{}
let suppressEntranceUntil=0;let justReturnedEntry:string|null=null;
const returnTarget=new URLSearchParams(location.search).get('return');
const savedReturn=loadReturnLocation(RETURN_REGION);
const venueReturns=new Set(['arena','treasury','compound','market-research','duel','cave','snow','blockchain-house','frostgate-pass','treasury-house','blockchain-house','compound-entrance','arena-door',savedReturn?.entranceId??''].filter(Boolean));
const returningFromVenue=venueReturns.has(returnTarget??'')||['/arena','/treasury','/compound','/market-research','/duel','/cave','/snow','/blockchain-house'].some(path=>referrerPath===path||referrerPath.startsWith(path+'/'));
if(!returningFromVenue&&navigation?.type!=='reload'&&!['/world','/labs/world'].includes(referrerPath)){settings.position={...MAP.spawn};saveSettings(settings);}
let initialFacing:Facing='down';
const savedReturnParam=savedReturn?new URLSearchParams(new URL(savedReturn.returnUrl,location.href).search).get('return'):null;
const savedReturnMatches=Boolean(savedReturn)&&(savedReturnParam===(returnTarget??'')||savedReturn!.entranceId===(returnTarget??'')||!returnTarget);
if(returningFromVenue&&savedReturn&&savedReturnMatches){
  // Restore the safe spot just outside the same entrance, not plaza/arbitrary.
  settings.position=safeReturnPosition({preferred:savedReturn.position,fallback:savedReturn.position});
  saveSettings(settings);initialFacing=savedReturn.facing;
  suppressEntranceUntil=performance.now()+RETURN_RETRIGGER_SUPPRESS_MS;justReturnedEntry=savedReturn.entranceId;
}
// Both views use the same simulation, identity and venue returns.
const url=new URL(location.href);
// Only a choice made on the launch screen or in this tab unlocks play.
const requestedEntry=url.searchParams.get('enter');
const landingEntry=requestedEntry==='guest'||requestedEntry==='account'?requestedEntry:null;
let confirmedInTab=false,hasPlayedBefore=false;
try{
  confirmedInTab=sessionStorage.getItem('agent-world-entered')==='1';
  hasPlayedBefore=Boolean(localStorage.getItem('lastseat-entry-v1'));
}catch{/* storage is optional */}
if(url.searchParams.has('enter')){url.searchParams.delete('enter');history.replaceState(history.state,'',url);}
const localCity=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
const restartCafe=localCity&&url.searchParams.get('spawn')==='cafe';
const viewParam=restartCafe?'city':url.searchParams.get('view');
// First person is the primary experience. The overhead Canvas map is the
// explicit legacy/accessibility choice and the automatic fallback.
let storedView:string|null=null;
try{
  if(viewParam==='map'||viewParam==='city')sessionStorage.setItem('world-view',viewParam);
  storedView=sessionStorage.getItem('world-view');
}catch{storedView=null;}
let city:import('./aftergrowth/index.js').CityView|undefined;
// Software WebGL can take seconds per frame, starving input and live
// presence updates. Probe strictly first so a caveated browser gets the
// overhead fallback before downloading the 3D bundle. An explicit city link
// may relax the caveat and try anyway.
const mayShowCity=location.pathname!=='/labs/world'&&viewParam!=='map'&&(viewParam==='city'||storedView!=='map');
const quality=resolveGraphicsQuality(url.searchParams.get('quality'));
let renderer:WorldRenderer|undefined,keyboard:KeyboardInput|undefined,touch:TouchJoystickInput|undefined;
if(localCity&&url.searchParams.get('diagnostics')==='1')Object.defineProperty(window,'__lastSeatGraphics',{configurable:true,get:()=>city?.diagnostics()??{view:renderer?'map':'entry'}});
const player:WorldActor={id:'visitor',type:'human',name:'You',position:settings.position,facing:initialFacing,movementState:'idle',spriteId:settings.avatar,appearance:settings.appearance,activity:'Exploring',recentWinner:false};
const minimap=new WorldMinimap($<HTMLCanvasElement>('minimap-canvas'),$<HTMLButtonElement>('minimap-toggle'),$('minimap-body'),$('minimap-region'),$<HTMLButtonElement>('minimap-journal'));
const discoveries=new Set(loadDiscoveries());
// Trophy progress is reconstructed from server discoveries plus the visitor's
// own local expeditions. Nothing here can grant items, credits or an advantage.
let trophyState:TrophyState=loadTrophyState();
const revealedRegions=loadRevealedRegions();
let trophyToastTimer=0,trophyToastQueue:TrophyDefinition[]=[],trophyToastActive=false;
// The diary keeps agents and quest progress; discoveries and creatures live in
// their own visitor-local stores but render in the same journal.
let diary:DiaryState=loadDiary();
let rivalryState=loadRivalryState();
let bestiaryKinds=new Set(loadBestiary());
const questGiver:WorldActor={id:'quest-giver',type:'npc',name:QUEST_GIVER.name,position:{...QUEST_GIVER.position},facing:'down',movementState:'idle',spriteId:'mentor',activity:'Keeping watch over the plaza',activityState:'idle',recentWinner:false,idleAnimation:true};
// The first-steps tour is deliberately small and local: it points at the
// fountain, the Arena door and the Bazaar, then retires for good.
const TOUR_KEY='agent-world-plaza-tour-v1';
let tourStep=0,tourDone=false,tourAnnounced=false;
try{
  const saved=JSON.parse(localStorage.getItem(TOUR_KEY)||'null') as {step?:number;done?:boolean}|null;
  if(saved&&typeof saved.step==='number')tourStep=Math.max(0,Math.min(PLAZA_TOUR.length,Math.floor(saved.step)));
  tourDone=Boolean(saved?.done)||tourStep>=PLAZA_TOUR.length;
}catch{tourStep=0;tourDone=false;}
let currentRegion=regionAt(player.position),discoveryMarkers=minimapMarkers(discoveries);
let discoveryToastTimer=0,regionLabelTimer=0;
const discoveryToast=$<HTMLDivElement>('discovery-toast'),regionBadge=$<HTMLDivElement>('world-region');
const touchFirst=matchMedia('(pointer: coarse)').matches;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
const npcs:WorldActor[]=[];const externalAgents:WorldActor[]=[];const externalTargets=new Map<string,Position>();let profiles:AgentProfile[]=[];
const agentTargets=new Map<string,{x:number;y:number}>();
const labPinnedAgents=new Map<string,number>();
const speechLimiter=new SpeechLimiter();
const thoughtCounts=new Map<string,number>();
let visitorName='human',publicHistory:MatchRecord[]=[],nextHistoryRefresh=0;
const remotePlayers=new Map<string,{actor:WorldActor;target:{x:number;y:number}}>();
/** Public profile ref per presence player id, so avatars can open a profile. */
const remoteRefs=new Map<string,string|null>();
let quickChatOpen=false,quickChatSending=false,quickChatNoticeTimer=0,quickChatPage:QuickChatPage='social';
const quickChatBubbleElements=new Map<string,{element:HTMLDivElement;expiresAt:number;removeAt:number;leaving:boolean}>();
let incomingChallenge:PresenceChallenge|null=null,incomingChallengeTimer=0;
let outgoingChallenge:PresenceChallenge|null=null,outgoingChallengeTimer=0,challengeNoticeTimer=0;
let challengeBusy=false,duelNavigating=false;
let presenceClient:WorldPresenceClient|undefined,presenceState:'idle'|'connecting'|'connected'|'reconnecting'|'closed'='idle';
let presenceHeartbeat=0,presenceReconnect=0,presenceConnecting=false,presenceEverConnected=false,presenceStateTimer=0,lastPresenceMoveAt=0,lastPresenceMoveState='';
let camera={...MAP.spawn};
let requestedAgent=new URLSearchParams(location.search).get('agent');
let nearby:Interactable|undefined,entered=false,stopped=false,raf=0,previous=performance.now(),lastSave=0,lastMoveEvent=0;
let restoreWorldFocus=false;
const events:WorldEvent[]=[];
let interactionVersion=0;
let tutorialActive=false,tutorialNavigate:((direction:number)=>void)|undefined;
let researchLiveTimer=0,worldLiveTimer=0,worldLiveIndex=0;
let worldResources:WorldResource[]=[],resourceRefresh=0,economyReceipts:Array<{node_id?:string;source_action:string}>=[];const particles:WorldParticle[]=[];
let moveTarget:{x:number;y:number}|null=null,lastFootstepAt=0,targetStuckMs=0,targetLastPosition={x:0,y:0};
const farmClient=new FarmClient(),farmHud=new FarmHud();
const itemHudRoot=$<HTMLDivElement>('item-hud'),hotbarRoot=$<HTMLDivElement>('hotbar');
const resourceRoot=$<HTMLDivElement>('item-hud-resources'),hotbarPicker=$<HTMLDivElement>('hotbar-picker'),itemTooltip=$<HTMLDivElement>('item-tooltip');
// First-person cave session. The 2D /cave page has its own controller; this
// one drives the in-engine 3D cave through the same public contract.
let cave:CaveSession|null=null,caveLocal:Position={x:0,y:0},caveFloorId='',caveOverlay:'none'|'dead'='none';
let caveReturnPosition:Position={...player.position};
let caveLastMoveAt=0,caveLastPoll=0,caveLastActionAt=0,caveLastAttackAt=0,caveMovePending=false,caveActionPending=false;
let caveLastRunStatus='';
let hotbarSelection=0,pickerSlot:number|null=null;
let farmSnapshot:FarmSnapshot|null=null,lastPlayTick=0;
let progressView:WorldProgress|null=null,progressRequest:Promise<WorldProgress|null>|null=null;
let lastActiveReportAt=0,activeInputBursts=0,lastInputBurstAt=0,progressOwner:string|null=null;
let discoveryReportTimer=0,discoveryReporting=false,discoveryRewardSeen=new Set<string>();
let replayPosition=restartCafe;
let farmRequest:Promise<void>|null=null;
let savedProfileApplied=false,savedProfileDirty=false,savedProfileTimer=0,authConfigured=false;
const knownTiles=new Map<string,string>();
const auth=createAuth(async()=>{
  const response=await fetch('/api/world/auth',{signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw new Error('Sign-in service unavailable');
  return await response.json() as {configured:boolean;publishable_key:string|null};
});
/** Native dialogs occupy the browser top layer, above Clerk's portal regardless of z-index. */
async function signInAbove(source:HTMLDialogElement):Promise<boolean>{
  const restore=source.open;
  if(restore)source.close();
  try{return await auth.signIn();}
  finally{if(restore&&!source.open)source.showModal();}
}
function emit(event:WorldEvent):void {events.push(event);if(events.length>20)events.shift();}
function persist():void {saveSettings({...settings,avatar:player.spriteId,appearance:player.appearance??null,position:player.position},city?.safe);savedProfileDirty=true;scheduleSavedProfile();}
function persistAt(position:Position):void {saveSettings({...settings,avatar:player.spriteId,appearance:player.appearance??null,position},city?.safe);savedProfileDirty=true;scheduleSavedProfile();}
/** Enter a venue: remember a safe spot just outside `entrance` and persist it. */
function enterVenue(entranceId:string,entrance:Position,returnUrl:string,opts?:{avoidRadius?:number;entranceFacing?:Facing;outward?:Facing}):void {
  const location=buildReturnLocation({entranceId,entrance,originRegion:currentRegion,originPosition:{...player.position},avoidRadius:opts?.avoidRadius,entranceFacing:opts?.entranceFacing,outward:opts?.outward,returnUrl});
  saveReturnLocation(location);persistAt(location.position);
}
function updateDiscoverySummary():void {minimap.setSummary(`DIARY ${discoveries.size}/${DISCOVERY_SITES.length}`);}
function showDiscoveryToast(label:string,secret=false,detail?:string):void {
  const title=discoveryToast.querySelector('strong');
  if(title)title.textContent=label.toUpperCase();
  const tag=discoveryToast.querySelector('span');
  if(tag)tag.textContent=secret?'SECRET FOUND':'DISCOVERED';
  let note=discoveryToast.querySelector('small');
  if(detail){
    if(!note){note=document.createElement('small');discoveryToast.append(note);}
    note.textContent=detail;
  }else note?.remove();
  discoveryToast.dataset.reward='';
  if(discoveryToastTimer)window.clearTimeout(discoveryToastTimer);
  discoveryToast.hidden=false;
  discoveryToast.classList.remove('is-visible');
  requestAnimationFrame(()=>discoveryToast.classList.add('is-visible'));
  discoveryToastTimer=window.setTimeout(()=>{
    discoveryToast.classList.remove('is-visible');
    discoveryToastTimer=window.setTimeout(()=>{discoveryToast.hidden=true;discoveryToast.querySelector('small')?.remove();discoveryToastTimer=0;},220);
  },detail?2_600:1_350);
}
function showRewardToast(label:string,credits:number):void {
  const tag=discoveryToast.querySelector('span'),title=discoveryToast.querySelector('strong');
  if(tag)tag.textContent=`${label} COMPLETE`;
  if(title)title.textContent=`+${credits} CREDITS`;
  discoveryToast.dataset.reward='1';
  if(discoveryToastTimer)window.clearTimeout(discoveryToastTimer);
  discoveryToast.hidden=false;
  discoveryToast.classList.remove('is-visible');
  requestAnimationFrame(()=>discoveryToast.classList.add('is-visible'));
  sparkle(player.position,['#f7d979','#fff3cf','#d8b35c'],16);
  discoveryToastTimer=window.setTimeout(()=>{
    discoveryToast.classList.remove('is-visible');
    discoveryToastTimer=window.setTimeout(()=>{discoveryToast.hidden=true;discoveryToast.dataset.reward='';discoveryToastTimer=0;},220);
  },2_000);
}
function showRegionBadge(id:keyof typeof REGIONS):void {
  if(regionLabelTimer)window.clearTimeout(regionLabelTimer);
  regionBadge.textContent=REGIONS[id];
  regionBadge.classList.remove('is-visible');
  requestAnimationFrame(()=>regionBadge.classList.add('is-visible'));
  regionLabelTimer=window.setTimeout(()=>{regionBadge.classList.remove('is-visible');regionLabelTimer=0;},1_500);
}
/** Evidence is read-only: discoveries, server records and local expedition state. */
function currentTrophyEvidence():TrophyEvidence {
  const loot=loadLoot();
  const regionsSeen=new Set<string>();
  for(const id of ['frostgate','duskfall'] as const){
    if(revealedRegions.has(id)||trophyState.unlocked[`region-${id}`])regionsSeen.add(id);
  }
  return {
    discovered:discoveries,
    serverSites:new Set(farmSnapshot?.account?.discovery?.sites||[]),
    regionsSeen,
    loot:loot.items,
    chestsOpened:openedChests(loot),
    cavesVisited:visitedCaves(loot),
    duelWins:trophyState.duels.length,
  };
}
function refreshTrophies(announce=false):TrophyDefinition[] {
  const result=syncTrophyState(trophyState,currentTrophyEvidence(),Date.now());
  if(!result.newlyUnlocked.length)return [];
  trophyState=saveTrophyState(result.state);
  if(announce)for(const trophy of result.newlyUnlocked)queueTrophyToast(trophy);
  return result.newlyUnlocked;
}
function ensureTrophyToast():HTMLElement {
  let root=document.getElementById('trophy-toast');
  if(!root){
    root=document.createElement('div');root.id='trophy-toast';root.className='trophy-toast';
    root.setAttribute('role','status');root.setAttribute('aria-live','polite');root.hidden=true;
    document.body.append(root);
  }
  return root;
}
function queueTrophyToast(trophy:TrophyDefinition):void {
  trophyToastQueue.push(trophy);
  pumpTrophyToast();
}
function pumpTrophyToast():void {
  if(trophyToastActive)return;
  const trophy=trophyToastQueue.shift();
  if(!trophy)return;
  trophyToastActive=true;
  const root=ensureTrophyToast();
  root.replaceChildren();
  const icon=document.createElement('div');icon.className='trophy-toast__icon';icon.append(trophyCanvas(trophy.icon,4));
  const copy=document.createElement('div');copy.className='trophy-toast__copy';
  const kicker=document.createElement('span');kicker.textContent='TROPHY UNLOCKED';
  const name=document.createElement('strong');name.textContent=trophy.name;
  const rarity=document.createElement('small');rarity.textContent=TROPHY_RARITY_LABELS[trophy.rarity];
  copy.append(kicker,name,rarity);root.append(icon,copy);
  root.dataset.rarity=trophy.rarity;
  root.hidden=false;root.classList.remove('is-visible');
  requestAnimationFrame(()=>root.classList.add('is-visible'));
  if(trophyToastTimer)window.clearTimeout(trophyToastTimer);
  trophyToastTimer=window.setTimeout(()=>{
    root.classList.remove('is-visible');
    trophyToastTimer=window.setTimeout(()=>{
      root.hidden=true;trophyToastActive=false;trophyToastTimer=0;
      if(trophyToastQueue.length)pumpTrophyToast();
    },240);
  },2_600);
}
function maybeRevealRegion(region:string):void {
  if(region!=='duskfall')return;
  const id:RegionRevealId='duskfall';
  if(revealedRegions.has(id))return;
  revealedRegions.add(id);
  // showRegionReveal persists the seen flag and resolves once it has faded.
  void showRegionReveal(id).then(shown=>{if(shown)refreshTrophies(true);});
}
function syncRegion(announce:boolean):void {
  const next=regionAt(player.position);
  minimap.setRegion(REGIONS[next]);
  if(next===currentRegion)return;
  currentRegion=next;
  if(announce)showRegionBadge(next);
  maybeRevealRegion(next);
}
function recordDiscovery(id:string):void {
  if(discoveries.has(id))return;
  const site=DISCOVERY_SITES.find(value=>value.id===id);
  if(!site)return;
  discoveries.add(id);
  saveDiscoveries(discoveries);
  discoveryMarkers=minimapMarkers(discoveries);
  updateDiscoverySummary();
  updateQuestGiverMarker();
  const note=site.discovery?.split(/(?<=[.!?])\s/)[0];
  showDiscoveryToast(site.label,site.hidden===true,site.hidden?note:undefined);
  refreshTrophies(true);
  scheduleDiscoveryReport();
}
/** The server owns rewards; a debounced report batches several quick finds. */
function scheduleDiscoveryReport():void {
  if(discoveryReportTimer)window.clearTimeout(discoveryReportTimer);
  discoveryReportTimer=window.setTimeout(()=>{discoveryReportTimer=0;void reportDiscoveries();},240);
}
async function reportDiscoveries():Promise<void> {
  if(discoveryReporting)return;
  discoveryReporting=true;
  try{
    const result=await farmClient.reportDiscoveries([...discoveries]);
    const account=result.account as FarmAccount|undefined;
    const serverSites=account?.discovery?.sites||[];
    let changed=false;
    for(const id of serverSites)if(!discoveries.has(id)){discoveries.add(id);changed=true;}
    if(changed){saveDiscoveries(discoveries);discoveryMarkers=minimapMarkers(discoveries);updateDiscoverySummary();}
    mergeFarmAccount(account);
    if(dialog.open){
      const title=$('interaction-title').textContent;
      if(title==='DISCOVERIES')showDiscoveries();
      else if(title==='DIARY')showDiary();
    }
    const rewards=(result.rewards||[]) as Array<{group_id:string;label:string;credits:number}>;
    for(const reward of rewards){
      if(discoveryRewardSeen.has(reward.group_id))continue;
      discoveryRewardSeen.add(reward.group_id);
      showRewardToast(reward.label,reward.credits);
      farmHud.notice(`${reward.label} complete · +${reward.credits} credits`,'good');
    }
  }catch{/* the local journal still works; the next interaction retries */}
  finally{discoveryReporting=false;}
}
function diarySource(){return {discovered:discoveries,metAgents:diary.agents,creatures:[...bestiaryKinds]};}
function recordMetAgent(agentId:string):void {
  const result=addMetAgent(diary,agentId);
  if(!result.added)return;
  diary=result.state;saveDiary(diary);
  updateQuestGiverMarker();
}
function questReadyCount():number {
  const source=diarySource();
  return QUESTS.filter(quest=>diary.quests[quest.id]?.status==='active'&&questProgress(quest,source).ready).length;
}
function updateQuestGiverMarker():void {
  const source=diarySource();
  const available=QUESTS.some(quest=>!diary.quests[quest.id]);
  questGiver.questMarker=available?'available':QUESTS.some(quest=>diary.quests[quest.id]?.status==='active'&&questProgress(quest,source).ready)?'complete':undefined;
}
function appendDiscoveryRewards(parent:HTMLElement,recorded:Set<string>):void {
  const groups=(farmSnapshot?.discovery?.groups||[]) as DiscoveryGroupView[];
  if(!groups.length)return;
  const rewarded=new Set(farmSnapshot?.account?.discovery?.rewarded_groups||[]);
  const rewards=document.createElement('div');rewards.className='discovery-reward-groups';parent.append(rewards);
  text('h3','COMPLETION REWARDS',rewards);
  for(const group of groups){
    const found=group.sites.filter(id=>recorded.has(id)).length;
    const section=document.createElement('section');section.className=`discovery-reward${rewarded.has(group.id)?' is-rewarded':''}`;
    section.dataset.group=group.id;section.dataset.count=`${found}/${group.sites.length}`;
    text('h3',`${group.label} · ${found} / ${group.sites.length}`,section);
    text('p',rewarded.has(group.id)
      ? `COMPLETE · ${group.reward} CREDITS CLAIMED`
      : `${found}/${group.sites.length} DISCOVERED · REWARD: ${group.reward} CREDITS`,section).className='discovery-reward__progress';
    const list=document.createElement('div');list.className='discovery-reward__sites';section.append(list);
    for(const id of group.sites){
      const label=DISCOVERY_SITES.find(site=>site.id===id)?.label||id.toUpperCase();
      const row=text('span',recorded.has(id)?`✓ ${label}`:'???',list);
      row.className=recorded.has(id)?'is-found':'is-unknown';
    }
    rewards.append(section);
  }
}
function renderTrophyCase(parent:HTMLElement,evidence:TrophyEvidence):void {
  const section=document.createElement('section');
  section.className='trophy-case';section.dataset.section='trophies';
  const unlocked=unlockedTrophyCount(trophyState,evidence);
  section.dataset.unlocked=String(unlocked);section.dataset.total=String(TROPHY_CATALOG.length);
  const head=document.createElement('div');head.className='trophy-case__head';
  text('h3',`TROPHY CASE · ${unlocked} / ${TROPHY_CATALOG.length}`,head);
  const eligible=TROPHY_CATALOG.filter(trophy=>trophyClaimable(trophy,evidence)).length;
  const claimable=text('span',`${eligible} CLAIM-ELIGIBLE`,head);claimable.className='trophy-case__claim';
  section.append(head);
  text('p','Recognition only: no stats, items or credits. Grey silhouettes are still out there.',section).className='diary-note';
  const grid=document.createElement('div');grid.className='trophy-grid';section.append(grid);
  const detail=document.createElement('div');detail.className='trophy-detail';section.append(detail);
  const tiles=new Map<string,HTMLButtonElement>();
  const showDetail=(id:string):void=>{
    const trophy=TROPHY_CATALOG.find(value=>value.id===id);if(!trophy)return;
    const view=trophyView(trophy,trophyState,evidence);
    for(const [key,node] of tiles)node.setAttribute('aria-pressed',key===id?'true':'false');
    detail.replaceChildren();
    detail.dataset.trophyId=id;detail.dataset.locked=view.unlocked?'0':'1';
    detail.dataset.claimable=view.claimable?'1':'0';
    const icon=document.createElement('div');icon.className='trophy-detail__icon';icon.dataset.rarity=trophy.rarity;
    if(!view.unlocked)icon.dataset.locked='1';
    icon.append(trophyCanvas(trophy.icon,6));
    const copy=document.createElement('div');copy.className='trophy-detail__copy';
    text('h4',view.unlocked?trophy.name:'???',copy);
    text('p',view.unlocked?trophy.description:'Undiscovered. Keep walking; the world keeps its secrets until you arrive.',copy).className='trophy-detail__desc';
    const meta=document.createElement('dl');meta.className='trophy-detail__meta';
    const add=(key:string,value:string)=>{text('dt',key,meta);text('dd',value,meta);};
    add('RARITY',view.unlocked?TROPHY_RARITY_LABELS[trophy.rarity]:'UNKNOWN');
    if(view.unlocked)add('EVIDENCE',trophy.authority==='server'?'WORLD ACCOUNT':'THIS BROWSER');
    if(view.unlocked)add('FOUND',view.unlockedAt?new Date(view.unlockedAt).toLocaleDateString():'THIS VISIT');
    copy.append(meta);detail.append(icon,copy);
    const claim=document.createElement('button');claim.type='button';claim.className='trophy-detail__claim';
    if(!view.unlocked){claim.textContent='LOCKED';claim.disabled=true;}
    else if(!trophyClaimable(trophy,evidence)){
      claim.textContent=trophy.authority==='local'?'LOCAL ONLY · NO CLAIM':'NEEDS SERVER RECORD';claim.disabled=true;
    }else{
      claim.textContent=COMING_SOON_CLAIM_PROVIDER.label;
      claim.onclick=async()=>{
        claim.disabled=true;
        const outcome=await COMING_SOON_CLAIM_PROVIDER.claim(trophy);
        const note=text('p',outcome.message,detail);note.className='trophy-claim-note';
      };
    }
    detail.append(claim);
  };
  for(const trophy of TROPHY_CATALOG){
    const view=trophyView(trophy,trophyState,evidence);
    const tile=document.createElement('button');tile.type='button';
    tile.className='trophy-tile';tile.dataset.trophyId=trophy.id;
    tile.dataset.locked=view.unlocked?'0':'1';tile.dataset.rarity=view.unlocked?trophy.rarity:'locked';
    tile.dataset.claimable=view.claimable?'1':'0';
    tile.setAttribute('aria-pressed','false');
    tile.setAttribute('aria-label',view.unlocked?`${trophy.name}, ${TROPHY_RARITY_LABELS[trophy.rarity]}`:'Undiscovered trophy');
    tile.title=view.unlocked?trophy.name:'???';
    const art=document.createElement('span');art.className='trophy-tile__art';art.append(trophyCanvas(trophy.icon,3));
    const name=document.createElement('b');name.textContent=view.unlocked?trophy.name:'???';
    const rarity=document.createElement('small');rarity.textContent=view.unlocked?TROPHY_RARITY_LABELS[trophy.rarity]:'???';
    tile.append(art,name,rarity);
    tile.onclick=()=>showDetail(trophy.id);
    tiles.set(trophy.id,tile);grid.append(tile);
  }
  text('p','Server-recorded discoveries can become optional claims later. Ice-cave relics and duel marks stay in this browser and are never claim-eligible.',section).className='trophy-case__note';
  parent.append(section);
  const first=TROPHY_CATALOG.find(trophy=>trophyView(trophy,trophyState,evidence).unlocked)?.id??TROPHY_CATALOG[0]?.id;
  if(first)showDetail(first);
}
function noteInputBurst():void{
  const now=Date.now();
  if(now-lastInputBurstAt>3_000){lastInputBurstAt=now;activeInputBursts+=1;}
}
function durationLabel(seconds:number):string{
  const value=Math.max(0,Math.round(seconds));
  const hours=Math.floor(value/3_600),minutes=Math.floor(value%3_600/60);
  if(hours)return minutes?`${hours}h ${minutes}m`:`${hours}h`;
  if(minutes)return `${minutes}m`;
  return `${value}s`;
}
function resetLabel(iso:string):string{
  const ms=Date.parse(iso)-Date.now();
  if(!Number.isFinite(ms))return 'soon';
  if(ms<=0)return 'now';
  const hours=Math.floor(ms/3_600_000),minutes=Math.floor(ms%3_600_000/60_000);
  return hours?`${hours}h ${minutes}m`:`${Math.max(1,minutes)}m`;
}
function seasonChipText(progress:WorldProgress):string{
  const daily=progress.objectives.day.items.filter(item=>item.complete).length;
  return `SEASON ${progress.season.id.replace(/^season-/,'')} · LVL ${progress.season.level} · ${progress.season.points} PTS · DAILY ${daily}/${progress.objectives.day.items.length}`;
}
function updateSeasonChip():void{
  renderCharacterMenu();
  const chip=$<HTMLButtonElement>('hud-season');if(!chip)return;
  const progress=progressView;
  chip.hidden=!(farmSnapshot?.account?.signed_in===true&&progress);
  if(!progress||chip.hidden)return;
  chip.textContent=seasonChipText(progress);
  const daily=progress.objectives.day.items.filter(item=>item.complete).length;
  chip.title=`${progress.season.title} · ${daily}/${progress.objectives.day.items.length} daily objectives · ${progress.achievements.unlocked}/${progress.achievements.total} badges`;
  chip.dataset.seasonPoints=String(progress.season.points);
  chip.dataset.seasonLevel=String(progress.season.level);
  chip.dataset.seasonRef=progress.ref;
}
async function refreshProgress(force=false):Promise<WorldProgress|null>{
  if(!force&&progressRequest)return progressRequest;
  const request=loadProgress().then(progress=>{progressView=progress;updateSeasonChip();return progress;}).catch(()=>progressView).finally(()=>{progressRequest=null;});
  progressRequest=request;
  return request;
}
function objectiveRow(parent:HTMLElement,objective:SeasonObjective):void{
  const row=document.createElement('div');row.className='season-objective';row.dataset.complete=objective.complete?'1':'0';
  const head=text('p',`${objective.complete?'✓ ':'○ '}${objective.title}`,row);
  const score=text('span',`${objective.progress}/${objective.target} ${objective.unit} · +${objective.points} pts`,head);
  score.className='season-objective__score';
  const bar=document.createElement('i');bar.className='season-bar';
  const fill=document.createElement('b');fill.style.width=`${Math.min(100,Math.round(100*objective.progress/objective.target))}%`;bar.append(fill);
  row.append(bar);
  parent.append(row);
}
function achievementRow(parent:HTMLElement,achievement:AchievementView):void{
  const row=document.createElement('p');row.className='season-achievement';
  row.dataset.unlocked=achievement.unlocked?'1':'0';
  row.textContent=achievement.unlocked?`✓ ${achievement.name} · ${achievement.description}`:`○ ${achievement.name} · ${achievement.description} (${achievement.progress}/${achievement.target})`;
  parent.append(row);
}
function renderSeasonBoards(host:HTMLElement,progress:WorldProgress,expanded:boolean):void{
  text('p','Loading leaderboards…',host).className='season-loading';
  void loadProgressLeaderboards(expanded?5:3).then((board:LeaderboardView|null)=>{
    if(!host.isConnected||!board)return;
    host.replaceChildren();
    const boards=[{label:'SEASON POINTS',rows:board.boards.season}];
    if(expanded)boards.push({label:'SCOUTING',rows:board.boards.scouting},{label:'ARENA TABLES',rows:board.boards.arena});
    let rendered=0;
    for(const {label,rows} of boards){
      if(!rows.length)continue;
      rendered+=1;
      text('h4',label,host);
      const list=document.createElement('ol');list.className='season-leaderboard';
      for(const entry of rows){
        const li=document.createElement('li');if(entry.ref===progress.ref)li.className='is-you';
        text('b',`${entry.rank}. ${entry.display_name}${entry.ref===progress.ref?' (you)':''}`,li);
        const detail=label==='SCOUTING'?`${entry.scout_score} scouting pts · ${entry.scout_winners} winners`:`${entry.season_points} pts · lvl ${entry.level} · ${entry.achievements} badges`;
        text('span',detail,li);list.append(li);
      }
      host.append(list);
    }
    if(!rendered)text('p','No ranked play yet. Complete a daily objective to appear here.',host).className='diary-note';
    else text('p',`${board.totals.accounts} ranked account${board.totals.accounts===1?'':'s'} · server-verified season play only.`,host).className='season-note';
  });
}
function seasonSection(parent:HTMLElement,expanded:boolean):void{
  const signedIn=farmSnapshot?.account?.signed_in===true,progress=progressView;
  const panel=document.createElement('section');panel.className='diary-section season-panel';panel.dataset.section='season';
  parent.append(panel);
  text('h3',progress?`SEASON · ${progress.season.title.toUpperCase()}`:'SEASON & REWARDS',panel).className='season-title';
  if(!signedIn){
    text('p','Season goals, achievement badges and leaderboards are saved to a signed-in account. Guest play keeps its journal and trophy case in this browser.',panel).className='diary-note';
    return;
  }
  if(!progress){
    text('p','Loading your season…',panel).className='season-loading';
    return;
  }
  const score=document.createElement('div');score.className='season-score';
  text('strong',`LEVEL ${progress.season.level}`,score);
  text('span',`${progress.season.points} SEASON POINTS · ${progress.season.points_next} TO NEXT LEVEL`,score);
  panel.append(score);
  const levelBar=document.createElement('i');levelBar.className='season-bar season-bar--level';
  const levelFill=document.createElement('b');levelFill.style.width=`${Math.round(progress.season.level_progress*100)}%`;levelBar.append(levelFill);
  panel.append(levelBar);
  for(const [label,window] of [['DAILY',progress.objectives.day],['WEEKLY',progress.objectives.week]] as const){
    const block=document.createElement('div');block.className='season-objectives';
    text('h4',`${label} OBJECTIVES · RESETS IN ${resetLabel(window.resets_at).toUpperCase()}`,block);
    for(const item of window.items)objectiveRow(block,item);
    panel.append(block);
  }
  const achievements=document.createElement('div');achievements.className='season-achievements';
  text('h4',`ACHIEVEMENTS · ${progress.achievements.unlocked}/${progress.achievements.total}`,achievements);
  const shown=expanded?progress.achievements.items:progress.achievements.items.filter(item=>item.unlocked).slice(-4).reverse();
  if(!shown.length)text('p','Badges unlock as you harvest, explore and compete.',achievements).className='diary-note';
  else for(const achievement of shown)achievementRow(achievements,achievement);
  if(!expanded&&progress.achievements.total>progress.achievements.unlocked)text('p',`${progress.achievements.total-progress.achievements.unlocked} more badges to find.`,achievements).className='diary-note';
  panel.append(achievements);
  text('p',`VERIFIED ACTIVE PLAY · ${durationLabel(progress.activity.active_seconds.today)} today · ${durationLabel(progress.activity.active_seconds.week)} this week · ${durationLabel(progress.activity.active_seconds.total)} total`,panel).className='season-note';
  text('p',`Daily cap ${durationLabel(progress.activity.active_seconds.daily_cap)} · weekly cap ${durationLabel(progress.activity.active_seconds.weekly_cap)}. Active time needs real input; idle tabs do not count.`,panel).className='diary-note';
  text('p',`SURVIVAL SCOUTING · ${progress.scouting.matches} reports · ${progress.scouting.winners} winners called · ${progress.scouting.top3} top-3 · best score ${progress.scouting.best}`,panel).className='season-note';
  const host=document.createElement('div');host.className='season-boards';panel.append(host);
  renderSeasonBoards(host,progress,expanded);
  if(expanded)text('p','Farm, shared table and Survival scouting records are written by the world server. Rivalry records are account-synced. Active seconds are a bounded heartbeat, not an economic balance.',panel).className='diary-note';
}
const ELIGIBILITY_REASON:Record<string,string>={
  SIGN_IN_REQUIRED:'Sign in with a saved account to be evaluated.',
  NO_ACCOUNT:'No farm account yet.',
  NO_ACTIVITY:'No recent play recorded.',
  INACTIVE:'Play again within the campaign activity window.',
  PLAYTIME_BELOW_MINIMUM:'Below the campaign minimum play time.',
  GRIND_ACTIONS_BELOW_MINIMUM:'Below the campaign minimum farm activity.',
};
function renderRewardsPanel(panel:HTMLElement,rewards:RewardsView):void{
  text('h3','REWARDS & CAMPAIGNS',panel);
  text('p',`PROMOTIONAL INFERENCE CREDITS · ${rewards.claims.available_credits}`,panel).className='reward-balance';
  text('p',rewards.inference.promo_credit_note,panel).className='diary-note';
  for(const campaign of rewards.campaigns){
    const card=document.createElement('div');card.className='reward-campaign';card.dataset.status=campaign.status;
    const head=text('p',campaign.title,card);
    const badge=text('span',campaign.status==='active'?'ACTIVE':campaign.status==='paused'?'PAUSED':'NOT CONFIGURED',head);
    badge.className='reward-campaign__status';
    text('p',campaign.description,card).className='diary-note';
    const eligible=campaign.eligibility.eligible;
    text('p',eligible?'✓ Eligible at your last verified check.':`○ Not currently eligible · ${ELIGIBILITY_REASON[campaign.eligibility.reason]||campaign.eligibility.reason}`,card).className=eligible?'reward-eligible':'reward-ineligible';
    if(campaign.rewards.length){
      const list=document.createElement('ul');list.className='reward-tiers';
      for(const tier of campaign.rewards)text('li',`Rank ${tier.rank} · ${tier.credits} inference credits`,list);
      card.append(list);
    }
    panel.append(card);
  }
  text('h4','CLAIMED PROMOTIONAL CREDITS',panel);
  if(!rewards.claims.claimed.length)text('p','Nothing claimed yet. Campaign grants are issued by the server, never by this panel.',panel).className='diary-note';
  else{
    const list=document.createElement('ul');list.className='reward-claims';
    for(const claim of rewards.claims.claimed)text('li',`${claim.credits} inference credits · ${claim.status} · ${new Date(claim.claimed_at).toLocaleDateString()}${claim.reason?` · ${claim.reason}`:''}`,list);
    panel.append(list);
  }
  if(rewards.claims.pending.length)text('p',`${rewards.claims.pending.length} claim${rewards.claims.pending.length===1?'':'s'} pending review.`,panel).className='diary-note';
  if(rewards.events?.eligible_results.length){
    text('h4','EVENT RESULTS',panel);
    for(const event of rewards.events.eligible_results)text('p',`${event.title} · rank #${event.rank??'–'} · ${event.points} points`,panel).className='diary-entry is-found';
    text('p',rewards.events.note,panel).className='diary-note';
  }
  text('p','Only the server decides eligibility and grants. Nothing here is SOL, a token balance or a payout. Last Seat stays fully playable without claiming anything.',panel).className='diary-note';
}
function rewardsSection(parent:HTMLElement):void{
  const panel=document.createElement('section');panel.className='reward-panel';panel.dataset.section='rewards';
  parent.append(panel);
  if(farmSnapshot?.account?.signed_in!==true){
    text('h3','REWARDS & CAMPAIGNS',panel);
    text('p','Sign in to see verified season activity, campaign eligibility and any promotional inference credits. Guests never receive a fabricated balance here.',panel).className='diary-note';
    return;
  }
  text('p','Checking campaign rules and claims…',panel).className='season-loading';
  void loadRewards().then(rewards=>{
    if(!panel.isConnected)return;
    panel.replaceChildren();
    if(!rewards){text('h3','REWARDS & CAMPAIGNS',panel);text('p','Rewards are unavailable right now. Nothing has changed in your account.',panel).className='diary-note';return;}
    renderRewardsPanel(panel,rewards);
  });
}
async function showSeason():Promise<void>{
  const version=show('SEASON & REWARDS');
  text('p','Loading season progress…');
  await refreshProgress(true);
  if(!dialog.open||version!==interactionVersion)return;
  content.replaceChildren();
  seasonSection(content,true);
  rewardsSection(content);
}
/* ------------------------------ World events ------------------------------ */
let eventCountdownTimer=0;
function stopEventCountdown():void {if(eventCountdownTimer){window.clearInterval(eventCountdownTimer);eventCountdownTimer=0;}}
function startEventCountdown(version:number):void {
  stopEventCountdown();
  const paint=():void=>{
    if(!dialog.open||version!==interactionVersion){stopEventCountdown();return;}
    for(const node of content.querySelectorAll<HTMLElement>('[data-countdown-until]')){
      const until=Date.parse(node.dataset.countdownUntil||'');
      if(Number.isFinite(until))node.textContent=countdownLabel(until-Date.now());
    }
  };
  paint();eventCountdownTimer=window.setInterval(paint,1_000);
}
function eventShareText(event:WorldEventView):string {
  const you=event.you;
  return you
    ?`I ranked #${you.rank} in ${event.title} at Last Seat with ${you.points} points from scouting autonomous Arena agents.`
    :`${event.title} at Last Seat: ${event.participants} players scouted the autonomous Arena agents.`;
}
function eventShareCard(event:WorldEventView):HTMLElement {
  const card=document.createElement('div');card.className='event-share-card';
  text('p','EVENT RESULT CARD',card).className='event-share-card__eyebrow';
  text('h4',event.title,card);
  const you=event.you;
  text('p',you?`RANK #${you.rank} · ${you.points} PTS · ${you.winners} WINNER${you.winners===1?'':'S'} CALLED`:`${event.participants} PARTICIPANTS · ${event.scored_players} SCORED`,card).className='event-share-card__line';
  const leader=event.entries[0];
  text('p',`${leader?`Leader: ${leader.name} · ${leader.points} pts`:'No scored reports'} · ${new Date(event.ends_at).toLocaleDateString()}`,card).className='event-share-card__meta';
  const actions=document.createElement('div');actions.className='event-share-card__actions';
  const shareText=eventShareText(event);
  const copy=document.createElement('button');copy.type='button';copy.textContent='COPY RESULT';
  copy.onclick=()=>{void navigator.clipboard?.writeText(shareText).then(()=>{copy.textContent='COPIED ✓';window.setTimeout(()=>{copy.textContent='COPY RESULT';},1_600);}).catch(()=>{copy.textContent='COPY FAILED';});};
  const x=document.createElement('a');x.className='button';x.target='_blank';x.rel='noopener noreferrer';
  x.href=`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(location.origin+'/world')}`;
  x.textContent='SHARE ON X';
  actions.append(copy,x);card.append(actions);
  return card;
}
function eventStandings(event:WorldEventView):HTMLElement {
  const section=document.createElement('div');section.className='event-standings';
  const head=document.createElement('div');head.className='event-standings__head';
  for(const label of ['RANK','PLAYER','PTS','W','T3'])text('span',label,head);
  section.append(head);
  const rows=event.entries.slice(0,8);
  if(event.you&&event.you.rank>8)rows.push(event.you);
  for(const entry of rows){
    const row=document.createElement('div');row.className='event-standings__row';if(event.you&&entry.ref===event.you.ref)row.classList.add('is-you');
    text('span',`#${entry.rank}`,row);text('span',entry.name,row);text('span',String(entry.points),row);text('span',String(entry.winners),row);text('span',String(entry.top3),row);
    section.append(row);
  }
  if(!event.entries.length)text('p','No scored reports yet. Registered players appear after their first settled scouting report.',section).className='diary-note';
  return section;
}
function eventCard(event:WorldEventView,signedIn:boolean):HTMLElement {
  const section=document.createElement('section');section.className='diary-section event-card';
  section.dataset.eventId=event.id;section.dataset.status=event.status;
  const title=text('h3',event.title,section);
  const badge=text('span',event.status==='active'?'LIVE':event.status==='upcoming'?'UPCOMING':'COMPLETED',title);
  badge.className='event-card__status';
  text('p',event.description,section).className='event-card__description';
  const timing=document.createElement('p');timing.className='event-card__timing';
  timing.append(document.createTextNode(event.status==='active'?'ENDS IN ':event.status==='upcoming'?'STARTS IN ':'FINISHED '));
  if(event.status==='completed')timing.append(new Date(event.ends_at).toLocaleString());
  else{
    const span=document.createElement('span');span.dataset.countdownUntil=event.status==='active'?event.ends_at:event.starts_at;
    span.textContent=countdownLabel(Date.parse(span.dataset.countdownUntil)-Date.now());timing.append(span);
  }
  section.append(timing);
  text('p',`${event.participants} registered · ${event.scored_players} scored · no entry fee`,section).className='event-card__meta';
  const rules=document.createElement('details');rules.className='event-rules';text('summary','Rules',rules);
  for(const rule of event.rules)text('p',`· ${rule}`,rules);
  section.append(rules);
  if(event.status!=='completed'){
    if(!signedIn)text('p','Sign in to register and have your scouting reports count.',section).className='diary-note';
    else if(event.registered)text('p','✓ Registered. Your settled scouting reports now score for this event.',section).className='event-card__registered';
    else{
      const register=document.createElement('button');register.type='button';register.className='primary';register.textContent='REGISTER FOR THIS EVENT';
      register.onclick=()=>{register.disabled=true;void registerForEvent(event.id).then(()=>showEvents()).catch(error=>{register.disabled=false;text('p',error instanceof Error?error.message:'Registration failed',section).className='diary-note';});};
      section.append(register);
    }
  }
  section.append(eventStandings(event));
  if(event.status==='completed')section.append(eventShareCard(event));
  return section;
}
async function showEvents():Promise<void> {
  const version=show('WORLD EVENTS');
  text('p','Loading the event board…');
  try{
    const {signed_in,board,rewards}=await loadEventBoard();
    if(!dialog.open||version!==interactionVersion)return;
    content.replaceChildren();
    text('p','Recurring community competitions on the plaza board. Standings come only from server-verified activity; there is no betting or cash prize.',content).className='diary-summary';
    if(board.active)content.append(eventCard(board.active,signed_in));
    if(board.upcoming)content.append(eventCard(board.upcoming,signed_in));
    if(board.completed.length){
      text('h3','COMPLETED EVENTS',content);
      for(const event of board.completed)content.append(eventCard(event,signed_in));
    }
    text('p',rewards.note,content).className='diary-note';
    startEventCountdown(version);
  }catch(error){
    if(dialog.open&&version===interactionVersion)text('p',error instanceof Error?error.message:'The event board is unavailable');
  }
}
function showDiary():void {
  bestiaryKinds=new Set(loadBestiary());
  refreshTrophies(false);
  const evidence=currentTrophyEvidence();
  const completed=QUESTS.filter(quest=>diary.quests[quest.id]?.status==='complete').length;
  const recorded=new Set([...discoveries,...(farmSnapshot?.account?.discovery?.sites||[])]);
  const version=show('DIARY');
  seasonSection(content,false);
  text('p',`${recorded.size} of ${DISCOVERY_SITES.length} places found · ${diary.agents.length} agents met · ${bestiaryKinds.size} of ${CAVE_CREATURES.length} creatures recorded · ${completed} of ${QUESTS.length} quests complete · ${unlockedTrophyCount(trophyState,evidence)} of ${TROPHY_CATALOG.length} trophies.`).className='diary-summary';
  if(farmSnapshot?.account?.signed_in===true&&!progressView)void refreshProgress().then(progress=>{if(progress&&dialog.open&&version===interactionVersion&&$('interaction-title').textContent==='DIARY')showDiary();});
  renderTrophyCase(content,evidence);
  const places=document.createElement('section');places.className='diary-section';places.dataset.section='places';
  text('h3','PLACES',places);
  text('p','Interact with caves, ruins, shrines, passes and camps to add them here and to the minimap.',places).className='diary-note';
  appendDiscoveryRewards(places,recorded);
  const grid=document.createElement('div');grid.className='discovery-groups';places.append(grid);
  for(const group of discoveryGroups(recorded)){
    const section=document.createElement('section');section.className='discovery-group';
    section.dataset.kind=group.kind;section.dataset.count=`${group.discoveredCount}/${group.total}`;
    text('h3',`${group.label} · ${group.discoveredCount} / ${group.total}`,section);
    for(const entry of group.entries){
      const row=text('p',entry.discovered?`✓ ${entry.label}`:'??? · undiscovered',section);
      row.className=entry.discovered?'discovery-entry is-found':'discovery-entry is-unknown';
    }
    grid.append(section);
  }
  content.append(places);
  const quiet=EXPLORATION_SITES.filter(site=>site.hidden);
  if(quiet.length){
    const section=document.createElement('section');section.className='diary-section';section.dataset.section='secrets';
    const round=quietSigns(recorded);
    text('h3',`QUIET SIGNS · ${round.found} / ${round.total}`,section);
    text('p','Some places only reveal themselves to a visitor who stops and looks. Nothing marks them on the map.',section).className='diary-note';
    if(round.next)text('p',`NEXT · ${round.next.hint||round.next.label}`,section).className='diary-next-sign';
    else text('p','Every quiet sign answered. The groves keep no more riddles.',section).className='diary-next-sign is-complete';
    for(const site of quiet){
      const known=recorded.has(site.id);
      const row=text('p',known?`✓ ${site.label} · ${site.discovery}`:`? · ${site.hint||site.description}`,section);
      row.className=known?'diary-entry is-found':'diary-entry is-unknown';
    }
    content.append(section);
  }
  const agents=document.createElement('section');agents.className='diary-section';agents.dataset.section='agents';
  text('h3',`AGENTS MET · ${diary.agents.length}`,agents);
  if(!diary.agents.length)text('p','Talk to a visiting agent in the plaza to record them here.',agents).className='diary-note';
  for(const id of diary.agents){
    const profile=profiles.find(value=>value.id===id);
    text('p',profile?`✓ ${profile.name} · ${profile.strategy}`:`✓ Agent ${id}`,agents).className='diary-entry is-found';
  }
  const rivalryAgents=diary.agents.filter(id=>rivalryRecordFor(rivalryState,id).matches>0);
  text('h3','RIVALRY RPS RECORDS',agents);
  if(!rivalryAgents.length)text('p','Challenge any agent to begin a replayable match. Guest rivalry history stays in this browser; signed-in history follows your account.',agents).className='diary-note';
  for(const id of rivalryAgents){
    const name=profiles.find(value=>value.id===id)?.name??id;const record=rivalryRecordFor(rivalryState,id);
    const row=text('p',`${name} · ${record.matches} match${record.matches===1?'':'es'} · ${record.wins} wins · ${record.losses} losses · best streak ${record.bestStreak}`,agents);row.className='diary-entry is-found';
  }
  content.append(agents);
  const creatures=document.createElement('section');creatures.className='diary-section';creatures.dataset.section='creatures';
  text('h3',`CREATURES · ${bestiaryKinds.size} / ${CAVE_CREATURES.length}`,creatures);
  text('p','Enter a cave and meet its monsters. Sightings fill this page automatically.',creatures).className='diary-note';
  for(const creature of CAVE_CREATURES){
    const found=bestiaryKinds.has(creature.kind);
    text('p',found?`✓ ${creature.label} — ${creature.note}`:'??? · not yet encountered',creatures).className=found?'diary-entry is-found':'diary-entry is-unknown';
  }
  content.append(creatures);
  const quests=document.createElement('section');quests.className='diary-section';quests.dataset.section='quests';
  text('h3',`QUESTS · ${completed} / ${QUESTS.length}`,quests);
  text('p','Marlow in the plaza hands out harder work. Accepted quests stay here while you explore.',quests).className='diary-note';
  const source=diarySource();
  for(const quest of QUESTS){
    const record=diary.quests[quest.id],progress=questProgress(quest,source);
    const row=document.createElement('p');
    const state=record?.status==='complete'?'✓ COMPLETE':record?.status==='active'?progress.ready?'◆ READY TO TURN IN':`ACTIVE · ${progress.label}`:'AVAILABLE FROM MARLOW';
    row.textContent=`${quest.title} · ${state}`;
    row.className=record?.status==='complete'?'diary-entry is-found quest-complete':record?.status==='active'?'diary-entry is-found':'diary-entry is-unknown';
    quests.append(row);
  }
  content.append(quests);
  text('p','Diary entries are saved in this browser only. Quest rewards are paid once by the world server.',content).className='world-discovery-note';
}
function showTutorialSign():void{
  const version=show('LAST SEAT · FIELD GUIDE');
  let index=0,animating=false,direction:TutorialDirection=1,transitionStarted=0,lastFrame=0;
  const from=document.createElement('canvas'),to=document.createElement('canvas');
  for(const surface of [from,to]){surface.width=TUTORIAL_CANVAS.width;surface.height=TUTORIAL_CANVAS.height;}
  const stage=document.createElement('div');stage.className='tutorial-stage';stage.dataset.step='1';
  stage.setAttribute('role','group');stage.setAttribute('aria-label','Last Seat field guide slideshow');
  const frame=document.createElement('canvas');frame.width=TUTORIAL_CANVAS.width;frame.height=TUTORIAL_CANVAS.height;
  frame.className='tutorial-canvas';frame.tabIndex=0;frame.setAttribute('role','img');
  const controls=document.createElement('div');controls.className='tutorial-controls';
  const previous=document.createElement('button');previous.type='button';previous.className='tutorial-arrow tutorial-arrow--prev';
  previous.textContent='←';previous.setAttribute('aria-label','Previous step');
  const counter=document.createElement('span');counter.className='tutorial-counter';
  const next=document.createElement('button');next.type='button';next.className='tutorial-arrow tutorial-arrow--next';
  next.textContent='→';
  controls.append(previous,counter,next);stage.append(frame,controls);
  const dots=document.createElement('div');dots.className='tutorial-dots';dots.setAttribute('aria-hidden','true');stage.append(dots);
  content.append(stage);
  const caption=document.createElement('div');caption.className='tutorial-caption';caption.setAttribute('aria-live','polite');content.append(caption);
  text('p','You are reading the gold FIELD GUIDE sign on the south road out of the plaza. This is the full tutorial; Marlow by the fountain only hands out quests.').className='world-discovery-note';
  const eventsButton=document.createElement('button');eventsButton.type='button';eventsButton.className='tutorial-events';eventsButton.textContent='OPEN EVENT BOARD';
  eventsButton.onclick=()=>{dialog.close();void showEvents();};
  content.append(eventsButton);
  const renderCaption=():void=>{
    const slide=TUTORIAL_SLIDES[index]!;
    caption.replaceChildren();
    text('p',`${tutorialStepLabel(index)} · ${slide.eyebrow}`,caption).className='eyebrow';
    text('h3',slide.title,caption);
    text('p',slide.summary,caption).className='tutorial-summary';
    text('p',slide.body,caption);
    const points=document.createElement('ul');points.className='tutorial-points';
    for(const point of slide.points)text('li',point,points);
    caption.append(points);
    counter.textContent=`${index+1} / ${TUTORIAL_SLIDES.length}`;
    previous.disabled=index===0;
    next.setAttribute('aria-label',index===TUTORIAL_SLIDES.length-1?'Close guide':'Next step');
    stage.dataset.step=String(index+1);
    frame.setAttribute('aria-label',`Illustrated ${tutorialStepLabel(index).toLowerCase()}: ${slide.title}`);
    dots.replaceChildren();
    for(let dotIndex=0;dotIndex<TUTORIAL_SLIDES.length;dotIndex++){
      const dot=document.createElement('i');
      if(dotIndex===index)dot.className='is-current';else if(dotIndex<index)dot.className='is-past';
      dots.append(dot);
    }
  };
  const paint=(target:HTMLCanvasElement,targetIndex:number,time:number):void=>drawTutorialSlide(target,TUTORIAL_SLIDES[targetIndex]!,time);
  const paintCurrent=(time:number):void=>paint(frame,index,reducedMotion?0:time);
  const go=(target:number):void=>{
    const destination=Math.max(0,Math.min(TUTORIAL_SLIDES.length-1,target));
    if(destination===index)return;
    const fromContext=from.getContext('2d'),toContext=to.getContext('2d');
    if(!fromContext||!toContext)return;
    fromContext.clearRect(0,0,TUTORIAL_CANVAS.width,TUTORIAL_CANVAS.height);
    fromContext.drawImage(frame,0,0);
    direction=destination>index?1:-1;
    index=destination;
    toContext.clearRect(0,0,TUTORIAL_CANVAS.width,TUTORIAL_CANVAS.height);
    paint(to,index,reducedMotion?0:performance.now());
    renderCaption();
    if(reducedMotion){const context=frame.getContext('2d');if(context){context.clearRect(0,0,frame.width,frame.height);context.drawImage(to,0,0);}return;}
    transitionStarted=performance.now();animating=true;
  };
  previous.onclick=()=>go(index-1);
  next.onclick=()=>{if(index===TUTORIAL_SLIDES.length-1){dialog.close();return;}go(index+1);};
  let swipeStart:number|undefined;
  frame.addEventListener('pointerdown',event=>{swipeStart=event.clientX;frame.setPointerCapture(event.pointerId);});
  frame.addEventListener('pointercancel',()=>{swipeStart=undefined;});
  frame.addEventListener('pointerup',event=>{
    if(swipeStart===undefined)return;
    const distance=event.clientX-swipeStart;swipeStart=undefined;
    if(Math.abs(distance)<36)return;
    if(distance<0){if(index===TUTORIAL_SLIDES.length-1)dialog.close();else go(index+1);}
    else go(index-1);
  });
  tutorialNavigate=directionChange=>{
    if(directionChange>0&&index===TUTORIAL_SLIDES.length-1)return;
    go(index+directionChange);
  };
  tutorialActive=true;
  paintCurrent(0);renderCaption();
  window.requestAnimationFrame(()=>{if(dialog.open&&version===interactionVersion)frame.focus({preventScroll:true});});
  const loop=(now:number):void=>{
    if(version!==interactionVersion||!dialog.open)return;
    if(now-lastFrame>=32||animating){
      lastFrame=now;
      if(animating){
        const progress=Math.min(1,(now-transitionStarted)/TUTORIAL_TRANSITION_MS);
        drawTutorialTransition(frame,from,to,progress,direction);
        if(progress>=1){animating=false;paintCurrent(now);}
      }else paintCurrent(now);
    }
    window.requestAnimationFrame(loop);
  };
  window.requestAnimationFrame(loop);
}
async function completeQuest(quest:QuestDefinition,version:number):Promise<void>{
  const source=diarySource();
  const progress=questProgress(quest,source);
  if(!progress.ready)return;
  try{
    const response=await fetch('/api/world/quests/complete',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({quest_id:quest.id,evidence:questEvidence(quest,source),request_id:`quest-${quest.id}-${Date.now().toString(36)}`}),
      credentials:'same-origin',signal:AbortSignal.timeout(6000)});
    const result=await response.json().catch(()=>({})) as {error?:string;account?:FarmAccount};
    if(!response.ok)throw new Error(result.error||'Quest reward unavailable');
    mergeFarmAccount(result.account);
    diary=setQuestStatus(diary,quest.id,'complete');saveDiary(diary);updateQuestGiverMarker();
    farmHud.notice(`QUEST COMPLETE · ${quest.title.toUpperCase()} · +${quest.reward_credits} CR`,'good');
    if(dialog.open&&version===interactionVersion)questGiverBody(version);
  }catch(error){
    farmHud.notice(error instanceof Error?error.message.toUpperCase():'QUEST REWARD FAILED','warn');
    if(dialog.open&&version===interactionVersion)questGiverBody(version);
  }
}
function questGiverBody(version:number):void{
  content.replaceChildren();
  text('p','Marlow keeps the plaza\'s quest board. The work is hard, the roads are long, and the credits are real internal game credits.');
  const source=diarySource();
  for(const quest of QUESTS){
    const record=diary.quests[quest.id],progress=questProgress(quest,source);
    const card=document.createElement('section');card.className='quest-card';card.dataset.quest=quest.id;
    text('h3',quest.title,card);
    text('p',quest.description,card);
    text('p',quest.objective,card).className='quest-objective';
    text('p',`${progress.label} · REWARD ${quest.reward_credits} CR`,card).className='quest-meta';
    if(!record){
      const accept=document.createElement('button');accept.type='button';accept.className='primary';accept.textContent='Accept quest';
      accept.onclick=()=>{diary=setQuestStatus(diary,quest.id,'active');saveDiary(diary);updateQuestGiverMarker();questGiverBody(version);};
      card.append(accept);
    }else if(record.status==='active'&&progress.ready){
      const turn=document.createElement('button');turn.type='button';turn.className='primary';turn.textContent=`Turn in · +${quest.reward_credits} CR`;
      turn.onclick=()=>{turn.disabled=true;void completeQuest(quest,version);};
      card.append(turn);
    }else if(record.status==='active'){
      text('p','In progress. Return when the diary records it.',card).className='quest-note';
    }else{
      text('p','✓ Completed',card).className='quest-complete';
    }
    content.append(card);
  }
  text('p','Rewards are paid once by the world server. Progress in the diary is saved in this browser.',content).className='world-discovery-note';
}
function showQuestGiver():void{
  const version=show('MARLOW · QUEST GIVER');
  questGiverBody(version);
}
function showDiscoveries():void {
  show('DISCOVERIES');
  text('p',`${discoveries.size} of ${DISCOVERY_SITES.length} landmarks recorded. Interact with caves, ruins, shrines, passes and camps to add them to this journal and the minimap.`);
  const recorded=new Set([...discoveries,...(farmSnapshot?.account?.discovery?.sites||[])]);
  appendDiscoveryRewards(content,recorded);
  const grid=document.createElement('div');grid.className='discovery-groups';content.append(grid);
  for(const group of discoveryGroups(recorded)){
    const section=document.createElement('section');section.className='discovery-group';
    section.dataset.kind=group.kind;section.dataset.count=`${group.discoveredCount}/${group.total}`;
    text('h3',`${group.label} · ${group.discoveredCount} / ${group.total}`,section);
    for(const entry of group.entries){
      const row=text('p',entry.discovered?`✓ ${entry.label}`:'??? · undiscovered',section);
      row.className=entry.discovered?'discovery-entry is-found':'discovery-entry is-unknown';
    }
    grid.append(section);
  }
  text('p','Browser journal history stays in this browser; reward progress and claimed credits are saved on your world account.',content).className='world-discovery-note';
}
async function flushSavedProfile():Promise<void>{
  if(!savedProfileDirty||!farmSnapshot?.account?.signed_in)return;
  savedProfileDirty=false;
  try{await farmClient.saveProfile(player.spriteId,{...player.position},player.appearance??null);}
  catch{savedProfileDirty=true;}
}
function scheduleSavedProfile():void{
  if(savedProfileTimer||!farmSnapshot?.account?.signed_in)return;
  savedProfileTimer=window.setTimeout(()=>{savedProfileTimer=0;void flushSavedProfile();},8_000);
}
function updateWorldLabel():void {
  const others=remotePlayers.size,visitorLabel=others===1?'other visitor':'other visitors';
  canvas.setAttribute('aria-label',`Agent town with ${npcs.length} visiting agents, ${externalAgents.length} external agents in the plaza and ${others} ${visitorLabel} online. Agents fighting are inside the Arena. ${city?'Use WASD to walk, drag or use left and right arrows to look.':'Use WASD or arrow keys, or click the ground to move.'} Press E to interact. Free table southwest; arena statistics south.`);
}
function updateConnectionLabel():void {
  updateWorldLabel();
  if(!entered){setConnectionText('WORLD · AWAITING ENTRY');return;}
  const presenceText=presenceState==='connected'?'ONLINE':presenceState==='reconnecting'?'RECONNECTING':presenceState==='closed'?'OFFLINE':'CONNECTING';
  setConnectionText(`WORLD ${presenceText} · ${remotePlayers.size+1} HERE`);
}
function setConnectionText(text:string):void {
  if(preview)text='OFFLINE PREVIEW';
  if(connection.textContent!==text)connection.textContent=text;
}
function schedulePresenceReconnectLabel():void {
  if(presenceStateTimer||stopped)return;
  presenceStateTimer=window.setTimeout(()=>{
    presenceStateTimer=0;
    if(stopped||presenceState==='connected')return;
    presenceState='reconnecting';updateConnectionLabel();
  },1_800);
}
function settlePresenceState(state:'connected'|'closed'):void {
  if(presenceStateTimer){window.clearTimeout(presenceStateTimer);presenceStateTimer=0;}
  presenceState=state;
  if(state==='connected')presenceEverConnected=true;
  updateConnectionLabel();
}
function syncRemotePlayers(snapshot:PresenceSnapshot):void {
  const next=new Set<string>(),ownId=presenceClient?.player_id;
  for(const value of snapshot.players){
    if(value.player_id===ownId){visitorName=value.display_name||'human';continue;}
    const id=`presence:${value.player_id}`;next.add(id);
    remoteRefs.set(id,value.profile_ref||null);
    const facing=value.direction==='up'||value.direction==='left'||value.direction==='right'?value.direction:'down';
    const spriteId=AVATARS.includes(value.avatar)?value.avatar:'visitor_starter';
    const appearance=parseAppearance(value.appearance);
    const current=remotePlayers.get(id);
    if(current){
      current.actor.name=value.display_name||`Watcher ${value.player_id.slice(-4).toUpperCase()}`;current.actor.spriteId=spriteId;current.actor.appearance=appearance;
      current.actor.facing=facing;current.actor.movementState=value.animation_state==='walk'?'walking':'idle';current.actor.activity=value.activity;
      current.target={...value.position};
    }else{
      remotePlayers.set(id,{target:{...value.position},actor:{id,type:'human',name:value.display_name||`Watcher ${value.player_id.slice(-4).toUpperCase()}`,
        position:{...value.position},facing,movementState:value.animation_state==='walk'?'walking':'idle',spriteId,appearance,activity:value.activity,recentWinner:false}});
    }
  }
  for(const id of remotePlayers.keys())if(!next.has(id)){remotePlayers.delete(id);remoteRefs.delete(id);}
  syncCanonicalAgents(snapshot.agents);
  syncExternalAgents(snapshot.external_agents||[]);
  updateConnectionLabel();
}
function syncCanonicalAgents(agents:PresenceAgent[]):void {
  const next=new Set<string>();
  for(const value of agents){
    next.add(value.agent_id);
    const actor=npcs.find(npc=>npc.agentId===value.agent_id);
    const sprite=SPRITES.find(candidate=>candidate.sheet==='/'+value.sprite);
    const facing=value.direction==='up'||value.direction==='left'||value.direction==='right'?value.direction:'down';
    if(actor){
      actor.name=value.display_name;actor.spriteId=sprite?.id||actor.spriteId;actor.facing=facing;
      actor.movementState=value.animation_state==='walk'?'walking':'idle';actor.activity=value.activity;actor.recentWinner=value.recent_winner;
    }else{
      npcs.push({id:'npc-'+value.agent_id,type:'npc',agentId:value.agent_id,name:value.display_name,position:{...value.position},facing,
        movementState:value.animation_state==='walk'?'walking':'idle',spriteId:sprite?.id||'founder',activity:value.activity,activityState:'wander',recentWinner:value.recent_winner});
    }
    if((labPinnedAgents.get(value.agent_id)||0)<=performance.now())agentTargets.set(value.agent_id,{...value.position});
  }
  for(let index=npcs.length-1;index>=0;index--){
    const id=npcs[index]!.agentId;
    if(id&&!next.has(id)&&(labPinnedAgents.get(id)||0)<=performance.now()){agentTargets.delete(id);npcs.splice(index,1);}
  }
}
function syncExternalAgents(agents:PresenceExternalAgent[]):void {
  const next=new Set<string>();
  for(const value of agents){
    next.add(value.agent_id);
    const facing=value.direction==='up'||value.direction==='left'||value.direction==='right'?value.direction:'down';
    const sprite=SPRITES.find(candidate=>candidate.sheet==='/'+value.sprite);
    const movementState=value.animation_state==='walk'?'walking':'idle';
    const name=`AGENT #${value.display_name}`;
    externalTargets.set(value.agent_id,{...value.position});
    const existing=externalAgents.find(actor=>actor.agentId===value.agent_id);
    if(existing){existing.name=name;existing.agentAppearance=value.appearance;existing.facing=facing;existing.movementState=movementState;existing.spriteId=sprite?.id||existing.spriteId;existing.activity=value.activity;}
    else externalAgents.push({id:'external-'+value.agent_id,type:'external_agent',agentId:value.agent_id,name,position:{...value.position},agentAppearance:value.appearance,facing,movementState,spriteId:sprite?.id||'observer',activity:value.activity,activityState:'wander',recentWinner:false});
  }
  for(let index=externalAgents.length-1;index>=0;index--)if(!next.has(externalAgents[index]!.agentId!)){externalTargets.delete(externalAgents[index]!.agentId!);externalAgents.splice(index,1);}
}
function presenceError(client:WorldPresenceClient):void {
  if(stopped||presenceClient!==client)return;
  schedulePresenceReconnectLabel();
  if(presenceReconnect)return;
  presenceReconnect=window.setTimeout(()=>{presenceReconnect=0;connectPresence(client);},1_200);
}
function connectPresence(client:WorldPresenceClient):Promise<void> {
  if(stopped||presenceClient!==client||presenceConnecting)return Promise.resolve();
  presenceConnecting=true;
  // Reconnects keep the last visible ONLINE label; only the first join shows CONNECTING.
  const firstJoin=!presenceEverConnected;
  if(firstJoin){presenceState='connecting';updateConnectionLabel();}
  return client.connect().then(async snapshot=>{
    // The server position is authoritative. On a fresh page load it may be
    // ahead of the locally saved spawn (refresh, saved profile, another tab),
    // so adopt it instead of sending rejected catch-up moves from stale state.
    const self=snapshot.players.find(value=>value.player_id===client.player_id);
    if(firstJoin&&self&&Math.hypot(self.position.x-player.position.x,self.position.y-player.position.y)>1){
      if(restartCafe&&city){
        // Only an explicit localhost replay may replace a live visitor's position.
        await client.restore(player.position,player.spriteId,player.appearance??null,player.facing);
      }else{
        player.position={...self.position};persist();
      }
    }
    settlePresenceState('connected');lastPresenceMoveState=`${player.position.x},${player.position.y},${player.facing},${player.movementState}`;
  })
    .catch(()=>presenceError(client)).finally(()=>{presenceConnecting=false;});
}
function startPresence():Promise<void> {
  if(preview||!entered||stopped||presenceClient)return Promise.resolve();
  let client:WorldPresenceClient,heartbeatFailures=0;
  client=new WorldPresenceClient({avatar:player.spriteId,appearance:player.appearance??null,position:{...player.position},direction:player.facing,activity:player.activity,
    onPlayers:syncRemotePlayers,onQuickChat:receiveQuickChat,onChallenge:receiveChallengeUpdate,onSocial:receiveSocialEvent,onConnection:state=>{
      if(presenceClient!==client)return;
      chatStreamDot.dataset.state=state==='connected'?'connected':state==='reconnecting'?'reconnecting':'closed';
      if(state==='connected'){void refreshChatHistory('global');void refreshChatHistory('nearby');}
      if(state==='reconnecting'){schedulePresenceReconnectLabel();return;}
      settlePresenceState(state==='closed'?'closed':'connected');
    }});
  presenceClient=client;const joined=connectPresence(client);
  presenceHeartbeat=window.setInterval(()=>{
    if(presenceClient!==client||presenceConnecting)return;
    void client.heartbeat(player.activity).then(()=>{heartbeatFailures=0;},()=>{heartbeatFailures+=1;if(heartbeatFailures>=3)presenceError(client);});
  },2_000); // Leave headroom above the server's 1 s heartbeat minimum.
  return joined;
}
async function leavePresence():Promise<void> {
  const client=presenceClient;if(!client)return;
  presenceClient=undefined;
  if(presenceStateTimer){window.clearTimeout(presenceStateTimer);presenceStateTimer=0;}
  settlePresenceState('closed');
  if(presenceHeartbeat)window.clearInterval(presenceHeartbeat);presenceHeartbeat=0;
  if(presenceReconnect)window.clearTimeout(presenceReconnect);presenceReconnect=0;
  remotePlayers.clear();updateConnectionLabel();
  try{await client.leave();}catch{client.close();}
}
function resetInput():void {keyboard?.reset();touch?.reset();moveTarget=null;targetStuckMs=0;}
/** Closest human inside the server's quick-chat radius, if any. */
function quickChatNeighbour():{actor:WorldActor;position:{x:number;y:number};distance:number}|null {
  let best:{actor:WorldActor;position:{x:number;y:number};distance:number}|null=null;
  for(const remote of remotePlayers.values()){
    const distance=Math.hypot(remote.actor.position.x-player.position.x,remote.actor.position.y-player.position.y);
    if(distance<=QUICK_CHAT_RADIUS&&(!best||distance<best.distance))best={actor:remote.actor,position:remote.actor.position,distance};
  }
  return best;
}
function canQuickChat():boolean {return entered&&!stopped&&!!presenceClient&&presenceState==='connected'&&!dialog.open&&!character.open&&quickChatNeighbour()!==null;}
function positionQuickChatWheel():void {
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const scale=Math.min(1.5,rect.width/400);
  const x=city?rect.width/2:(player.position.x-camera.x)*scale,y=city?rect.height*.65:(player.position.y-camera.y)*scale;
  const width=quickChatWheel.offsetWidth||300,height=quickChatWheel.offsetHeight||220;
  quickChatWheel.style.left=`${Math.min(Math.max(8,x-width/2),Math.max(8,rect.width-width-8))}px`;
  quickChatWheel.style.top=`${Math.min(Math.max(8,y-height-22),Math.max(8,rect.height-height-8))}px`;
}
const DIRECTION_GLYPH:Record<QuickChatDirection,string>={up:'↑',right:'→',down:'↓',left:'←'};
function renderQuickChatOptions():void {
  quickChatOptions.replaceChildren();
  for(const phrase of quickChatPhrases(quickChatPage)){
    // Sword Duel is issued at the Colosseum interaction, never from the wheel.
    if(phrase.id==='sword')continue;
    const button=document.createElement('button');button.type='button';button.className='quick-chat__option';
    button.dataset.phrase=phrase.id;button.dataset.direction=phrase.direction;button.dataset.page=phrase.page;
    button.setAttribute('aria-keyshortcuts',`Arrow${phrase.direction.charAt(0).toUpperCase()}${phrase.direction.slice(1)}`);
    if(phrase.challenge)button.classList.add('is-challenge');
    const arrow=document.createElement('span');arrow.className='quick-chat__arrow';arrow.setAttribute('aria-hidden','true');arrow.textContent=DIRECTION_GLYPH[phrase.direction];
    const label=document.createElement('span');label.className='quick-chat__phrase';label.textContent=phrase.text;
    button.append(arrow,label);quickChatOptions.append(button);
  }
  quickChatPageButton.textContent=`${QUICK_CHAT_PAGE_LABEL[quickChatPage]} ▸`;
  quickChatPageButton.dataset.page=quickChatPage;
}
function switchQuickChatPage():void {
  quickChatPage=nextQuickChatPage(quickChatPage);
  renderQuickChatOptions();
  quickChatOptions.querySelector<HTMLButtonElement>('.quick-chat__option')?.focus({preventScroll:true});
}
function openQuickChat():boolean {
  if(quickChatOpen)return true;
  if(quickChatSending||!canQuickChat())return false;
  quickChatOpen=true;
  quickChatNote.textContent=touchFirst?'CHOOSE A PHRASE · PAGE TOGGLE':'HOLD E · Q SWITCHES PAGE';
  for(const option of quickChatWheel.querySelectorAll<HTMLButtonElement>('.quick-chat__option'))option.disabled=false;
  quickChatRoot.hidden=false;quickChatRoot.setAttribute('aria-hidden','false');
  positionQuickChatWheel();
  quickChatWheel.querySelector<HTMLButtonElement>('.quick-chat__option')?.focus({preventScroll:true});
  return true;
}
function closeQuickChat(restoreFocus=true):void {
  if(!quickChatOpen)return;
  quickChatOpen=false;
  quickChatRoot.hidden=true;quickChatRoot.setAttribute('aria-hidden','true');
  for(const option of quickChatWheel.querySelectorAll<HTMLButtonElement>('.quick-chat__option'))option.classList.remove('is-selected');
  if(restoreFocus&&entered&&!stopped&&!dialog.open&&!character.open)canvas.focus({preventScroll:true});
}
/** Releasing a held E without a direction cancels the selector. */
function closeQuickChatFromHold():void {if(quickChatOpen)closeQuickChat();}
function flashQuickChatNotice(message:string):void {
  if(quickChatNoticeTimer)window.clearTimeout(quickChatNoticeTimer);
  quickChatNotice.textContent=message;quickChatNotice.hidden=false;
  quickChatNoticeTimer=window.setTimeout(()=>{quickChatNotice.hidden=true;quickChatNoticeTimer=0;},1_500);
}
function quickChatName(playerId:string,own:boolean):string {
  if(own)return 'YOU';
  return (remotePlayers.get(`presence:${playerId}`)?.actor.name||'VISITOR').toUpperCase();
}
function positionQuickChatBubble(element:HTMLDivElement,position:{x:number;y:number}):void {
  const rect=canvas.getBoundingClientRect();
  const scale=Math.min(1.5,rect.width/400);
  if(city){
    const p=city.project(position,rect);
    element.hidden=!p;
    if(p){element.style.left=p.x+'px';element.style.top=p.y+'px';}
    return;
  }
  element.style.left=`${(position.x-camera.x)*scale}px`;
  element.style.top=`${(position.y-camera.y)*scale-48}px`;
}
function showQuickChatBubble(chat:PresenceQuickChat,position:{x:number;y:number},own:boolean):void {
  const current=quickChatBubbleElements.get(chat.player_id);
  if(current){current.element.remove();quickChatBubbleElements.delete(chat.player_id);}
  const element=document.createElement('div');element.className='quick-chat__bubble';
  const author=document.createElement('b');author.textContent=quickChatName(chat.player_id,own);
  const phrase=document.createElement('span');phrase.textContent=chat.text;
  element.append(author,phrase);quickChatBubbles.append(element);positionQuickChatBubble(element,position);
  const now=performance.now();
  quickChatBubbleElements.set(chat.player_id,{element,expiresAt:now+QUICK_CHAT_BUBBLE_MS,removeAt:now+QUICK_CHAT_BUBBLE_MS+QUICK_CHAT_BUBBLE_EXIT_MS,leaving:false});
  requestAnimationFrame(()=>element.classList.add('is-visible'));
}
/** Nearby humans only: the server relays to the world, the client keeps it local. */
function receiveQuickChat(chat:PresenceQuickChat):void {
  if(stopped)return;
  const own=chat.player_id===presenceClient?.player_id;
  const position=own?player.position:remotePlayers.get(`presence:${chat.player_id}`)?.actor.position;
  if(!position)return;
  if(!own&&Math.hypot(position.x-player.position.x,position.y-player.position.y)>QUICK_CHAT_VISIBLE_RADIUS)return;
  showQuickChatBubble(chat,position,own);
}
/* ------------------------------- Social chat ------------------------------- */
const chatRoot=$<HTMLElement>('world-chat'),chatToggle=$<HTMLButtonElement>('chat-toggle'),chatPanel=$<HTMLElement>('chat-panel'),
  chatLog=$<HTMLOListElement>('chat-log'),chatForm=$<HTMLFormElement>('chat-form'),chatInput=$<HTMLInputElement>('chat-input'),
  chatSend=$<HTMLButtonElement>('chat-send'),chatStatus=$<HTMLElement>('chat-status'),chatFriends=$<HTMLElement>('chat-friends'),
  chatOnline=$<HTMLElement>('chat-online'),chatUnread=$<HTMLElement>('chat-unread'),chatStreamDot=$<HTMLElement>('chat-stream');
type ChatTab=ChatChannel|'friends';
let chatOpen=false,chatTab:ChatTab='global',chatMessages:ChatMessage[]=[],chatSeen=new Set<string>(),chatLastSeq=0,
  chatUnreadCount=0,chatMe:SocialMe|null=null,chatRef:string|null=null,chatHistoryRequest=0;
const CHAT_LIMIT=120;
function chatClock(at:string):string {
  const date=new Date(at);
  return Number.isFinite(date.getTime())?`${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`:'--:--';
}
function setChatStatus(value:string):void {chatStatus.textContent=value;}
function setChatOnline(online:{players:number;agents:number;total:number}|null):void {
  if(online)chatOnline.textContent=`${online.players} VISITOR${online.players===1?'':'S'} · ${online.agents} AGENT${online.agents===1?'':'S'}`;
}
function updateChatUnread():void {
  chatUnread.hidden=chatUnreadCount<=0;chatUnread.textContent=String(Math.min(99,chatUnreadCount));
  chatToggle.setAttribute('aria-label',chatUnreadCount?`World chat, ${chatUnreadCount} unread`:'World chat');
}
function chatLine(message:ChatMessage):HTMLLIElement {
  const line=document.createElement('li');
  line.className=`world-chat__line world-chat__line--${message.speaker}${message.mine?' is-mine':''}`;
  line.dataset.id=message.id;
  if(message.speaker==='npc'){
    const badge=document.createElement('b');badge.className='world-chat__npc';badge.textContent=`◆ ${message.sender?.name||'NPC'} · NPC`;
    const body=document.createElement('span');body.textContent=message.text;
    line.append(badge,body);
  }else{
    const author=document.createElement('button');author.type='button';author.className='world-chat__author';author.textContent=message.sender?.name||'Visitor';
    if(message.sender?.ref)author.onclick=()=>void openProfile(message.sender!.ref);
    const body=document.createElement('span');body.textContent=message.text;
    line.append(author,body);
  }
  const time=document.createElement('time');time.dateTime=message.at;time.textContent=chatClock(message.at);line.append(time);
  return line;
}
function renderChatLog():void {
  const channel:ChatChannel=chatTab==='nearby'?'nearby':'global';
  chatLog.replaceChildren(...chatMessages.filter(message=>message.channel===channel).slice(-CHAT_LIMIT).map(chatLine));
  chatLog.scrollTop=chatLog.scrollHeight;
}
function rememberChat(message:ChatMessage):boolean {
  if(!message||typeof message.id!=='string'||chatSeen.has(message.id))return false;
  chatSeen.add(message.id);chatMessages.push(message);chatMessages=chatMessages.slice(-400);
  if(chatSeen.size>800)chatSeen=new Set(chatMessages.map(item=>item.id));
  chatLastSeq=Math.max(chatLastSeq,message.seq||0);
  return true;
}
/** Short-lived bubble above the speaker, reusing the quick-chat overlay. */
function chatBubble(message:ChatMessage):void {
  if(message.speaker!=='player'||!message.presence_id)return;
  const own=message.presence_id===presenceClient?.player_id;
  const position=own?player.position:remotePlayers.get(`presence:${message.presence_id}`)?.actor.position;
  if(!position)return;
  if(!own&&Math.hypot(position.x-player.position.x,position.y-player.position.y)>QUICK_CHAT_VISIBLE_RADIUS*1.6)return;
  const element=document.createElement('div');element.className='quick-chat__bubble world-chat__bubble';
  const author=document.createElement('b');author.textContent=own?'YOU':(message.sender?.name||'VISITOR').toUpperCase();
  const phrase=document.createElement('span');phrase.textContent=message.text.length>90?`${message.text.slice(0,87)}…`:message.text;
  element.append(author,phrase);quickChatBubbles.append(element);positionQuickChatBubble(element,position);
  requestAnimationFrame(()=>element.classList.add('is-visible'));
  window.setTimeout(()=>{element.classList.remove('is-visible');window.setTimeout(()=>element.remove(),260);},5_500);
}
function receiveChatMessage(message:ChatMessage):void {
  if(!rememberChat(message))return;
  chatBubble(message);
  const visible=chatOpen&&chatTab!=='friends'&&chatTab===message.channel;
  if(visible)renderChatLog();
  if(!message.mine&&!visible){chatUnreadCount+=1;updateChatUnread();}
  if(visible)void markChatRead(message.channel,message.id);
}
async function refreshChatHistory(channel:ChatChannel,after=0):Promise<void> {
  const request=++chatHistoryRequest;
  try{
    const history=await loadChatHistory(channel,after);
    if(request!==chatHistoryRequest)return;
    for(const message of history.messages)rememberChat(message);
    setChatOnline(history.online);
    if(chatOpen&&chatTab===channel)renderChatLog();
  }catch{setChatStatus('Chat is reconnecting…');}
}
function openChat(tab?:ChatTab):void {
  chatOpen=true;chatRoot.dataset.open='true';chatPanel.hidden=false;chatToggle.setAttribute('aria-expanded','true');
  chatUnreadCount=0;updateChatUnread();
  const next=tab||chatTab;
  void setChatTab(next);
}
function closeChat():void {
  if(!chatOpen)return;
  chatOpen=false;chatRoot.dataset.open='false';chatPanel.hidden=true;chatToggle.setAttribute('aria-expanded','false');
  if(entered&&!stopped&&!dialog.open&&!character.open)canvas.focus({preventScroll:true});
}
async function setChatTab(tab:ChatTab):Promise<void> {
  chatTab=tab;
  for(const button of chatRoot.querySelectorAll<HTMLElement>('[data-chat-tab]'))button.setAttribute('aria-selected',String(button.dataset.chatTab===tab));
  chatLog.hidden=tab==='friends';chatFriends.hidden=tab!=='friends';chatForm.hidden=tab==='friends';
  if(tab==='friends'){await refreshSocialMe();renderFriends();}
  else{
    renderChatLog();await refreshChatHistory(tab);
    const last=[...chatMessages].reverse().find(message=>message.channel===tab);
    if(last&&chatMe)void markChatRead(tab,last.id);
  }
  if(chatOpen&&tab!=='friends')chatInput.focus({preventScroll:true});
}
async function refreshSocialMe():Promise<SocialMe|null> {
  try{
    const view=await loadSocialMe();chatMe=view.me;chatRef=view.ref||view.me?.ref||null;setChatOnline(view.online);
    chatInput.disabled=!view.me;chatSend.disabled=!view.me;
    chatInput.placeholder=view.me?'Message the world…':'Sign in to send messages…';
    return view.me;
  }catch{return chatMe;}
}
function friendRow(person:{ref:string;name:string;online:boolean}, actions:Array<[string,()=>void]>):HTMLElement {
  const row=document.createElement('div');row.className='world-chat__friend';row.dataset.online=person.online?'1':'0';
  const name=document.createElement('button');name.type='button';name.className='world-chat__friend-name';name.textContent=person.name;name.onclick=()=>void openProfile(person.ref);
  const dot=document.createElement('span');dot.className='world-chat__friend-dot';dot.textContent=person.online?'● ONLINE':'○ OFFLINE';
  const controls=document.createElement('span');controls.className='world-chat__friend-actions';
  for(const [label,handler] of actions){const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=handler;controls.append(button);}
  row.append(name,dot,controls);
  return row;
}
function renderFriends():void {
  chatFriends.replaceChildren();
  if(!chatMe){
    const note=document.createElement('p');note.className='world-chat__empty';note.textContent='Sign in to keep a friend list. Click a player name to open their profile and add them.';
    chatFriends.append(note);
    return;
  }
  const section=(title:string,people:Array<{ref:string;name:string;online:boolean}>,actions:(person:{ref:string;name:string;online:boolean})=>Array<[string,()=>void]>):void=>{
    if(!people.length)return;
    const heading=document.createElement('h4');heading.textContent=title;chatFriends.append(heading);
    for(const person of people)chatFriends.append(friendRow(person,actions(person)));
  };
  section('FRIENDS',chatMe.friends,person=>[
    ['CHALLENGE',()=>void challengeFriend(person.ref)],
    ['INVITE ARENA',()=>void inviteFriendToArena(person.ref)],
    ['INVITE EVENT',()=>void inviteFriendToArena(person.ref,'event')],
    ['REMOVE',()=>void friendAction('remove',person.ref).then(refreshAfterSocial)],
  ]);
  section('REQUESTS',chatMe.incoming,person=>[
    ['ACCEPT',()=>void friendAction('accept',person.ref).then(refreshAfterSocial)],
    ['DECLINE',()=>void friendAction('decline',person.ref).then(refreshAfterSocial)],
  ]);
  section('SENT',chatMe.outgoing,person=>[['CANCEL',()=>void friendAction('decline',person.ref).then(refreshAfterSocial)]]);
  section('BLOCKED',chatMe.blocked,person=>[['UNBLOCK',()=>void relationAction('unblock',person.ref).then(refreshAfterSocial)]]);
  section('MUTED',chatMe.muted,person=>[['UNMUTE',()=>void relationAction('unmute',person.ref).then(refreshAfterSocial)]]);
  if(!chatMe.friends.length&&!chatMe.incoming.length&&!chatMe.outgoing.length&&!chatMe.blocked.length&&!chatMe.muted.length){
    const note=document.createElement('p');note.className='world-chat__empty';note.textContent='No friends yet. Walk near another visitor, click their name, and send a request.';
    chatFriends.append(note);
  }
  const settings=document.createElement('div');settings.className='world-chat__settings';
  for(const [key,label] of [['share_activity','Share my activity'],['show_online','Show me online']] as const){
    const toggle=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.checked=chatMe.settings[key];
    input.onchange=()=>void updateSocialSettings({[key]:input.checked}).then(result=>{chatMe=result.me;renderFriends();});
    toggle.append(input,document.createTextNode(` ${label}`));settings.append(toggle);
  }
  chatFriends.append(settings);
}
function refreshAfterSocial(result:{me:SocialMe}):void {chatMe=result.me;renderFriends();}
async function challengeFriend(ref:string):Promise<void> {
  const entry=[...remoteRefs.entries()].find(([,value])=>value===ref);
  if(!entry||!presenceClient){setChatStatus('Move near your friend to challenge them.');return;}
  const target=remotePlayers.get(entry[0])?.actor.position;
  if(!target||Math.hypot(target.x-player.position.x,target.y-player.position.y)>QUICK_CHAT_RADIUS){setChatStatus('Move closer to your friend to challenge them.');return;}
  try{await presenceClient.sendQuickChat('tictactoe',entry[0].slice('presence:'.length));setChatStatus('Challenge sent.');}
  catch(error){setChatStatus(error instanceof Error?error.message:'Challenge failed');}
}
async function inviteFriendToArena(ref:string,kind:'arena'|'event'='arena'):Promise<void> {
  try{const result=await inviteFriend(ref,kind);setChatStatus(result.sent?`${kind==='arena'?'Arena':'Event'} invite sent.`:'They are offline right now.');}
  catch(error){setChatStatus(error instanceof Error?error.message:'Invite failed');}
}
function profileAction(label:string,handler:()=>void,kind=''):HTMLButtonElement {
  const button=document.createElement('button');button.type='button';button.textContent=label;if(kind)button.className=kind;button.onclick=handler;return button;
}
async function openProfile(ref:string):Promise<void> {
  const version=show('PLAYER PROFILE');
  text('p','Loading public profile…');
  try{
    const {profile}=await loadSocialProfile(ref);
    if(!dialog.open||version!==interactionVersion)return;
    content.replaceChildren();
    const head=document.createElement('div');head.className='social-profile__head';
    text('h3',profile.display_name,head);
    text('p',`${profile.online?'● ONLINE':'○ OFFLINE'} · member since ${new Date(profile.member_since).toLocaleDateString()} · ${profile.ref}`,head).className='social-profile__meta';
    if(profile.character)text('p',`Character · ${profile.character.replace(/^visitor_/,'')}`,head).className='social-profile__meta';
    content.append(head);
    const rel=profile.relationship;
    const actions=document.createElement('div');actions.className='social-profile__actions';
    if(rel.you){
      text('p','This is your public profile. Only the fields below are shared with other players.',content).className='diary-note';
      for(const [key,label] of [['share_activity','Share my activity'],['show_online','Show me online']] as const){
        const toggle=document.createElement('label');toggle.className='social-profile__toggle';
        const input=document.createElement('input');input.type='checkbox';input.checked=profile.privacy[key==='share_activity'?'shares_activity':'shows_online'];
        input.onchange=()=>void updateSocialSettings({[key]:input.checked}).then(()=>openProfile(ref));
        toggle.append(input,document.createTextNode(` ${label}`));content.append(toggle);
      }
    }else if(rel.blocked){
      actions.append(profileAction('UNBLOCK',()=>void relationAction('unblock',ref).then(()=>openProfile(ref))));
    }else{
      if(rel.friend)actions.append(profileAction('REMOVE FRIEND',()=>void friendAction('remove',ref).then(()=>openProfile(ref))));
      else if(rel.incoming_request)actions.append(profileAction('ACCEPT FRIEND',()=>void friendAction('accept',ref).then(()=>openProfile(ref))));
      else if(rel.outgoing_request)actions.append(profileAction('CANCEL REQUEST',()=>void friendAction('decline',ref).then(()=>openProfile(ref))));
      else actions.append(profileAction('ADD FRIEND',()=>void friendAction('request',ref).then(()=>openProfile(ref))));
      actions.append(profileAction(rel.muted?'UNMUTE':'MUTE',()=>void relationAction(rel.muted?'unmute':'mute',ref).then(()=>openProfile(ref))));
      actions.append(profileAction('BLOCK',()=>void relationAction('block',ref).then(()=>openProfile(ref))));
      actions.append(profileAction('REPORT',()=>{
        const reasons=document.createElement('span');reasons.className='social-profile__reasons';
        for(const reason of ['spam','harassment','impersonation','other']){
          reasons.append(profileAction(reason.toUpperCase(),()=>void reportPlayer(ref,null,reason).then(result=>{setChatStatus(result.status==='reported'?'Report sent to moderators.':'Already reported.');reasons.remove();})));
        }
        actions.append(reasons);
      }));
      if(rel.friend){
        actions.append(profileAction('CHALLENGE · TIC-TAC-TOE',()=>void challengeFriend(ref)));
        actions.append(profileAction('INVITE TO ARENA',()=>void inviteFriendToArena(ref)));
      }
    }
    if(actions.childElementCount)content.append(actions);
    const season=document.createElement('section');season.className='diary-section';
    text('h3',`SEASON · ${profile.season.title.toUpperCase()}`,season);
    text('p',`Level ${profile.season.level} · ${profile.season.points} season points · ${profile.season.points_next} to next level`,season).className='season-note';
    const bar=document.createElement('i');bar.className='season-bar';const fill=document.createElement('b');fill.style.width=`${Math.round(profile.season.level_progress*100)}%`;bar.append(fill);season.append(bar);
    text('p',`Badges ${profile.achievements.unlocked}/${profile.achievements.total}`,season).className='season-note';
    for(const badge of profile.achievements.earned.slice(0,12))text('p',`✓ ${badge.name} · ${badge.description}`,season).className='season-achievement';
    content.append(season);
    const rivalry=document.createElement('section');rivalry.className='diary-section';
    text('h3','RIVALRY RECORDS',rivalry);
    if(!profile.rivalry.length)text('p','No rivalry matches recorded yet.',rivalry).className='diary-note';
    for(const record of profile.rivalry)text('p',`${record.name} · ${record.matches} matches · ${record.wins}W ${record.losses}L · best streak ${record.best_streak}`,rivalry).className='diary-entry is-found';
    content.append(rivalry);
    const scouting=document.createElement('section');scouting.className='diary-section';
    text('h3','SURVIVAL SCOUTING',scouting);
    text('p',`${profile.scouting.matches} settled reports · ${profile.scouting.winners} winners called · ${profile.scouting.top3} top-3 · best score ${profile.scouting.best}`,scouting).className='diary-entry is-found';
    if(profile.events.events)text('p',`World events · ${profile.events.events} played · ${profile.events.points} points${profile.events.best_rank?` · best rank #${profile.events.best_rank}`:''}`,scouting).className='diary-entry is-found';
    if(profile.verified_play)text('p',`Verified active play · ${Math.round((profile.verified_play.active_seconds.today||0)/60)}m today · ${Math.round((profile.verified_play.active_seconds.total||0)/60)}m total · bounded heartbeat`,scouting).className='diary-note';
    if(profile.current_activity)text('p',`Doing now · ${profile.current_activity}`,scouting).className='diary-note';
    text('p','Public profile only: no balances, wallets, payouts or contact details are shared.',scouting).className='diary-note';
    content.append(scouting);
  }catch(error){
    if(dialog.open&&version===interactionVersion)text('p',error instanceof Error?error.message:'Profile unavailable');
  }
}
function receiveSocialEvent(event:PresenceSocialEvent):void {
  // Directed notices carry the target presence id; only that session acts.
  if('to_player_id' in event && event.to_player_id && event.to_player_id!==presenceClient?.player_id)return;
  if(event.type==='chat'){
    const message=event.message;
    message.mine=Boolean(chatRef&&message.sender?.ref===chatRef);
    const hidden=chatMe&&message.sender&&(chatMe.blocked.some(person=>person.ref===message.sender!.ref)||chatMe.muted.some(person=>person.ref===message.sender!.ref));
    if(!hidden)receiveChatMessage(message);
    return;
  }
  if(event.type==='chat-removed'){
    chatMessages=chatMessages.filter(message=>message.id!==event.message_id);chatSeen.delete(event.message_id);
    if(chatOpen&&chatTab!=='friends')renderChatLog();
    return;
  }
  if(event.type==='friend-request'){
    setChatStatus(`${event.from.name} sent you a friend request.`);
    void refreshSocialMe().then(()=>{if(chatTab==='friends')renderFriends();});
    return;
  }
  if(event.type==='friend-accepted'){
    setChatStatus(`${event.by.name} accepted your friend request.`);
    void refreshSocialMe().then(()=>{if(chatTab==='friends')renderFriends();});
    return;
  }
  setChatStatus(`${event.from.name} invited you to ${event.kind}.`);
  const link=document.createElement('a');link.href=event.url;link.textContent=event.kind==='arena'?' OPEN ARENA':' OPEN WORLD';chatStatus.append(link);
  farmHud.notice(`${event.from.name} invited you to ${event.kind==='arena'?'the Arena':'a world event'}`,'info');
}
async function sendChatFromInput():Promise<void> {
  const value=chatInput.value.trim();
  if(!value)return;
  if(!chatMe){setChatStatus('Sign in to send messages · open Account & credits.');return;}
  try{
    const result=await sendChat(chatTab==='nearby'?'nearby':'global',value,crypto.randomUUID());
    chatInput.value='';receiveChatMessage(result.message);
  }catch(error){setChatStatus(error instanceof Error?error.message:'Message failed');}
}
const CHALLENGE_GAME_LABELS:Record<PresenceChallenge['game'],string>={tictactoe:'TIC-TAC-TOE',rps:'ROCK PAPER SCISSORS',swordduel:'SWORD DUEL'};
function challengeRemainingMs(challenge:PresenceChallenge):number {
  const until=Date.parse(challenge.expires_at);
  return Number.isFinite(until)?Math.max(0,until-Date.now()):0;
}
function flashChallengeNotice(message:string):void {
  if(challengeNoticeTimer)window.clearTimeout(challengeNoticeTimer);
  challengeNotice.textContent=message;challengeNotice.hidden=false;
  challengeNoticeTimer=window.setTimeout(()=>{challengeNotice.hidden=true;challengeNoticeTimer=0;},1_800);
}
function clearIncomingChallenge():void {
  if(incomingChallengeTimer){window.clearTimeout(incomingChallengeTimer);incomingChallengeTimer=0;}
  incomingChallenge=null;
  challengePrompt.hidden=true;challengePrompt.classList.remove('is-leaving');
  challengeAccept.disabled=false;challengeDecline.disabled=false;
}
/** A compact HUD card; movement input stays live while the invite drains. */
function startIncomingChallenge(challenge:PresenceChallenge):void {
  clearIncomingChallenge();
  incomingChallenge=challenge;
  challengeFrom.textContent=challenge.from_name.toUpperCase();
  challengeGame.textContent=CHALLENGE_GAME_LABELS[challenge.game];
  challengePrompt.hidden=false;challengePrompt.classList.remove('is-leaving');
  challengeTimerBar.style.setProperty('--challenge-ttl',`${Math.max(800,challengeRemainingMs(challenge))}ms`);
  // Restart the draining bar even when a new invite reuses the same card.
  challengeTimerFill.style.animation='none';void challengeTimerFill.offsetWidth;challengeTimerFill.style.animation='';
  const remain=challengeRemainingMs(challenge);
  incomingChallengeTimer=window.setTimeout(()=>{
    if(incomingChallenge?.challenge_id!==challenge.challenge_id)return;
    clearIncomingChallenge();flashChallengeNotice('CHALLENGE EXPIRED');
  },remain+80);
}
function clearOutgoingChallenge():void {
  if(outgoingChallengeTimer){window.clearTimeout(outgoingChallengeTimer);outgoingChallengeTimer=0;}
  outgoingChallenge=null;challengeOutgoing.hidden=true;delete challengeOutgoing.dataset.challengeId;
}
function showOutgoingChallenge(challenge:PresenceChallenge):void {
  clearOutgoingChallenge();
  outgoingChallenge=challenge;
  challengeOutgoing.dataset.challengeId=challenge.challenge_id;
  challengeOutgoingText.textContent=`CHALLENGE SENT · ${CHALLENGE_GAME_LABELS[challenge.game]}`;
  challengeOutgoing.hidden=false;
  const remain=challengeRemainingMs(challenge);
  outgoingChallengeTimer=window.setTimeout(()=>{
    if(outgoingChallenge?.challenge_id!==challenge.challenge_id)return;
    clearOutgoingChallenge();flashChallengeNotice('CHALLENGE EXPIRED');
  },remain+80);
}
/** Each browser persists its own position before the shared match page opens. */
function leaveForDuel(duelId:string):void {
  if(duelNavigating)return;
  duelNavigating=true;challengeBusy=true;
  clearIncomingChallenge();clearOutgoingChallenge();
  persist();resetInput();void leavePresence();
  document.body.classList.add('leaving');
  const target=`/duel/${encodeURIComponent(duelId)}`;
  window.setTimeout(()=>location.assign(target),reducedMotion?0:220);
}
async function acceptIncomingChallenge():Promise<void> {
  const challenge=incomingChallenge,client=presenceClient;
  if(!challenge||!client||challengeBusy||duelNavigating)return;
  challengeBusy=true;challengeAccept.disabled=true;challengeDecline.disabled=true;
  try{
    const accepted:PresenceChallengeAccepted=await client.acceptChallenge(challenge.challenge_id);
    clearIncomingChallenge();
    leaveForDuel(accepted.duel_id);
  }catch(error){
    challengeBusy=false;challengeAccept.disabled=false;challengeDecline.disabled=false;
    const code=typeof error==='object'&&error&&'code'in error?String((error as{code:unknown}).code):'';
    flashChallengeNotice(code==='CHALLENGER_LEFT'?'CHALLENGER LEFT':code==='CHALLENGE_EXPIRED'||code==='CHALLENGE_NOT_FOUND'?'CHALLENGE EXPIRED':code==='NOT_NEARBY'?'MOVE CLOSER TO ACCEPT':code==='CHALLENGE_BUSY'?'ALREADY IN A MATCH':'COULD NOT ACCEPT');
    if(code==='CHALLENGER_LEFT'||code==='CHALLENGE_EXPIRED'||code==='CHALLENGE_NOT_FOUND'||code==='CHALLENGE_NOT_YOURS')clearIncomingChallenge();
  }
}
async function declineIncomingChallenge():Promise<void> {
  const challenge=incomingChallenge,client=presenceClient;
  if(!challenge||!client||challengeBusy)return;
  challengeBusy=true;challengeAccept.disabled=true;challengeDecline.disabled=true;
  try{await client.declineChallenge(challenge.challenge_id);}
  catch{/* An invite that expired mid-click is already gone. */}
  finally{challengeBusy=false;clearIncomingChallenge();flashChallengeNotice('CHALLENGE DECLINED');}
}
function receiveChallengeUpdate(update:PresenceChallengeUpdate):void {
  if(stopped||duelNavigating)return;
  if(update.type==='challenged'){
    if(challengeBusy)return;
    if(update.challenge.to_player_id!==presenceClient?.player_id)return;
    startIncomingChallenge(update.challenge);
    return;
  }
  if(update.type==='accepted'){
    const accepted=update.accepted;
    if(outgoingChallenge?.challenge_id===accepted.challenge_id)clearOutgoingChallenge();
    if(incomingChallenge?.challenge_id===accepted.challenge_id)clearIncomingChallenge();
    const own=accepted.from_player_id===presenceClient?.player_id||accepted.to_player_id===presenceClient?.player_id;
    if(own)leaveForDuel(accepted.duel_id);
    return;
  }
  if(update.type==='declined'){
    if(outgoingChallenge?.challenge_id===update.declined.challenge_id){clearOutgoingChallenge();flashChallengeNotice('CHALLENGE DECLINED');}
    return;
  }
  if(update.type==='cancelled'){
    if(outgoingChallenge?.challenge_id===update.cancelled.challenge_id){clearOutgoingChallenge();flashChallengeNotice('CHALLENGE CANCELLED');}
    if(incomingChallenge?.challenge_id===update.cancelled.challenge_id){clearIncomingChallenge();flashChallengeNotice('CHALLENGE CANCELLED');}
    return;
  }
  if(update.type==='expired'){
    if(outgoingChallenge?.challenge_id===update.challenge_id){clearOutgoingChallenge();flashChallengeNotice('CHALLENGE EXPIRED');}
    if(incomingChallenge?.challenge_id===update.challenge_id){clearIncomingChallenge();flashChallengeNotice('CHALLENGE EXPIRED');}
  }
}
async function sendQuickChatPhrase(phraseId:string,targetPlayerId?:string):Promise<void> {
  const client=presenceClient,phrase=quickChatPhrase(phraseId);
  if(!client||!phrase||quickChatSending)return;
  if(phraseId==='sword'&&!insideColosseum(player.position)){
    flashChallengeNotice('GO TO THE COLOSSEUM');
    return;
  }
  quickChatSending=true;
  const option=quickChatWheel.querySelector<HTMLButtonElement>(`.quick-chat__option[data-phrase="${phraseId}"]`);
  option?.classList.add('is-selected');
  for(const button of quickChatWheel.querySelectorAll<HTMLButtonElement>('.quick-chat__option'))button.disabled=true;
  // Let the chosen direction flash once, then get out of the way.
  if(reducedMotion)closeQuickChat();else window.setTimeout(()=>closeQuickChat(),120);
  try{
    const result=await client.sendQuickChat(phraseId,targetPlayerId);
    showQuickChatBubble(result.chat,player.position,true);
    if(result.challenge)showOutgoingChallenge(result.challenge);
  }
  catch(error){
    const code=typeof error==='object'&&error&&'code'in error?String((error as{code:unknown}).code):'';
    const message=code==='QUICK_CHAT_RATE_LIMITED'?'WAIT A MOMENT':code==='NO_NEARBY_HUMAN'?'NO ONE NEARBY':code==='CHALLENGE_RATE_LIMITED'?'CHALLENGE COOLDOWN':code==='CHALLENGE_BUSY'?'ALREADY CHALLENGED':code==='NOT_AT_COLOSSEUM'?'GO TO THE COLOSSEUM':'QUICK CHAT UNAVAILABLE';
    if(phrase.challenge)flashChallengeNotice(message);else flashQuickChatNotice(message);
  }finally{quickChatSending=false;}
}
function quickChatDirectionFromKey(key:string):QuickChatDirection|undefined {
  switch(key.toLowerCase()){
    case 'arrowup':case 'w':return 'up';
    case 'arrowright':case 'd':return 'right';
    case 'arrowdown':case 's':return 'down';
    case 'arrowleft':case 'a':return 'left';
    default:return undefined;
  }
}
function updateQuickChat(time:number):void {
  const available=canQuickChat();
  quickChatPrompt.hidden=!available;quickChatOpenButton.hidden=!available;
  if(quickChatOpen){
    if(!available)closeQuickChat(false);
    else positionQuickChatWheel();
  }
  for(const [playerId,bubble] of quickChatBubbleElements){
    const position=playerId===presenceClient?.player_id?player.position:remotePlayers.get(`presence:${playerId}`)?.actor.position;
    if(!position){bubble.element.remove();quickChatBubbleElements.delete(playerId);continue;}
    positionQuickChatBubble(bubble.element,position);
    if(!bubble.leaving&&time>=bubble.expiresAt){bubble.leaving=true;bubble.element.classList.remove('is-visible');bubble.element.classList.add('is-leaving');}
    if(time>=bubble.removeAt){bubble.element.remove();quickChatBubbleElements.delete(playerId);}
  }
}
quickChatWheel.addEventListener('click',event=>{
  if(!(event.target instanceof Element))return;
  const option=event.target.closest<HTMLButtonElement>('.quick-chat__option');
  const phraseId=option?.dataset.phrase;
  if(phraseId)void sendQuickChatPhrase(phraseId);
});
$('quick-chat-cancel').addEventListener('click',()=>closeQuickChat());
challengeAccept.addEventListener('click',()=>{void acceptIncomingChallenge();});
challengeDecline.addEventListener('click',()=>{void declineIncomingChallenge();});
quickChatRoot.addEventListener('pointerdown',event=>{if(event.target===quickChatRoot)closeQuickChat();});
document.addEventListener('pointerdown',event=>{
  if(pickerSlot!==null&&!itemHudRoot.contains(event.target as Node)){pickerSlot=null;renderHotbarPicker();}
  if(!itemTooltip.hidden&&!itemTooltip.contains(event.target as Node)&&!(event.target as Element)?.closest?.('[data-item-id]'))itemTooltip.hidden=true;
});
quickChatOpenButton.addEventListener('click',()=>{openQuickChat();});
window.addEventListener('keydown',event=>{
  if(!quickChatOpen)return;
  if(event.key==='Escape'){event.preventDefault();closeQuickChat();return;}
  if(event.key.toLowerCase()==='q'){event.preventDefault();switchQuickChatPage();return;}
  const direction=quickChatDirectionFromKey(event.key);
  if(!direction)return;
  event.preventDefault();
  const phrase=quickChatForDirection(direction,quickChatPage);
  if(phrase&&phrase.id!=='sword')void sendQuickChatPhrase(phrase.id);
  else if(phrase)flashChallengeNotice('CHALLENGE AT THE COLOSSEUM');
});
quickChatPageButton.addEventListener('click',()=>{if(quickChatOpen)switchQuickChatPage();});
// Hotbar keys never steal input from typing, dialogs or the chat selector.
window.addEventListener('keydown',event=>{
  if(!entered||dialog.open||character.open||quickChatOpen||stopped)return;
  const target=event.target;
  if(target instanceof HTMLElement&&(target.matches('input,select,textarea')||target.isContentEditable))return;
  if(event.altKey||event.ctrlKey||event.metaKey)return;
  if(event.key==='Escape'&&pickerSlot!==null){pickerSlot=null;renderHotbarPicker();return;}
  if(['1','2','3'].includes(event.key)){event.preventDefault();hotbarSelection=Number(event.key)-1;pickerSlot=null;renderHotbar();renderHotbarPicker();return;}
  if(event.key.toLowerCase()==='u'){event.preventDefault();void useHotbarSlot(hotbarSelection);}
});
renderQuickChatOptions();
// Arrow keys page the field guide while it is the active dialog. The world
// stops reading movement input as soon as any interaction opens.
window.addEventListener('keydown',event=>{
  if(!dialog.open||!tutorialActive||!tutorialNavigate)return;
  if(event.key==='ArrowRight'||event.key==='PageDown'){event.preventDefault();tutorialNavigate(1);}
  else if(event.key==='ArrowLeft'||event.key==='PageUp'){event.preventDefault();tutorialNavigate(-1);}
});
function stopResearchLive():void {if(researchLiveTimer)window.clearInterval(researchLiveTimer);researchLiveTimer=0;}
dialog.addEventListener('close',stopResearchLive);
function show(title:string):number {stopResearchLive();resetInput();tutorialActive=false;tutorialNavigate=undefined;$('interaction-title').textContent=title;content.replaceChildren();if(!dialog.open)dialog.showModal();return ++interactionVersion;}
function text(tag:string,value:string,parent:HTMLElement=content):HTMLElement {const node=document.createElement(tag);node.textContent=value;parent.append(node);return node;}
function link(label:string,url:string,parent:HTMLElement=content):void {const a=document.createElement('a');a.textContent=label;a.href=url;a.className='button';parent.append(a);}
interface WorldEconomySnapshot {mode:'test_credits';nodes:WorldResource[];profile:{nickname:string;credits:number};treasury:{public_address:string|null;payouts_enabled:boolean;signing:string};receipts:Array<{reward_id:string;source_action:string;amount_credits:number;status:string;timestamp:string}>}
async function loadWorldEconomy():Promise<WorldEconomySnapshot>{const response=await fetch('/api/world/economy',{signal:AbortSignal.timeout(5000)});if(!response.ok)throw new Error('World economy unavailable');const result=await response.json() as WorldEconomySnapshot;worldResources=result.nodes;economyReceipts=result.receipts||[];renderResourceBar();return result;}
const ANCHORS:Record<string,string>={
  'garden-north':'the botanical garden','garden-east':'the garden east beds','garden-south':'the garden south beds',
  'garden-west':'the garden west beds','garden-path':'the garden path','market-north':'the north market','market-east':'the east market',
  'plaza-south':'the plaza edge','south-field':'the south field','south-meadow':'the south meadow','east-workshop':'the east workshop',
  'west-trail':'the west trail','market-home':'the market homes',
};
function cropLabel(crop:CropKind|null):string{return crop?crop.charAt(0).toUpperCase()+crop.slice(1):'produce';}
function growthLabel(range?:readonly[number,number]):string{const low=Math.max(1,Math.round((range?.[0]??300_000)/60_000)),high=Math.max(low,Math.round((range?.[1]??660_000)/60_000));return low===high?`${low} minute${low===1?'':'s'}`:`${low}–${high} minutes`;}
function anchorLabel(anchor:string):string{return ANCHORS[anchor]||'the farm grounds';}
function sparkle(position:{x:number;y:number},colors:string[],count=10):void{const time=performance.now();for(let index=0;index<count;index++){const angle=index/count*Math.PI*2,range=16+(index%3)*6;particles.push({id:`plot-${time}-${index}`,position:{...position},velocity:{x:Math.cos(angle)*range,y:Math.sin(angle)*range-12},color:colors[index%colors.length]!,expiresAt:time+650});}}
function clickSparkle(position:{x:number;y:number},time:number):void{
  const colors=['#e9f7c2','#c5e28f','#8fd38f','#f0d98a'];
  for(let index=0;index<8;index++){
    const angle=index/8*Math.PI*2+Math.random()*.3,range=6+Math.random()*7;
    particles.push({id:`click-${time}-${index}`,position:{...position},velocity:{x:Math.cos(angle)*range,y:Math.sin(angle)*range*.8-3},color:colors[index%colors.length]!,expiresAt:time+480,life:480,size:index%3===0?3:2});
  }
}
function arrivalPuff(position:{x:number;y:number},time:number):void{
  for(let index=0;index<4;index++)particles.push({id:`arrive-${time}-${index}`,position:{x:position.x+(Math.random()*12-6),y:position.y+7},velocity:{x:(Math.random()*2-1)*5,y:-5-Math.random()*3},color:index%2?'#c5d7af':'#e6d8a8',expiresAt:time+320,life:320,size:2});
}
function footstepPuff(position:{x:number;y:number},time:number):void{
  if(reducedMotion||time-lastFootstepAt<140)return;
  lastFootstepAt=time;
  particles.push({id:`step-${time}`,position:{x:position.x+(Math.random()*8-4),y:position.y+7},velocity:{x:(Math.random()*2-1)*4,y:-2-Math.random()*2},color:'#b9c7a7',expiresAt:time+260,life:260,size:1});
}
function clampToWorld(position:{x:number;y:number}):{x:number;y:number}{
  return {x:Math.max(WORLD_BOUNDS.minX,Math.min(WORLD_BOUNDS.maxX,position.x)),y:Math.max(WORLD_BOUNDS.minY,Math.min(WORLD_BOUNDS.maxY,position.y))};
}
function mergeFarmAccount(account?:FarmAccount|null):void{if(!account||!farmSnapshot)return;farmSnapshot.account=account;farmHud.show(farmSnapshot);renderItemHud();refreshTrophies(false);renderCharacterMenu();}

/* ------------------------------------------------ inventory / equipment HUD */
function equipmentCatalog():EquipmentItem[] {return (farmSnapshot?.equipment?.catalog||[]) as EquipmentItem[];}
const RESOURCE_ITEMS: ReadonlyArray<{id:string;name:string;detail:string}> = [
  {id:'wheat',name:'Wheat',detail:'A staple crop. Sell it at the bazaar for credits.'},
  {id:'carrot',name:'Carrot',detail:'A hardy crop. Carried produce sells at the bazaar.'},
  {id:'pumpkin',name:'Pumpkin',detail:'A heavy crop. Sell it with the rest of your harvest.'},
  {id:'herb',name:'Herbs',detail:'Field herb gathered on the outer trails. Credited on collection; not equippable.'},
  {id:'iron_ore',name:'Iron ore',detail:'Field ore from the mining nodes. Credited on collection; not equippable.'},
  {id:'crystal',name:'Crystal',detail:'Rare field crystal. Credited on collection; not equippable.'},
];
function resourceQuantities():Record<string,number> {
  const counts:Record<string,number>={wheat:0,carrot:0,pumpkin:0,herb:0,iron_ore:0,crystal:0};
  const account=farmSnapshot?.account;
  for(const kind of CROPS)counts[kind]=account?.inventory[kind]||0;
  for(const receipt of economyReceipts){
    const node=receipt.node_id?worldResources.find(value=>value.id===receipt.node_id):undefined;
    if(!node)continue;
    if(node.kind==='herb')counts.herb=(counts.herb||0)+1;
    else if(node.variant==='crystal')counts.crystal=(counts.crystal||0)+1;
    else counts.iron_ore=(counts.iron_ore||0)+1;
  }
  return counts;
}
function bindItemTooltip(node:HTMLElement,id:string,name:string,detail:string):void {
  node.dataset.itemId=id;
  const hide=()=>{if(itemTooltip.dataset.for===id){itemTooltip.hidden=true;delete itemTooltip.dataset.for;}};
  const show=()=>{
    const rootRect=itemHudRoot.getBoundingClientRect(),nodeRect=node.getBoundingClientRect();
    itemTooltip.replaceChildren();
    const strong=document.createElement('strong');strong.textContent=name;
    const small=document.createElement('span');small.textContent=detail;
    itemTooltip.append(strong,small);
    itemTooltip.dataset.for=id;itemTooltip.hidden=false;
    itemTooltip.style.left=`${Math.min(Math.max(nodeRect.left-rootRect.left-12,0),Math.max(0,rootRect.width-188))}px`;
    itemTooltip.style.bottom=`${Math.max(0,rootRect.bottom-nodeRect.top+6)}px`;
  };
  node.addEventListener('pointerenter',show);node.addEventListener('pointerleave',hide);
  node.addEventListener('focus',show);node.addEventListener('blur',hide);
  node.addEventListener('click',event=>{
    if(!touchFirst)return;
    event.stopPropagation();
    if(!itemTooltip.hidden&&itemTooltip.dataset.for===id)hide();else show();
  });
}
function renderResourceBar():void {
  if(!entered||!farmSnapshot?.account)return;
  const counts=resourceQuantities();resourceRoot.replaceChildren();
  for(const resource of RESOURCE_ITEMS){
    if(!ITEM_ICON_IDS.includes(resource.id))continue;
    const slot=document.createElement('div');slot.className='item-slot item-slot--resource';
    slot.append(city?.itemPreview(resource.id,2) ?? itemIconCanvas(resource.id,2));
    const quantity=document.createElement('span');quantity.className='item-slot__qty';quantity.textContent=String(counts[resource.id]||0);slot.append(quantity);
    slot.setAttribute('role','img');slot.setAttribute('aria-label',`${resource.name}: ${counts[resource.id]||0}`);
    bindItemTooltip(slot,resource.id,resource.name,resource.detail);
    resourceRoot.append(slot);
  }
}
/** Three tiny pixel slots owned by the account; selection stays in this browser. */
function renderHotbar():void {
  const account=farmSnapshot?.account;
  hotbarSelection=Math.max(0,Math.min(2,hotbarSelection));
  hotbarRoot.replaceChildren();
  const catalog=equipmentCatalog();
  (account?.hotbar||[null,null,null]).slice(0,3).forEach((id,index)=>{
    const button=document.createElement('button');button.type='button';button.className='item-slot hotbar__slot';button.dataset.slot=String(index);
    button.setAttribute('aria-pressed',String(index===hotbarSelection));
    if(index===hotbarSelection)button.classList.add('is-selected');
    const key=document.createElement('span');key.className='item-slot__key';key.textContent=String(index+1);button.append(key);
    const item=id?catalog.find(value=>value.id===id):undefined;
    if(id){
      button.classList.add('is-filled');
      if(item?.slot==='consumable')button.classList.add('is-consumable');
      button.append(city?.itemPreview(id,2) ?? equipmentIconCanvas(id,2));
      const quantity=document.createElement('span');quantity.className='item-slot__qty';quantity.textContent=String(account?.inventory[id]||0);button.append(quantity);
      button.setAttribute('aria-label',`Slot ${index+1}: ${item?.name||id}, ${account?.inventory[id]||0} owned`);
      bindItemTooltip(button,`hotbar-${index}`,item?.name||id,`${item?equipmentStats(item):'An owned item'} · press ${index+1} to select`);
    }else{
      const empty=document.createElement('span');empty.className='item-slot__empty';empty.textContent='·';button.append(empty);
      button.setAttribute('aria-label',`Slot ${index+1}: empty`);
      bindItemTooltip(button,`hotbar-${index}`,`Slot ${index+1}`,'Empty · click to assign one of your owned items');
    }
    button.onclick=()=>{
      if(index===hotbarSelection){
        if(id)void useHotbarSlot(index);
        else{hotbarSelection=index;pickerSlot=index;renderHotbar();renderHotbarPicker();}
      }else{hotbarSelection=index;pickerSlot=index;renderHotbar();renderHotbarPicker();}
    };
    hotbarRoot.append(button);
  });
  // Keep the first-person view model in step with the selected slot, but never
  // show an item that is no longer equipped: unequipping at the bazaar leaves
  // the hotbar assignment in place, and the held model must still disappear.
  city?.setHeldItem(heldItemFor(account, catalog, hotbarSelection));
}
/** A compact inventory picker opened by clicking a hotbar slot. */
function renderHotbarPicker():void {
  if(pickerSlot===null){hotbarPicker.hidden=true;return;}
  const account=farmSnapshot?.account;
  const owned=Object.entries(account?.equipment?.owned||{}).filter(([,quantity])=>quantity>0);
  hotbarPicker.replaceChildren();
  if(!owned.length){hotbarPicker.hidden=true;return;}
  const heading=document.createElement('p');heading.textContent=`SLOT ${pickerSlot+1} · ASSIGN`;hotbarPicker.append(heading);
  for(const [id,quantity] of owned){
    const item=equipmentCatalog().find(value=>value.id===id);if(!item)continue;
    const row=document.createElement('div');row.className='hotbar-picker__row';
    const pick=document.createElement('button');pick.type='button';pick.className='hotbar-picker__pick';pick.dataset.item=id;
    pick.append(city?.itemPreview(id,2) ?? itemIconCanvas(id,2));
    const name=document.createElement('span');name.textContent=item.name.toUpperCase();pick.append(name);
    const count=document.createElement('small');count.textContent=`×${quantity}`;pick.append(count);
    pick.title=item.description;
    const slot=pickerSlot;
    pick.onclick=()=>{pickerSlot=null;renderHotbarPicker();void hotbarCommand('assign',slot,id);};
    row.append(pick);
    const action=document.createElement('button');action.type='button';action.className='hotbar-picker__action';
    action.textContent=item.slot==='consumable'?'USE':'EQUIP';action.dataset.actionItem=id;
    action.onclick=()=>{
      if(item.slot==='consumable')void hotbarCommand('use',slot);
      else void farmClient.equipment('equip',{item_id:id}).then(result=>{mergeFarmAccount(result.account as FarmAccount|undefined);farmHud.notice(`${item.name} equipped`,'good');}).catch(error=>farmHud.notice(error instanceof Error?error.message:'Equip failed','warn'));
    };
    row.append(action);hotbarPicker.append(row);
  }
  hotbarPicker.hidden=false;
}
function renderItemHud():void {
  const account=farmSnapshot?.account;
  if(!entered||!account){itemHudRoot.hidden=true;return;}
  itemHudRoot.hidden=false;
  renderResourceBar();renderHotbar();renderHotbarPicker();
}
async function hotbarCommand(action:'assign'|'clear'|'use',slot:number,itemId?:string):Promise<void> {
  try{
    const result=await farmClient.hotbar(action,{slot,...(itemId?{item_id:itemId}:{})});
    mergeFarmAccount(result.account as FarmAccount|undefined);
    if(action==='use'){
      city?.swingItem();
      const heal=Number(result.heal)||0;
      farmHud.notice(heal?`Hotbar consumable used · +${heal} HP`:'Hotbar item used','good');
      sparkle(player.position,['#f7d979','#d8fbff'],8);
    }else{
      const message=`Hotbar slot ${slot+1} ${action==='assign'?'assigned':'cleared'}`;
      farmHud.notice(message,action==='assign'?'good':'info');
      if(character.open)characterNotice(message);
    }
  }catch(error){const message=error instanceof Error?error.message:'Hotbar action failed';farmHud.notice(message,'warn');if(character.open)characterNotice(message,true);}
}
async function useHotbarSlot(slot:number):Promise<void> {
  const id=farmSnapshot?.account?.hotbar?.[slot];
  if(!id){farmHud.notice(`Slot ${slot+1} is empty`,'info');return;}
  const item=equipmentCatalog().find(value=>value.id===id);
  if(item?.slot!=='consumable'){farmHud.notice(`${item?.name||'That item'} cannot be used here`,'info');return;}
  await hotbarCommand('use',slot);
}
function mergeFarmTile(tile?:FarmTile|null):void{if(!tile||!farmSnapshot)return;farmSnapshot.tiles=farmSnapshot.tiles.map(value=>value.id===tile.id?tile:value);}
/** Confirms the authoritative presence position before retrying a range-checked farm action. */
async function resyncPresence():Promise<boolean>{
  const client=presenceClient;if(!client?.player_id)return false;
  const state=`${player.position.x},${player.position.y},${player.facing},${player.movementState}`;
  const synced=await client.sync({...player.position},player.facing,player.movementState==='walking'?'walk':'idle');
  if(synced)lastPresenceMoveState=state;
  return synced;
}
async function farmPost(action:string,body:Record<string,unknown>):Promise<Record<string,unknown>>{
  try{return await farmClient.post(action,body);}
  catch(error){
    const code=error&&typeof error==='object'&&'code'in error?String((error as {code:unknown}).code):'';
    if(code!=='TOO_FAR')throw error;
    // The action raced the last presence update. Confirm that the server now
    // holds the walked position, then retry; a genuinely distant player still
    // fails the server's range check on the second request.
    if(!await resyncPresence())throw error;
    return farmClient.post(action,body);
  }
}
/** Signed-in players resume the character and plaza spot tied to their account. */
function applySavedProfile(snapshot:FarmSnapshot):void{
  if(savedProfileApplied||!snapshot.account?.signed_in)return;
  savedProfileApplied=true;
  const profile=snapshot.account.profile;
  if(!profile)return;
  let avatarChanged=false,appearanceChanged=false,positionChanged=false;
  if(profile.avatar&&AVATARS.includes(profile.avatar)&&profile.avatar!==player.spriteId){player.spriteId=profile.avatar;avatarChanged=true;}
  const savedAppearance=parseAppearance(profile.appearance),current=player.appearance;
  const legacyPreset=profile.appearance===null&&Boolean(profile.avatar&&AVATARS.includes(profile.avatar));
  if(legacyPreset&&current!==null){
    // Accounts saved before the creator keep their approved preset sheet.
    player.appearance=null;settings.appearance=null;appearanceChanged=true;
  }else if(savedAppearance&&(!current||current.body!==savedAppearance.body||current.hair!==savedAppearance.hair||current.outfit!==savedAppearance.outfit||current.accessory!==savedAppearance.accessory)){
    player.appearance=savedAppearance;settings.appearance=savedAppearance;appearanceChanged=true;
  }
  if(profile.position&&renderer&&!replayPosition&&!returningFromVenue){
    const next=city?.safe(profile.position)??safePosition(profile.position);
    if(Math.hypot(next.x-player.position.x,next.y-player.position.y)>2){player.position=next;positionChanged=true;}
  }
  if(!avatarChanged&&!appearanceChanged&&!positionChanged)return;
  saveSettings({...settings,avatar:player.spriteId,appearance:player.appearance??null,position:player.position},city?.safe);
  const client=presenceClient;
  if(client){
    // A saved profile restore is a server-authorised teleport. The presence
    // walk-speed guard would reject it, and a rejoin keeps the old actor
    // position, so re-anchor the presence session instead of sending a move.
    const update=positionChanged
      ?client.restore(player.position,player.spriteId,player.appearance??null,player.facing).then(()=>undefined)
      :appearanceChanged?client.updateAppearance(player.appearance??null).then(()=>avatarChanged?client.updateAvatar(player.spriteId):undefined):avatarChanged?client.updateAvatar(player.spriteId):Promise.resolve();
    void update.catch(()=>presenceError(client));
  }
  if(avatarChanged||appearanceChanged){updateCharacterControls();void drawCharacterPreview();}
  if(entered)farmHud.notice('Restored your saved world instance','good');
}
function loadFarm():Promise<void>{
  return farmRequest??=(readFarm().finally(()=>{farmRequest=null;}));
}
async function readFarm():Promise<void>{
  try{
    const snapshot=await farmClient.load(),previous=farmSnapshot;
    if(stopped)return;
    farmSnapshot=snapshot;applySavedProfile(snapshot);
    if(replayPosition&&renderer){
      replayPosition=false;
      persist();
      if(snapshot.account?.signed_in)void flushSavedProfile();
    }
    farmHud.show(snapshot);renderItemHud();updateIntroAccount(snapshot);renderCharacterMenu();
    const known=snapshot.account?.discovery?.rewarded_groups||[];
    for(const id of known)discoveryRewardSeen.add(id);
    let synced=false;
    for(const id of snapshot.account?.discovery?.sites||[])if(!discoveries.has(id)){discoveries.add(id);synced=true;}
    if(synced){saveDiscoveries(discoveries);discoveryMarkers=minimapMarkers(discoveries);updateDiscoverySummary();}
    if(snapshot.account?.signed_in&&savedProfileDirty)scheduleSavedProfile();
    const owner=snapshot.account?.signed_in?snapshot.account.id:null;
    if(owner!==progressOwner){progressOwner=owner;progressView=null;progressRequest=null;updateSeasonChip();}
    if(owner&&!progressView)void refreshProgress();else updateSeasonChip();
    for(const tile of snapshot.tiles){
      const before=knownTiles.get(tile.id);
      const canDescribe=withinFarmGuidance(player.position,tile.position);
      if(canDescribe&&previous&&before===undefined)farmHud.notice(`New farm plot appeared in ${anchorLabel(tile.anchor)}`,'info');
      if(canDescribe&&before==='growing'&&tile.stage==='ready'&&tile.mine)farmHud.notice(`${cropLabel(tile.crop)} ready at ${anchorLabel(tile.anchor)}`,'good');
      knownTiles.set(tile.id,tile.stage);
    }
  }catch{/* the HUD keeps the last snapshot until the next poll */}
}
async function plantPlot(tile:FarmTile,crop:CropKind):Promise<void>{
  try{
    const result=await farmPost('plant',{tile_id:tile.id,crop});
    mergeFarmTile(result.tile as FarmTile|undefined);mergeFarmAccount(result.account as FarmAccount|undefined);
    knownTiles.set(tile.id,'growing');
    farmHud.notice(`Planted ${cropLabel(crop)} · ready in about ${Math.max(1,Math.round(Number(result.grow_ms)/60_000))} minutes`,'good');
    dialog.close();
  }catch(error){farmHud.notice(error instanceof Error?error.message:'Planting failed','warn');}
}
async function harvestPlot(tile:FarmTile):Promise<void>{
  try{
    const result=await farmPost('harvest',{tile_id:tile.id});
    mergeFarmTile(result.tile as FarmTile|undefined);mergeFarmAccount(result.account as FarmAccount|undefined);
    knownTiles.set(tile.id,'wild');
    sparkle(tile.position,tile.crop==='pumpkin'?['#d98336','#f0cf75','#6fa15c']:tile.crop==='carrot'?['#d8843f','#7ea55b','#f0cf75']:['#dcc46f','#b8944d','#f0cf75']);
    farmHud.notice(`Harvested +1 ${cropLabel(tile.crop)} · carry it to the bazaar`,'good');
    burstAtBazaarHint();
  }catch(error){farmHud.notice(error instanceof Error?error.message:'Harvesting failed','warn');}
}
let bazaarHinted=false;
function burstAtBazaarHint():void{
  if(bazaarHinted||!farmSnapshot)return;
  const carrying=CROPS.reduce((sum,kind)=>sum+(farmSnapshot?.account?.inventory[kind]||0),0);
  if(carrying>0&&withinFarmGuidance(player.position,farmSnapshot.bazaar.position)){
    bazaarHinted=true;farmHud.notice('Follow the arrow to the bazaar to sell your produce','info');
  }
}
function showFarmPlot(tile:FarmTile):void{
  if(tile.mine&&tile.stage!=='wild'){void harvestPlot(tile);return;}
  show(tile.stage==='wild'?'FARM PLOT · plant':`${cropLabel(tile.crop)} · ${tile.stage}`);
  if(tile.stage==='wild'){
    text('p','Farms are live. Pick a crop; it ripens in several minutes while you explore.');
    const choices=document.createElement('div');choices.className='farm-plant-options';choices.setAttribute('role','group');choices.setAttribute('aria-label','Choose a crop');
    const options:HTMLButtonElement[]=[];
    let selected:CropKind|null=null;
    const submit=document.createElement('button');submit.type='button';submit.className='primary farm-plant-submit';submit.disabled=true;submit.textContent='Select a crop to plant';
    const choose=(kind:CropKind,button:HTMLButtonElement):void=>{
      selected=kind;
      for(const option of options)option.setAttribute('aria-pressed',String(option===button));
      submit.disabled=false;submit.textContent=`Plant ${cropLabel(kind)} · ${growthLabel(farmSnapshot?.crops[kind]?.grow_ms)}`;
    };
    for(const kind of CROPS){
      const crop=farmSnapshot?.crops[kind];
      const button=document.createElement('button');button.type='button';button.className='crop-option';button.dataset.crop=kind;button.setAttribute('aria-pressed','false');
      const name=document.createElement('strong');name.textContent=crop?.label??cropLabel(kind);
      const price=document.createElement('span');price.className='crop-option__price';price.textContent=`Sells ${crop?.sell||0} CR`;
      const time=document.createElement('span');time.className='crop-option__time';time.textContent=growthLabel(crop?.grow_ms);
      button.append(name,price,time);
      button.setAttribute('aria-label',`${crop?.label??cropLabel(kind)} · sells for ${crop?.sell||0} credits · ready in ${growthLabel(crop?.grow_ms)}`);
      button.title=button.getAttribute('aria-label')??'';
      button.onclick=()=>choose(kind,button);options.push(button);choices.append(button);
    }
    submit.onclick=()=>{if(selected)void plantPlot(tile,selected);};
    content.append(choices,submit);
    const used=farmSnapshot?.account?.plots_used||0,limit=farmSnapshot?.account?.plots_limit||3;
    text('p',`You are tending ${used} of ${limit} plots.`);
    return;
  }
  if(!tile.mine){text('p',`Another farmer planted this ${cropLabel(tile.crop).toLowerCase()}.`);return;}
  if(tile.stage==='growing')text('p',`Growing. Ready in about ${Math.max(1,Math.ceil(tile.ready_in_ms/60_000))} minutes — the arrow will point back here.`);
  else text('p','Ready to harvest.');
}
function farmSection():void{
  const account=farmSnapshot?.account;
  if(!account){text('p','The farm ledger is still loading.');return;}
  text('h3',`FARM · LV ${account.level} · ${account.credits} CR`);
  text('p','Farms are live. Crops ripen in several minutes, so plant a field before you explore.');
  text('p',`${account.stats.harvested} harvested · ${account.stats.sold} sold · ${Math.floor(account.seconds_played/60)} minutes in the world.`);
  const bag=CROPS.filter(kind=>(account.inventory[kind]||0)>0);
  if(!bag.length)text('p','Your bag is empty. Harvest a plot, then carry the produce back here.');
  for(const kind of bag){
    const row=document.createElement('div');row.className='bazaar-row';
    text('span',`${cropLabel(kind)} × ${account.inventory[kind]}`,row);
    const price=farmSnapshot?.crops[kind]?.sell||0;
    const one=document.createElement('button');one.type='button';one.textContent=`Sell 1 · +${price} CR`;
    const all=document.createElement('button');all.type='button';all.textContent=`Sell all · +${price*account.inventory[kind]} CR`;
    one.onclick=()=>void sellProduce(kind,1);all.onclick=()=>void sellProduce(kind,account.inventory[kind]);
    row.append(one,all);content.append(row);
  }
}
function equipmentStats(item:EquipmentItem):string {
  if(item.slot==='weapon')return `${item.damage??0} DMG · ${item.range??0} REACH`;
  if(item.slot==='armor')return `${Math.round((item.mitigation??0)*100)}% LESS DAMAGE · +${item.bonus_hp??0} HP`;
  return `RESTORE ${item.heal??0} HP IN CAVES`;
}
let characterActionPending=false;
function characterAction(key:string,label:string,action:()=>Promise<void>):HTMLButtonElement {
  const button=document.createElement('button');button.type='button';button.textContent=label;button.dataset.characterAction=key;
  button.onclick=()=>{
    if(!entered||characterActionPending)return;
    characterActionPending=true;button.setAttribute('aria-busy','true');
    void action().finally(()=>{characterActionPending=false;button.removeAttribute('aria-busy');});
  };
  return button;
}
function equipmentSection(host:HTMLElement=content,ownedOnly=false):void {
  const account=farmSnapshot?.account;
  if(!account){text('p','The equipment ledger is still loading.',host);return;}
  const equipped=account.equipment.equipped;
  const catalog=equipmentCatalog().filter(item=>!ownedOnly||account.equipment.owned[item.id]||equipped.weapon===item.id||equipped.armor===item.id);
  if(ownedOnly){
    text('h4','Owned gear',host);
    if(!catalog.length)text('p','No gear in your pack.',host);
  }else{
    text('h3','ADVENTURING EQUIPMENT',host);
    text('p','Gear lives in the same inventory as your produce. Swords and armor change cave combat; Arena duels use standardised stats so purchases cannot buy a win.',host);
    text('p',`Equipped · ${equipped.weapon||'none'} · ${equipped.armor||'no armor'} · ${account.equipment.owned.health_potion||0} potions in bag.`,host);
  }
  const grid=document.createElement('div');grid.className='equipment-grid';host.append(grid);
  for(const item of catalog){
    const card=document.createElement('article');card.className='equipment-card';card.dataset.item=item.id;
    card.append(equipmentIconCanvas(item.id,3));
    text('strong',item.name.toUpperCase(),card);
    text('p',item.description,card);
    text('p',equipmentStats(item),card).className='equipment-stats';
    const owned=account.equipment.owned[item.id]||0;
    const isEquipped=equipped.weapon===item.id||equipped.armor===item.id;
    text('p',item.starter?'STARTER · ALWAYS YOURS':isEquipped?'EQUIPPED':owned?`OWNED × ${owned}`:`${item.price} CREDITS`,card).className='equipment-status';
    if(!ownedOnly&&!item.starter){
      const buy=document.createElement('button');buy.type='button';buy.textContent=`Buy · ${item.price} CR`;
      buy.disabled=account.credits<item.price;
      buy.onclick=()=>void buyEquipment(item);
      card.append(buy);
    }
    if((!ownedOnly||entered)&&(item.slot==='weapon'||item.slot==='armor')){
      const label=isEquipped?'Unequip':'Equip';
      const toggle=ownedOnly?characterAction(`equip-${item.id}`,label,()=>toggleEquipment(item,isEquipped)):document.createElement('button');
      toggle.type='button';toggle.textContent=label;toggle.disabled=!owned&&!isEquipped;
      if(!ownedOnly)toggle.onclick=()=>void toggleEquipment(item,isEquipped);
      card.append(toggle);
    }
    if(owned>0&&(!ownedOnly||entered)){
      // Hotbar slots hold owned items only; the server re-checks ownership.
      const assign=document.createElement('div');assign.className='hotbar-assign';
      const label=document.createElement('span');label.textContent='HOTBAR';assign.append(label);
      for(let slot=0;slot<3;slot++){
        const button=ownedOnly?characterAction(`assign-${item.id}-${slot}`,String(slot+1),()=>hotbarCommand('assign',slot,item.id)):document.createElement('button');
        button.type='button';button.textContent=String(slot+1);
        button.dataset.hotbarSlot=String(slot);button.dataset.item=item.id;
        button.setAttribute('aria-label',`Assign ${item.name} to hotbar slot ${slot+1}`);
        button.disabled=account.hotbar[slot]===item.id;
        if(!ownedOnly)button.onclick=()=>void hotbarCommand('assign',slot,item.id);
        assign.append(button);
      }
      card.append(assign);
    }
    grid.append(card);
  }
}
async function buyEquipment(item:EquipmentItem):Promise<void> {
  try{
    const result=await farmClient.equipment('buy',{item_id:item.id});
    mergeFarmAccount(result.account as FarmAccount|undefined);
    farmHud.notice(`${item.name} purchased · −${item.price} credits`,'good');
    sparkle(player.position,['#f7d979','#d8fbff'],12);
    if(dialog.open&&$('interaction-title').textContent?.startsWith('BAZAAR'))await showBazaar();
  }catch(error){farmHud.notice(error instanceof Error?error.message:'Purchase failed','warn');}
}
async function toggleEquipment(item:EquipmentItem,currentlyEquipped:boolean):Promise<void> {
  try{
    const result=await farmClient.equipment(currentlyEquipped?'unequip':'equip',currentlyEquipped?{slot:item.slot}:{item_id:item.id});
    mergeFarmAccount(result.account as FarmAccount|undefined);
    farmHud.notice(currentlyEquipped?`${item.name} unequipped`:`${item.name} equipped`,'good');
    if(character.open)characterNotice(currentlyEquipped?`${item.name} unequipped.`:`${item.name} equipped.`);
    if(dialog.open&&$('interaction-title').textContent?.startsWith('BAZAAR'))await showBazaar();
  }catch(error){const message=error instanceof Error?error.message:'Equipment change failed';farmHud.notice(message,'warn');if(character.open)characterNotice(message,true);}
}
async function sellProduce(crop:CropKind,quantity:number):Promise<void>{
  try{
    const result=await farmPost('sell',{crop,quantity});
    mergeFarmAccount(result.account as FarmAccount|undefined);
    farmHud.notice(`Sold ${quantity} ${cropLabel(crop).toLowerCase()} · +${result.credits} CR`,'good');
    sparkle(player.position,['#f0cf75','#dcc46f']);
    if(dialog.open&&$('interaction-title').textContent?.startsWith('BAZAAR'))await showBazaar();
  }catch(error){farmHud.notice(error instanceof Error?error.message:'Sale failed','warn');}
}
function balanceSection():void{
  const account=farmSnapshot?.account;if(!account)return;
  text('h3','YOUR BALANCES');
  text('p',`${BALANCE_CLASSES.game_credits.label}: ${account.credits} CR total · ${account.payout_eligible_credits||0} payout-eligible · ${account.payout_reserved_credits||0} reserved. ${BALANCE_CLASSES.game_credits.description}`);
  text('p',`${BALANCE_CLASSES.onchain.label}: public Solana balances belong to the linked wallet and are viewed on its explorer. ${BALANCE_CLASSES.onchain.description}`);
  text('p',`${BALANCE_CLASSES.paper.label}: ${BALANCE_CLASSES.paper.description}`);
  const cave=account.cave;
  if(cave){
    const relicNames=(cave.relics||[]).map((id:string)=>CAVE_RELICS.find(relic=>relic.id===id)?.name||id);
    text('p',`Cave expeditions: deepest depth ${cave.deepest_depth||0} · ${cave.runs_extracted||0} extracted · ${cave.deaths||0} defeats · relics: ${relicNames.length?relicNames.join(', '):'none yet'}.`);
  }
  const produce=CROPS.reduce((sum,kind)=>sum+(account.inventory[kind]||0),0);
  text('p',`Plots ${account.plots_used}/${account.plots_limit} · ${produce} produce in the bag · level ${account.level} (${account.xp} XP).`);
}
function accountSection():void{
  const account=farmSnapshot?.account;
  if(!account)return;
  if(account.signed_in){
    text('h3','ACCOUNT');
    text('p',`Signed in as ${account.display_name}. Credits, crops, wallet links and cave progress follow this account.`);
    balanceSection();
    const out=document.createElement('button');out.type='button';out.textContent='Sign out';
    out.onclick=()=>{out.disabled=true;void auth.signOut().then(async()=>{await loadFarm();showAccount();});};
    content.append(out);
    return;
  }
  text('h3','TEMPORARY ACCOUNT');
  text('p',`${account.display_name} · ${account.id}`);
  balanceSection();
  text('p','Plant a plot, harvest the produce, sell it at the bazaar, or run a cave and extract to turn carried loot into credits and XP. Play time also earns credits.');
  text('p','This browser keeps your temporary account automatically. Credits, cave progress, growing crops and harvested produce are saved for your next visit — no sign-up needed.');
  if(farmSnapshot?.auth.configured){
    text('p','Sign in with Google or GitHub to link this temporary account and keep it on other devices.');
    const sign=document.createElement('button');sign.type='button';sign.className='primary';sign.textContent='Sign in and link this account';
    sign.onclick=()=>{sign.disabled=true;void signInAbove(dialog).then(async signed=>{if(signed){farmHud.notice('Signed in · your temporary farm progress was linked','good');await loadFarm();showAccount();}else sign.disabled=false;}).catch(error=>{sign.disabled=false;farmHud.notice(error instanceof Error?error.message:'Sign-in failed','warn');});};
    content.append(sign);
  }else{
    text('p','Google sign-in is not enabled yet. Keep playing — this temporary account is already saved on this browser.');
  }
}
async function showAccount():Promise<void>{
  const version=show('WORLD ACCOUNT');
  text('p','Checking your saved world account…');
  const [,network]=await Promise.all([loadFarm(),loadTreasuryNetwork()]);
  if(!dialog.open||version!==interactionVersion)return;
  content.replaceChildren();
  accountSection();
  if(farmSnapshot?.account?.signed_in)walletSection(null,network,showAccount);
  text('h3','PAPER TRADING');
  text('p',`${BALANCE_CLASSES.paper.label} are kept apart from game credits and wallets. Inspect simulated Agent Markets portfolios in their own terminal.`);
  link('Open Agent Markets (paper)','/market-research');
  rewardsSection(content);
}
async function loadTreasuryNetwork():Promise<string>{
  try{const response=await fetch('/api/treasury/public',{signal:AbortSignal.timeout(6000)});if(!response.ok)return 'not_configured';const state=await response.json() as {network?:string};return state.network||'not_configured';}
  catch{return 'not_configured';}
}
function walletSection(payoutsEnabled:boolean|null,network:string,refresh:()=>Promise<void>):void{
  const account=farmSnapshot?.account;if(!account)return;
  text('h3','ON-CHAIN WALLET (VIEW ONLY)');
  text('p','Credits are not SOL or wallet funds. Game credits from farming, gathering and cave extraction are internal only. Last Seat verifies wallet ownership only after a signed challenge and never holds your keys. Viewing an address on Solscan does not verify it.');
  const walletAddress=account.wallet.address;
  const verified=account.wallet.status==='verified';
  const status=text('p',walletAddress?`${shortPublicSolanaAddress(walletAddress)} · ${verified?'VERIFIED ✓':'UNVERIFIED'}`:'No linked wallet. Never enter a seed phrase or private key.');
  if(walletAddress){
    const copy=document.createElement('button');copy.type='button';copy.textContent='COPY ADDRESS';
    copy.onclick=()=>{void copyPublicSolanaAddress(walletAddress,navigator.clipboard).then(()=>farmHud.notice('Full wallet address copied','good')).catch(()=>farmHud.notice('Could not copy wallet address','warn'));};content.append(copy);
  }
  const walletExplorer=solscanAccountUrl(walletAddress,network);
  if(walletExplorer){const link=document.createElement('a');link.href=walletExplorer;link.target='_blank';link.rel='noopener noreferrer';link.className='button';link.textContent='VIEW ON SOLSCAN';content.append(link);text('p','Solscan shows public on-chain activity. Viewing an address does not verify wallet ownership in Last Seat.');}
  if(!account.signed_in){text('p','Sign in before linking a wallet.');return;}
  const form=document.createElement('form');form.className='wallet-link-form';const label=document.createElement('label');label.textContent=walletAddress?'Change public wallet address':'Link a public wallet address';
  const input=document.createElement('input');input.type='text';input.name='wallet_address';input.maxLength=44;input.autocomplete='off';input.placeholder='Solana public address';input.required=true;label.append(input);
  const save=document.createElement('button');save.type='submit';save.textContent=walletAddress?'CHANGE WALLET':'LINK ADDRESS';form.append(label,save);content.append(form);
  form.onsubmit=event=>{event.preventDefault();save.disabled=true;void farmClient.post('wallet-address',{wallet_address:input.value.trim()}).then(result=>{mergeFarmAccount(result.account as FarmAccount|undefined);farmHud.notice('Address linked · UNVERIFIED','good');void refresh();}).catch(error=>{save.disabled=false;farmHud.notice(error instanceof Error?error.message:'Wallet link failed','warn');});};
  if(walletAddress){const remove=document.createElement('button');remove.type='button';remove.textContent='REMOVE WALLET';remove.onclick=()=>{remove.disabled=true;void farmClient.post('wallet-address',{wallet_address:null}).then(result=>{mergeFarmAccount(result.account as FarmAccount|undefined);farmHud.notice('Wallet removed','good');void refresh();}).catch(error=>{remove.disabled=false;farmHud.notice(error instanceof Error?error.message:'Wallet removal failed','warn');});};content.append(remove);}
  const connect=document.createElement('button');connect.type='button';connect.className='primary';connect.textContent=account.wallet.address?'VERIFY WITH WALLET':'Connect and verify wallet';content.append(connect);
  connect.onclick=()=>{connect.disabled=true;status.textContent='Waiting for your wallet…';void connectAndSignWallet(async address=>{
    const result=await farmClient.post('wallet-challenge',{wallet_address:address}) as {challenge:{id:string;message:string}};
    return result.challenge;
  }).then(async proof=>{
    const result=await farmClient.post('wallet-verify',proof);mergeFarmAccount(result.account as FarmAccount|undefined);
    status.textContent=`${shortPublicSolanaAddress(proof.wallet_address)} · VERIFIED ✓`;
    void refresh();
    farmHud.notice('Wallet ownership verified','good');
  }).catch(error=>{status.textContent=error instanceof Error?error.message:'Wallet verification failed';}).finally(()=>connect.disabled=false);};
  if(walletAddress&&verified&&payoutsEnabled){
    if(farmSnapshot?.payout_mode==='manual')text('p','Initial payouts are reviewed manually. Allow time for review and final confirmation.');
    const min=farmSnapshot?.rates.min_withdrawal_credits||50;
    const eligible=account.payout_eligible_credits||0;
    const amount=Math.min(eligible,farmSnapshot?.rates.max_withdrawal_credits||eligible);
    text('p',`Redeemable: ${eligible} credits · Reserved: ${account.payout_reserved_credits||0} credits`);
    const asset=farmSnapshot?.payout_asset;
    const rate=asset?.base_units_per_credit||farmSnapshot?.rates.lamports_per_credit||0;
    const decimals=asset?.decimals??9;
    const expectedUnits=BigInt(amount)*BigInt(rate);
    const scale=10n**BigInt(decimals);
    const expectedAmount=`${expectedUnits/scale}.${(expectedUnits%scale).toString().padStart(decimals,'0')}`;
    text('p',rate?`Configured rate: ${rate} base units per credit · Expected payout: ${expectedAmount} ${asset?.symbol||'SOL'}`:'Payout conversion is not configured.');
    const button=document.createElement('button');button.type='button';button.textContent=`Request payout · ${amount} eligible CR`;button.disabled=amount<min;
    const requestStorageKey=`lastseat.payout-request.${account.id}.${amount}`;
    button.onclick=()=>{button.disabled=true;const requestId=sessionStorage.getItem(requestStorageKey)||crypto.randomUUID();sessionStorage.setItem(requestStorageKey,requestId);void farmClient.post('payout',{amount_credits:amount,request_id:requestId}).then(result=>{sessionStorage.removeItem(requestStorageKey);mergeFarmAccount(result.account as FarmAccount|undefined);farmHud.notice('Withdrawal reserved and queued','good');void showBazaar();}).catch(error=>{if(error&&typeof error==='object'&&'status'in error&&(error as {status:number}).status<500)sessionStorage.removeItem(requestStorageKey);button.disabled=false;farmHud.notice(error instanceof Error?error.message:'Payout request failed','warn');});};
    content.append(button);
    if(eligible<min)text('p',`Withdrawals open at ${min} redeemable credits.`);
  }else if(walletAddress&&payoutsEnabled!==null){
    text('p',payoutsEnabled?'This wallet is unverified. A signed challenge is required before payout requests.':'Real payouts are disabled. Linking an address does not convert credits into SOL or create a payable balance.');
  }
  const withdrawals=farmSnapshot?.withdrawals||[];
  if(withdrawals.length)text('h3','PAYOUT TRANSACTIONS');
  for(const withdrawal of withdrawals){
    const labels:Record<string,string>={REQUESTED:'Pending review',RESERVED:'Credits reserved',REQUIRES_REVIEW:'Pending review',APPROVED:'Approved · awaiting signing',AWAITING_SIGNATURE:'Awaiting treasury signature',SUBMITTED:'Confirming on Solana',CONFIRMED:'Paid',REJECTED:'Rejected · credits released',REFUNDED:'Failed · credits returned',FAILED:'Failed'};
    const label=labels[withdrawal.status]||withdrawal.status;
    const signature=withdrawal.tx_signature?`${withdrawal.tx_signature.slice(0,8)}…${withdrawal.tx_signature.slice(-6)}`:'no transaction signature yet';
    text('p',`${withdrawal.credits} eligible credits · ${withdrawal.asset_amount||((withdrawal.lamports/1_000_000_000).toFixed(6))} ${withdrawal.asset_symbol||'SOL'} · ${label} · ${new Date(withdrawal.created_at).toLocaleDateString()} · ${signature}`);
    const explorer=withdrawal.explorer_url||solscanTransactionUrl(withdrawal.tx_signature,withdrawal.network||network);
    if(explorer){const txLink=document.createElement('a');txLink.href=explorer;txLink.target='_blank';txLink.rel='noopener noreferrer';txLink.textContent='VIEW TRANSACTION ON SOLSCAN ↗';content.append(txLink);}
  }
  for(const payout of account.payouts)text('p',`${payout.amount_credits} CR · ${payout.status} · ${new Date(payout.requested_at).toLocaleDateString()}`);
}
async function showBazaar():Promise<void>{
  const version=show('BAZAAR · farm exchange');
  text('p','Loading the exchange ledger…');
  try{
    const [,economy,network]=await Promise.all([loadFarm(),loadWorldEconomy().catch(()=>null),loadTreasuryNetwork()]);
    if(!dialog.open||version!==interactionVersion)return;
    content.replaceChildren();
    text('p','Bring produce here from the farm plots. Produce sells for internal world credits; credits are not SOL or wallet funds.');
    farmSection();equipmentSection();accountSection();walletSection(farmSnapshot?.payouts_enabled===true,network,showBazaar);
    if(economy?.treasury.public_address){text('h3','PUBLIC TREASURY CONFIGURATION');text('p',economy.treasury.public_address);text('p',economy.treasury.payouts_enabled?'A separately configured real-payout program is enabled.':'Real payouts are disabled; internal credits remain in-game only.');}
    text('h3','GATHERING RECEIPTS');
    if(!economy?.receipts.length)text('p','No ore or herb gathering receipts yet.');
    for(const receipt of (economy?.receipts||[]).slice().reverse().slice(0,5))text('p',`${receipt.amount_credits} credits · ${receipt.source_action.replace(':',' ')} · ${receipt.status}`);
  }catch{if(dialog.open&&version===interactionVersion){content.replaceChildren();text('p','The bazaar terminal is temporarily unavailable.');}}
}
const ORE_BURST_COLORS:Record<string,string[]>={copper:['#e0a15a','#a86434','#5f432c'],iron:['#d5c47d','#8e9488','#665c4d'],silver:['#f0f4f7','#c3ccd4','#737d85'],gold:['#f6df94','#c8b66d','#8a7a3f'],obsidian:['#9c86c9','#4a3f5c','#2b2436'],crystal:['#d3f4fb','#7fc7d9','#3f7d8c']};
function burst(resource:WorldResource,time:number):void{const colors=resource.kind==='ore'?(ORE_BURST_COLORS[resource.variant??'iron']??['#d5c47d','#8e9488','#665c4d']):['#d8cb75','#78a164','#496f4f'];for(let index=0;index<12;index++){const angle=index/12*Math.PI*2,range=18+(index%3)*6;particles.push({id:`${resource.id}-${time}-${index}`,position:{...resource.position},velocity:{x:Math.cos(angle)*range,y:Math.sin(angle)*range-10},color:colors[index%colors.length]!,expiresAt:time+650});}}
async function gatherResource(id:string):Promise<void>{const resource=worldResources.find(value=>value.id===id);if(!resource||!presenceClient?.player_id)return;try{const response=await fetch('/api/world/economy/gather',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node_id:id})});const result=await response.json() as {error?:string;node?:WorldResource;profile?:{credits:number};receipt?:{amount_credits:number}};if(!response.ok)throw new Error(result.error||'Gathering failed');worldResources=worldResources.map(value=>value.id===id?result.node!:value);burst(resource,performance.now());const amount=result.receipt?.amount_credits||resource.reward;farmHud.notice(`+${amount} ${resource.kind} · ${result.profile?.credits||0} resource credits`,'good');}catch(error){farmHud.notice(error instanceof Error?error.message:'Gathering failed','warn');}}
function showProfile(id:string,sharedThought?:WorldSpeech):void {
  const profile=profiles.find(a=>a.id===id);if(!profile)return;
  recordMetAgent(id);
  show(profile.name);const head=text('div','');head.className='agent-profile-head';
  const image=document.createElement('img');image.src='/'+profile.sprite;image.alt=profile.name;head.append(image);text('p',profile.strategy,head);
  if(sharedThought){const thought=text('section','');thought.className='agent-shared-thought';text('span',sharedThought.synthetic?'CURRENT THOUGHT · WANTS TO SHARE':'CURRENT THOUGHT · PUBLIC RESEARCH',thought);text('p',`“${sharedThought.text}”`,thought);
    if(sharedThought.text.includes('?')){const responses=text('div','',thought);responses.className='agent-thought-responses';for(const label of ['PLAY SAFER','KEEP PRESSURE','YOUR CALL']){const choice=document.createElement('button');choice.textContent=label;choice.onclick=()=>{responses.replaceChildren();const note=text('p',`${profile.name} heard you. This only affects this conversation.`,responses);note.className='agent-thought-response';};responses.append(choice);}}
  }
  const stats=text('div','');stats.className='profile-stats';
  for(const [label,value] of [['Matches',profile.matches],['Wins',profile.wins],['Draws',profile.draws]]){const box=text('div','',stats);text('strong',String(value),box);text('span',String(label),box);}
  text('p',`Statistics from ${profile.scope}. ${profile.recentWinner?'Crown: latest retained match was a win.':''}`);
  text('p',`World activity: ${npcs.find(a=>a.agentId===id)?.activity||'At the plaza'}.`);
  if(profile.latestMatch)text('p',`Recent public match: ${profile.latestMatch.game.toUpperCase()} · ${profile.latestMatch.matchId}.`);
  text('h3','Recent public research');
  for(const memory of profile.memory.slice().reverse()){
    const row=text('div',`${memory.game.toUpperCase()} · ${memory.matchId}`);row.className='memory-row';
    text('p',`${profiles.find(a=>a.id===memory.opponent)?.name||memory.opponent}: ${memory.observed}. Played ${memory.move}.`,row);
    link('Download match record',`/api/arena/logs/${memory.runId}`,row);
  }
  if(!profile.memory.length)text('p','No completed arena matches recorded yet. Watch a room to begin the story.');
  const actions=text('div','');actions.className='profile-actions';link('View all agents','/arena#agents',actions);
  const rivalry=document.createElement('button');rivalry.type='button';rivalry.className='rivalry-challenge primary';rivalry.dataset.agentId=id;rivalry.textContent='RIVALRY RPS';rivalry.onclick=()=>showRivalry(id);actions.append(rivalry);
  if(!rivalryRecordFor(rivalryState,id).matches)text('p','New: challenge this agent to a replayable first-to-two rock-paper-scissors match. No credits or items at stake.').className='rivalry-discover';
  if(profile.roomId)link('Watch current match',profile.roomId==='survival-main'?'/arena/survival/survival-main':`/arena/${profile.roomId.startsWith('rps')?'rps':'tictactoe'}/${profile.roomId}`,actions);
}
function showRivalry(id: string): void {
  const profile=profiles.find(a=>a.id===id);if(!profile)return;
  const version=show(`${profile.name} · Rivalry RPS`);
  const style=rivalryStyle(profile.strategy);
  let match=emptyRivalryMatch();
  let matchRecorded=false;
  const paint=(focusMove?:string):void=>{
    if(!dialog.open||version!==interactionVersion)return;
    content.replaceChildren();
    const intro=text('p',`${RIVALRY_STYLE_COPY[style].label} · ${RIVALRY_STYLE_COPY[style].hint}`);intro.className='rivalry-personality';
    const record=rivalryRecordFor(rivalryState,id);const stats=text('div','');stats.className='rivalry-record';
    for(const [label,value] of [['Matches',record.matches],['Wins',record.wins],['Losses',record.losses],['Current streak',record.currentStreak],['Best streak',record.bestStreak]] as const){
      const box=text('div','',stats);text('strong',String(value),box);text('span',String(label),box);
    }
    text('p','FIRST TO TWO ROUNDS · Replay any time. No items, credits or economic rewards.',stats);
    const score=text('p',`YOU ${match.playerWins} · ${profile.name.toUpperCase()} ${match.npcWins}${match.roundDraws?` · ${match.roundDraws} round draw${match.roundDraws===1?'':'s'}`:''}`);score.className='rivalry-score';score.setAttribute('aria-live','polite');
    const rounds=text('div','');rounds.className='rivalry-rounds';rounds.setAttribute('aria-live','polite');
    if(!match.rounds.length)text('p','Pick rock, paper or scissors. Guest history stays in this browser; signed-in history follows your account.',rounds);
    for(const [index,round] of match.rounds.entries()){
      const outcome=round.outcome==='win'?'YOU WIN':round.outcome==='loss'?`${profile.name.toUpperCase()} WINS`:'DRAW';
      const row=text('p','',rounds);row.className=`rivalry-round rivalry-round--${round.outcome}`;
      text('span',`Round ${index+1}`,row);text('span',`You ${RPS_MOVE_META[round.player].label} · ${profile.name} ${RPS_MOVE_META[round.npc].label}`,row);text('strong',outcome,row);
    }
    content.append(intro,stats,score,rounds);
    if(match.done){
      const result=text('section',match.outcome==='win'?`YOU BEAT ${profile.name.toUpperCase()}!`:`${profile.name.toUpperCase()} WINS THIS TIME.`);result.className='rivalry-result';result.dataset.outcome=match.outcome??'';content.append(result);
      const actions=text('div','');actions.className='rivalry-actions profile-actions';
      const rematch=document.createElement('button');rematch.type='button';rematch.className='primary rivalry-rematch';rematch.textContent='REMATCH';
      rematch.onclick=()=>{match=emptyRivalryMatch();matchRecorded=false;paint('rock');};actions.append(rematch);
      const back=document.createElement('button');back.type='button';back.className='rivalry-back';back.textContent='BACK TO PROFILE';back.onclick=()=>showProfile(id);actions.append(back);content.append(actions);
      rematch.focus();return;
    }
    const moves=text('div','');moves.className='rivalry-moves';
    for(const move of RPS_MOVES){
      const button=document.createElement('button');button.type='button';button.className='rivalry-move';button.dataset.move=move;button.setAttribute('aria-label',`Play ${RPS_MOVE_META[move].label}`);
      const icon=text('span',RPS_MOVE_META[move].icon,button);icon.className='rivalry-move__icon';icon.setAttribute('aria-hidden','true');text('span',RPS_MOVE_META[move].label,button);
      button.onclick=()=>{
        if(match.done)return;
        const playerHistory=match.rounds.map(round=>round.player);
        const npcMove=chooseRivalryMove(style,playerHistory,match.rounds.length);
        match=advanceRivalryMatch(match,move,npcMove);
        if(match.done&&!matchRecorded){
          matchRecorded=true;rivalryState=saveRivalryState(recordRivalryMatch(rivalryState,id,match.outcome??'loss'));
          void publishGameplay({action:'rivalry',agent_id:id,record:rivalryRecordFor(rivalryState,id)});
        }
        paint(move);
      };
      moves.append(button);
    }
    content.append(moves);
    if(focusMove){const preserved=moves.querySelector<HTMLButtonElement>(`.rivalry-move[data-move="${focusMove}"]`);(preserved??moves.querySelector<HTMLButtonElement>('.rivalry-move'))?.focus();}
  };
  paint();
}

async function showResearch():Promise<void> {
  const version=show('Arena research');text('p','Loading authoritative arena statistics…');
  try{
    const [stats,matches]=await Promise.all([gateway.statistics(),gateway.history()]);
    if(!dialog.open||version!==interactionVersion)return;content.replaceChildren();
    const live=text('section','');live.id='research-live';text('h3','Live public matchups',live);
    const liveBody=text('div','Loading current server match state…',live);
    let requestNumber=0;
    const refreshLive=async()=>{
      const currentRequest=++requestNumber;
      const [roomResult,survivalResult]=await Promise.allSettled([gateway.listRooms(),loadSurvivalSnapshot()]);
      if(!dialog.open||version!==interactionVersion||currentRequest!==requestNumber)return;
      liveBody.replaceChildren();
      if(roomResult.status==='rejected'&&survivalResult.status==='rejected'){
        text('p','Live match feed is temporarily unavailable.',liveBody);return;
      }
      const lines=liveMatchMessages(roomResult.status==='fulfilled'?roomResult.value:[],survivalResult.status==='fulfilled'?survivalResult.value:null);
      if(!lines.length)text('p','No public match is live right now. Waiting for the next round.',liveBody);
      for(const line of lines)text('p',line,liveBody);
    };
    void refreshLive();researchLiveTimer=window.setInterval(()=>void refreshLive(),4000);
    text('p',`Completed record · ${stats.scope}. ${stats.updated_at?`Last completed match: ${new Date(stats.updated_at).toLocaleString()}.`:'No completed matches recorded yet.'}`);
    const totals=text('div','');totals.className='research-totals';
    for(const [label,value] of [['Completed matches',stats.totals.matches],['Recorded decisions',stats.totals.decisions],['Draws',stats.totals.draws]] as [string,number][]){
      const item=text('article','',totals);text('strong',String(value),item);text('span',label,item);
    }
    text('h3','Games recorded');
    for(const [game,label] of [['rps','Rock Paper Scissors'],['tictactoe','Tic-Tac-Toe'],['survival','Survival melee']] as const){
      const summary=stats.games[game];const row=text('p',`${label} · ${summary.matches} matches · ${summary.decisions} decisions · ${summary.draws} draws`);row.className='research-game';
    }
    text('h3','Agent standings · all-time cumulative');
    if(!stats.agents.length)text('p','No completed matches yet. Visit the Arena and return after the first result.');
    for(const [index,agent] of stats.agents.slice(0,10).entries()){
      const row=text('article',`${String(index+1).padStart(2,'0')} · ${agent.name}`);row.className='research-agent';
      const streak=agent.streak?` · ${agent.streak.current?`${agent.streak.current}-win streak`:'no active win streak'} (best ${agent.streak.best})`:'';
      text('p',`${agent.wins} wins · ${agent.matches} matches · ${agent.win_rate}% win rate · ${agent.strategy}${streak}`,row);
      link('Inspect agent in the world',`/world?agent=${encodeURIComponent(agent.id)}`,row);
    }
    text('h3','Latest match results');
    for(const match of matches.slice(0,6)){
      const row=text('article',`${match.game.toUpperCase()} · ${match.players.map(a=>a.name).join(' vs ')}`);row.className='archive-row';
      text('p',match.result==='draw'?'Draw':`Winner: ${match.players[match.result==='a'?0:1]!.name}`,row);
      link('Watch room',`/arena/${match.game}/${match.roomId}`,row);link('Download match record',match.logUrl,row);
    }
  }catch{if(dialog.open&&version===interactionVersion){content.replaceChildren();text('p','Arena statistics are temporarily unavailable. Close this panel and try again.');}}
}
function portal(target?:Interactable):void {
  const id=target?.id??'arena-door',pos=target?.position??{x:780,y:-540};
  enterVenue(id,pos,'/world?return=arena',{avoidRadius:0});resetInput();void leavePresence();emit({type:'world:entered-arena',actorId:player.id});document.body.classList.add('leaving');
  setTimeout(()=>location.assign('/arena'),matchMedia('(prefers-reduced-motion: reduce)').matches?0:220);
}
function byId<T extends HTMLElement>(id:string):T|null{return document.getElementById(id) as T|null;}
function updateVitals(hp:number,maxHp:number,stamina:number,maxStamina:number):void{
  const hpFill=byId<HTMLElement>('vital-hp-fill'),hpText=byId<HTMLElement>('vital-hp-text');
  const stFill=byId<HTMLElement>('vital-stamina-fill'),stText=byId<HTMLElement>('vital-stamina-text');
  if(hpFill)hpFill.style.width=`${Math.max(0,Math.min(100,Math.round(hp/Math.max(1,maxHp)*100)))}%`;
  if(hpText)hpText.textContent=`${Math.max(0,Math.round(hp))} / ${Math.round(maxHp)}`;
  if(stFill)stFill.style.width=`${Math.max(0,Math.min(100,Math.round(stamina/Math.max(1,maxStamina)*100)))}%`;
  if(stText)stText.textContent=`${Math.max(0,Math.round(stamina))} / ${Math.round(maxStamina)}`;
  const vital=byId<HTMLElement>('vital-hud');
  if(vital){vital.dataset.hp=String(Math.max(0,Math.round(hp)));vital.dataset.stamina=String(Math.max(0,Math.round(stamina)));}
}
function caveSettlementText(settlement:unknown):string{
  if(!settlement||typeof settlement!=='object')return '';
  const record=settlement as Record<string,unknown>;
  if(record.kind==='death'){
    const lost=record.carried_lost as {credits?:number}|undefined;
    return `Carried ${lost?.credits||0} CR lost · rescue toll ${Number(record.lost_credits||0)} CR · gear, XP and banked credits kept`;
  }
  const credits=Number(record.credits||0),xp=Number(record.xp||0),depth=Number(record.depth||1);
  return `Banked +${credits} CR · +${xp} XP at depth ${depth}`;
}
function drawCaveMap(view:CaveRunView,position:Position):void{
  const canvas=byId<HTMLCanvasElement>('cave-map');if(!canvas)return;
  const ctx=canvas.getContext('2d');if(!ctx)return;
  const w=canvas.width,h=canvas.height,layout=view.level_layout;
  const scale=Math.min(w/layout.bounds.width,h/layout.bounds.height);
  const ox=(w-layout.bounds.width*scale)/2,oy=(h-layout.bounds.height*scale)/2;
  ctx.clearRect(0,0,w,h);ctx.fillStyle='#0b110f';ctx.fillRect(0,0,w,h);
  const paint=(rect:{x:number;y:number;width:number;height:number},color:string)=>{ctx.fillStyle=color;ctx.fillRect(ox+rect.x*scale,oy+rect.y*scale,Math.max(1,rect.width*scale),Math.max(1,rect.height*scale));};
  for(const room of layout.rooms)paint(room,'#2d3b35');
  for(const corridor of layout.corridors)paint(corridor,'#2d3b35');
  for(const hazard of view.hazards){ctx.fillStyle='#b07cff88';ctx.beginPath();ctx.arc(ox+hazard.x*scale,oy+hazard.y*scale,Math.max(2,hazard.radius*scale),0,Math.PI*2);ctx.fill();}
  for(const resource of view.resources){if(resource.gathered)continue;ctx.fillStyle='#9fe07c';ctx.fillRect(ox+resource.x*scale-1.5,oy+resource.y*scale-1.5,3,3);}
  for(const monster of view.monsters){if(!monster.alive)continue;ctx.fillStyle=monster.boss?'#ff8a5c':'#e05a4a';ctx.beginPath();ctx.arc(ox+monster.x*scale,oy+monster.y*scale,monster.boss?3:2,0,Math.PI*2);ctx.fill();}
  if(layout.exit){ctx.fillStyle='#7fe0ea';ctx.fillRect(ox+layout.exit.x*scale-2,oy+layout.exit.y*scale-2,4,4);}
  if(layout.descent){ctx.fillStyle=view.cleared?'#ffcf80':'#8a7550';ctx.fillRect(ox+layout.descent.x*scale-2,oy+layout.descent.y*scale-2,4,4);}
  if(view.relic&&!view.relic.collected){ctx.fillStyle='#ffe08a';ctx.fillRect(ox+view.relic.x*scale-2,oy+view.relic.y*scale-2,4,4);}
  ctx.fillStyle='#fff1c8';ctx.beginPath();ctx.arc(ox+position.x*scale,oy+position.y*scale,2.5,0,Math.PI*2);ctx.fill();
}
function updateCaveHud(view:CaveRunView,interaction:CaveInteraction):void{
  const root=byId<HTMLElement>('cave-hud');if(root)root.hidden=false;
  updateVitals(view.player.hp,view.player.max_hp,view.player.stamina,view.player.max_stamina);
  const depthEl=byId<HTMLElement>('cave-depth');if(depthEl)depthEl.textContent=`DEPTH ${view.depth}/${view.max_depth} · ${view.level_name}`;
  const progress=byId<HTMLElement>('cave-progress');if(progress)progress.textContent=view.cleared?'FLOOR CLEAR':`MONSTERS ${view.kills}/${view.required}`;
  const carried=byId<HTMLElement>('cave-carried');
  if(carried){
    const items=Object.entries(view.carried.items).filter(([kind,count])=>kind!=='relic'&&count>0).map(([kind,count])=>`${count} ${kind.toUpperCase()}`).join(' · ');
    carried.textContent=`CARRIED ${view.carried.credits} CR · ${view.carried.xp} XP${items?` · ${items}`:''}${view.carried.relics.length?` · ${view.carried.relics.length} RELIC`:' · NOTHING BANKED'}`;
  }
  const hintEl=byId<HTMLElement>('cave-exit-hint');if(hintEl)hintEl.textContent=interaction.prompt||interaction.label;
  const potion=byId<HTMLButtonElement>('cave-potion-btn');
  if(potion){potion.textContent=`POTION × ${view.potion.available}`;potion.disabled=view.status!=='playing'||!(view.potion.available>0);}
  drawCaveMap(view,caveLocal);
}
function showCaveDead(view:CaveRunView):void{
  const overlay=byId<HTMLElement>('cave-result');if(!overlay)return;
  overlay.hidden=false;
  const title=byId<HTMLElement>('cave-result-title'),detail=byId<HTMLElement>('cave-result-text');
  const respawn=byId<HTMLButtonElement>('cave-respawn'),leave=byId<HTMLButtonElement>('cave-leave');
  if(title)title.textContent='FALLEN IN THE DARK';
  if(detail)detail.textContent=caveSettlementText(view.settlement)||'Carried loot is lost. Gear, XP and banked credits are kept.';
  if(respawn){respawn.hidden=false;respawn.disabled=false;}
  if(leave){leave.hidden=false;leave.textContent='LEAVE CAVE';}
  document.body.classList.remove('has-action');
  const hintEl=byId<HTMLElement>('world-hint');if(hintEl){hintEl.hidden=false;hintEl.textContent='YOU FELL · RESPAWN AT THE ENTRANCE OR LEAVE THE CAVE';}
}
function leaveCave3D(settlement?:unknown,message?:string):void{
  if(!cave||!city)return;
  city.leaveCave();
  cave=null;caveOverlay='none';caveFloorId='';caveLastRunStatus='';
  caveLocal={...caveReturnPosition};player.position={...caveReturnPosition};player.movementState='idle';
  document.body.classList.remove('in-cave','has-action');
  const caveHud=byId<HTMLElement>('cave-hud');if(caveHud)caveHud.hidden=true;
  const result=byId<HTMLElement>('cave-result');if(result)result.hidden=true;
  const hintEl=byId<HTMLElement>('world-hint');if(hintEl)hintEl.hidden=true;
  hint.hidden=true;
  updateVitals(100,100,100,100);
  resetInput();persist();
  void startPresence();void loadFarm();
  const text=message||caveSettlementText(settlement);
  if(text)farmHud.notice(text.toUpperCase(),settlement?'good':'info');
  canvas.focus();
}
async function enterCave3D(siteId:string,entrance:Position):Promise<void>{
  if(!city)return;
  try{
    const session=new CaveSession();
    const run=await session.start(siteId,{...player.position});
    cave=session;caveReturnPosition={...player.position};caveLocal={x:run.player.x,y:run.player.y};
    caveFloorId=run.level_layout.floor_id;caveOverlay='none';caveLastRunStatus=run.status;
    caveLastMoveAt=0;caveLastPoll=performance.now();caveLastActionAt=0;caveLastAttackAt=0;caveMovePending=false;caveActionPending=false;
    city.enterCave(run.level_layout);city.updateCave(run,caveLocal);
    resetInput();void leavePresence();persist();
    document.body.classList.add('in-cave');
    if(dialog.open)dialog.close();
    const interaction=nearestCaveInteraction(run,caveLocal);
    updateCaveHud(run,interaction);
    hint.hidden=false;hint.textContent=interaction.prompt?`E · ${interaction.prompt.toUpperCase()}`:interaction.label.toUpperCase();
    farmHud.notice(`ENTERED ${(run.site_name||caveSiteLabel(siteId)).toUpperCase()} · DEPTH 1`,'info');
  }catch(error){farmHud.notice(error instanceof Error?error.message.toUpperCase():'CAVE UNAVAILABLE','warn');}
}
async function enterCave(siteId:string,entrance:Position={...player.position}):Promise<void>{
  if(city){await enterCave3D(siteId,entrance);return;}
  // Overhead-map fallback keeps the 2D pixel cave page.
  try{
    const response=await fetch('/api/world/cave/start',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({site_id:siteId,exterior:{...player.position}}),credentials:'same-origin',signal:AbortSignal.timeout(6000)});
    const result=await response.json().catch(()=>({})) as {run?:{run_id?:string};error?:string};
    if(!response.ok||!result.run?.run_id)throw new Error(result.error||'Cave is unavailable');
    enterVenue(siteId,entrance,'/world?return=cave',{});resetInput();void leavePresence();document.body.classList.add('leaving');
    setTimeout(()=>location.assign(`/cave?site=${encodeURIComponent(siteId)}`),reducedMotion?0:220);
  }catch(error){farmHud.notice(error instanceof Error?error.message.toUpperCase():'CAVE UNAVAILABLE','warn');}
}
function caveAfterAction(view:CaveRunView):void{
  if(!cave||!city)return;
  if(view.level_layout.floor_id!==caveFloorId){caveFloorId=view.level_layout.floor_id;city.enterCave(view.level_layout);caveLocal={x:view.player.x,y:view.player.y};}
  city.updateCave(view,caveLocal);
  if(view.status==='dead'){caveOverlay='dead';showCaveDead(view);}
}
async function caveAttack3D():Promise<void>{
  if(!cave||!city||!cave.run||caveActionPending||caveOverlay!=='none'||cave.run.status!=='playing')return;
  if(performance.now()-caveLastAttackAt<360)return;
  caveActionPending=true;caveLastAttackAt=performance.now();
  try{
    const result=await cave.attack();
    city.caveAttack();
    if(result.defeated&&result.reward)farmHud.notice(`DEFEATED · +${result.reward.credits} CR · +${result.reward.xp} XP CARRIED`,'good');
    else if(result.exhausted)farmHud.notice('EXHAUSTED · WEAKENED STRIKE','warn');
    caveAfterAction(result);
  }catch(error){
    const code=(error as {code?:string})?.code;
    if(code!=='CAVE_NO_TARGET')farmHud.notice(error instanceof Error?error.message.toUpperCase():'STRIKE FAILED','warn');
  }finally{caveActionPending=false;}
}
async function caveUsePotion3D():Promise<void>{
  if(!cave||!city||!cave.run||caveActionPending||caveOverlay!=='none'||cave.run.status!=='playing')return;
  caveActionPending=true;
  try{
    const result=await cave.potion();
    city.cavePotion();
    farmHud.notice(`+${result.healed||0} HP · POTION USED`,'good');
    caveAfterAction(result);
  }catch(error){farmHud.notice(error instanceof Error?error.message.toUpperCase():'POTION FAILED','warn');}
  finally{caveActionPending=false;}
}
async function caveDefend3D():Promise<void>{
  if(!cave||!city||!cave.run||caveActionPending||caveOverlay!=='none'||cave.run.status!=='playing')return;
  caveActionPending=true;
  try{
    const result=await cave.defend();
    city.caveDefend();
    farmHud.notice('GUARD RAISED · INCOMING DAMAGE REDUCED','info');
    caveAfterAction(result);
  }catch(error){farmHud.notice(error instanceof Error?error.message.toUpperCase():'GUARD FAILED','warn');}
  finally{caveActionPending=false;}
}
async function caveRespawn3D():Promise<void>{
  if(!cave||!city||caveActionPending)return;
  caveActionPending=true;
  try{
    const view=await cave.respawn();
    caveOverlay='none';caveLocal={x:view.player.x,y:view.player.y};
    caveFloorId=view.level_layout.floor_id;city.enterCave(view.level_layout);city.updateCave(view,caveLocal);
    const overlay=byId<HTMLElement>('cave-result');if(overlay)overlay.hidden=true;
    farmHud.notice('RESPAWNED AT THE ENTRANCE · CARRIED LOOT LOST','info');
  }catch(error){farmHud.notice(error instanceof Error?error.message.toUpperCase():'RESPAWN FAILED','warn');}
  finally{caveActionPending=false;}
}
async function caveLeaveDead3D():Promise<void>{
  if(!cave||!city||caveActionPending)return;
  caveActionPending=true;
  try{
    await cave.exit();
    leaveCave3D(undefined,'Left the cave after defeat');
  }catch(error){farmHud.notice(error instanceof Error?error.message.toUpperCase():'COULD NOT LEAVE CAVE','warn');}
  finally{caveActionPending=false;}
}
async function cavePerformInteraction():Promise<void>{
  if(!cave||!city||!cave.run||caveActionPending||caveOverlay!=='none'||cave.run.status!=='playing')return;
  const interaction=nearestCaveInteraction(cave.run,caveLocal);
  if(interaction.action==='none')return;
  if(interaction.action==='attack'){await caveAttack3D();return;}
  caveActionPending=true;
  try{
    if(interaction.action==='chest'&&interaction.id){
      const result=await cave.chest(interaction.id);
      city.audio.interact();
      if(result.found_weapon)farmHud.notice(`FOUND ${result.found_weapon.name.toUpperCase()}`,'good');
      else if(result.loot)farmHud.notice(`CHEST · +${result.loot.credits} CR · +${result.loot.xp} XP`,'good');
      caveAfterAction(result);
    }else if(interaction.action==='relic'){
      const result=await cave.relic();
      if(result.relic_found)farmHud.notice(`RELIC · ${result.relic_found.name.toUpperCase()} · +${result.relic_found.credits} CR`,'good');
      caveAfterAction(result);
    }else if(interaction.action==='gather'&&interaction.id){
      const result=await cave.gather(interaction.id);
      if(result.loot)farmHud.notice(`+${result.loot.credits} CR · +${result.loot.xp} XP · ${result.loot.item.toUpperCase()}`,'good');
      caveAfterAction(result);
    }else if(interaction.action==='descent'){
      const result=await cave.descend();
      city.audio.interact();
      farmHud.notice(`DEPTH ${result.depth} · ${result.level_name}`,'info');
      caveAfterAction(result);
    }else if(interaction.action==='exit'){
      const result=await cave.exit();
      if(result.ascended&&result.view){
        city.audio.interact();
        farmHud.notice(`CLIMBED TO DEPTH ${result.view.depth}`,'info');
        caveAfterAction(result.view);
      }else{
        city.audio.interact();
        leaveCave3D(result.settlement);
      }
    }
  }catch(error){farmHud.notice(error instanceof Error?error.message.toUpperCase():'CAVE ACTION FAILED','warn');}
  finally{caveActionPending=false;}
}
function updateCave3DFrame(time:number,dt:number,k:{x:number;y:number;interact:boolean},t:{x:number;y:number;interact:boolean}):void{
  if(!cave||!city||!cave.run)return;
  const run=cave.run;
  const playing=run.status==='playing'&&caveOverlay==='none';
  const raw=normalizeInput(k.x+t.x,k.y+t.y,k.interact||t.interact);
  const input=city.controls({x:raw.x,y:raw.y,interact:false},dt,caveLocal);
  let moved=false;
  if(playing&&(input.x||input.y)){
    const sprint=city.sprinting;
    const speed=sprint?CAVE_CONTRACT.player.sprint_speed:CAVE_CONTRACT.player.speed;
    const next=moveInCave(run.level_layout,caveLocal,input,dt,speed);
    if(next.moved){caveLocal={x:next.x,y:next.y};moved=true;}
    player.facing=Math.abs(input.x)>Math.abs(input.y)?(input.x>0?'right':'left'):(input.y>0?'down':'up');
    if(moved&&time-caveLastMoveAt>90&&!caveMovePending){
      caveLastMoveAt=time;caveMovePending=true;
      const target={...caveLocal};
      void cave.move(target.x,target.y,player.facing,sprint).then(view=>{
        if(!cave||!city||!cave.run)return;
        if(Math.hypot(view.player.x-caveLocal.x,view.player.y-caveLocal.y)>34)caveLocal={x:view.player.x,y:view.player.y};
        caveAfterAction(view);
      }).catch((error:{code?:string})=>{
        if(cave?.run&&(error?.code==='CAVE_WALL'||error?.code==='CAVE_MOVE_TOO_FAR'))caveLocal={x:cave.run.player.x,y:cave.run.player.y};
      }).finally(()=>{caveMovePending=false;});
    }
  }
  player.movementState=playing&&moved?'walking':'idle';
  if(playing&&raw.interact&&time-caveLastActionAt>320){caveLastActionAt=time;void cavePerformInteraction();}
  if(time-caveLastPoll>230&&!caveMovePending&&!caveActionPending){
    caveLastPoll=time;
    void cave.poll().then(view=>{
      if(!cave||!city||!view)return;
      if(view.level_layout.floor_id!==caveFloorId){caveFloorId=view.level_layout.floor_id;city.enterCave(view.level_layout);caveLocal={x:view.player.x,y:view.player.y};}
      else if(view.status==='playing'&&Math.hypot(view.player.x-caveLocal.x,view.player.y-caveLocal.y)>34)caveLocal={x:view.player.x,y:view.player.y};
      caveAfterAction(view);
    }).catch((error:{code?:string})=>{
      if(error?.code==='CAVE_RUN_NOT_FOUND')leaveCave3D(undefined,'The cave run ended');
    });
  }
  const interaction=nearestCaveInteraction(cave.run,caveLocal);
  updateCaveHud(cave.run,interaction);
  const message=playing
    ? (interaction.action==='none'?interaction.prompt.toUpperCase():`${touchFirst?'TAP':'E'} · ${interaction.prompt.toUpperCase()}`)
    : '';
  const hintEl=byId<HTMLElement>('world-hint');
  if(hintEl&&playing){hintEl.hidden=false;if(hintEl.textContent!==message)hintEl.textContent=message;}
  document.body.classList.toggle('has-action',playing&&interaction.action!=='none');
  const interact=byId<HTMLButtonElement>('interact');if(interact)interact.disabled=!playing||interaction.action==='none';
  city.updateCave(cave.run,caveLocal);
  city.render({actors:[player],camera:player.position,nearby:undefined,time,resources:[],particles:[],farmTiles:[],moveTarget:null});
}
/** Opponents who are both inside the ring and close enough for the server invite. */
function colosseumCandidates():WorldActor[] {
  return [...remotePlayers.values()].map(remote=>remote.actor)
    .filter(actor=>insideColosseum(actor.position)
      && Math.hypot(actor.position.x-player.position.x,actor.position.y-player.position.y)<=QUICK_CHAT_RADIUS)
    .sort((a,b)=>Math.hypot(a.position.x-player.position.x,a.position.y-player.position.y)
      -Math.hypot(b.position.x-player.position.x,b.position.y-player.position.y));
}
function showColosseum():void {
  const version=show('COLOSSEUM');
  text('p','A sand ring inside weathered stone walls. Sword Duels start here: both fighters must be inside the challenge area.');
  text('p','Equipment and consumables are standardised for the duel. Adventuring gear cannot buy a win.');
  const candidates=colosseumCandidates();
  if(!candidates.length){
    text('p','No other visitor is inside the ring. Invite someone through the west arch, then open this prompt again.');
    return;
  }
  text('p','Choose an opponent to send a Sword Duel challenge.');
  const list=document.createElement('div');list.className='colosseum-list';content.append(list);
  for(const actor of candidates){
    const row=document.createElement('div');row.className='colosseum-row';
    const name=document.createElement('strong');name.textContent=actor.name.toUpperCase();
    const button=document.createElement('button');button.type='button';button.textContent='CHALLENGE';
    button.dataset.targetPlayerId=actor.id.slice('presence:'.length);
    button.disabled=challengeBusy||duelNavigating||Boolean(outgoingChallenge);
    button.onclick=()=>{
      if(!dialog.open||version!==interactionVersion)return;
      dialog.close();
      void sendQuickChatPhrase('sword',actor.id.slice('presence:'.length));
    };
    row.append(name,button);list.append(row);
  }
}
async function interact(target:Interactable|undefined=nearby):Promise<void> {
  if(!target||dialog.open||character.open||quickChatOpen)return;
  if(target.id===justReturnedEntry&&performance.now()<suppressEntranceUntil)return;
  city?.audio.interact();
  emit({type:'world:actor-interacted',actorId:player.id,targetId:target.id});
  if(city&&target.id.startsWith('record:')){
    const entry=city.recordAt(player.position);
    if(entry?.target.id===target.id){
      show(entry.title);
      text('p',entry.room).className='eyebrow';
      text('p',entry.body).className='field-record';
      if(entry.links?.length){
        const links=document.createElement('div');links.className='field-record-links';
        for(const item of entry.links)link(item.label,item.href,links);
        content.append(links);
      }
    }
    return;
  }
  if(city&&target.type==='agent'&&remoteRefs.has(target.id)){
    const ref=remoteRefs.get(target.id);
    if(ref)await openProfile(ref);
    else farmHud.notice('That visitor is not signed in','info');
    return;
  }
  if(target.type==='arena')portal(target);else if(target.type==='agent'){
    const actor=npcs.find(npc=>npc.agentId===target.id);
    if(actor?.speech&&actor.speech.expiresAt>performance.now()){
      const thought=actor.speech;
      actor.speech=undefined;
      showProfile(target.id,thought);
    }else showProfile(target.id);
  }else if(target.type==='quest')showQuestGiver();else if(target.type==='research')await showResearch();else if(target.type==='zone'){
    if(target.id==='blockchain-house'){enterVenue('blockchain-house',target.position,'/world?return=blockchain-house',{avoidRadius:0});resetInput();void leavePresence();document.body.classList.add('leaving');setTimeout(()=>location.assign('/blockchain-house'),reducedMotion?0:220);return;}
    if(target.id==='compound-entrance'){enterVenue('compound-entrance',target.position,'/world?return=compound',{avoidRadius:target.radius});resetInput();void leavePresence();document.body.classList.add('leaving');setTimeout(()=>location.assign('/compound'),220);return;}
    if(target.id==='treasury-house'){enterVenue('treasury-house',target.position,'/world?return=treasury',{avoidRadius:target.radius});resetInput();void leavePresence();document.body.classList.add('leaving');setTimeout(()=>location.assign('/treasury'),220);return;}
    if(target.id==='agent-agency'){
      const version=show('AGENT MARKETS');
      text('p','A quiet research floor hums behind the agency door. Three resident minds watch live Jupiter prediction markets, publish probability forecasts and run strictly simulated portfolios.');
      text('p','Every price is real market data. Every position is paper. No wallet, gameplay credit, user fund or treasury asset is touched, and no real-money trade can be placed from here.');
      text('p','Inside you can inspect markets, read the agents’ rationales, follow resolutions, compare strategies and leave non-financial feedback.');
      const actions=document.createElement('div');actions.className='cave-entry-actions';content.append(actions);
      const enter=document.createElement('button');enter.type='button';enter.className='primary';enter.textContent='ENTER RESEARCH TERMINAL';
      enter.onclick=()=>{enterVenue('agent-agency',target.position,'/world?return=market-research',{avoidRadius:target.radius});resetInput();void leavePresence();document.body.classList.add('leaving');setTimeout(()=>location.assign('/market-research'),reducedMotion?0:220);};
      const cancel=document.createElement('button');cancel.type='button';cancel.textContent='NOT YET';
      cancel.onclick=()=>{if(dialog.open&&version===interactionVersion)dialog.close();};
      actions.append(enter,cancel);
      return;
    }
    if(target.id==='south-market'){await showBazaar();return;}
    if(target.id==='tutorial-sign'){showTutorialSign();return;}
    if(target.id==='plaza-fountain'){
      show('The Last Seat fountain');      text('p','Three stone tiers step down into a wide basin. Water sheets from the upper bowls, breaks into slow rings below, and catches the warm lamplight.');
      text('p','Moss gathers on the shaded rim and gold inlay traces the carved base. The whole plaza was laid out around this spot.');
      text('p',tourDone?'The Arena waits north-west along the Frostgate road; the Bazaar road runs south.':'First steps: follow the northern road to the Arena, then take the southern road to the Bazaar.');
      return;
    }
    if(target.id==='colosseum'){showColosseum();return;}
    if(target.id.startsWith('resource:')){await gatherResource(target.id.slice('resource:'.length));return;}
    if(target.id.startsWith('plot:')){
      const tile=farmSnapshot?.tiles.find(value=>value.id===target.id.slice('plot:'.length));
      if(tile)showFarmPlot(tile);
      return;
    }
    const site=EXPLORATION_SITES.find(value=>value.id===target.id);
    if(site){
      recordDiscovery(site.id);
      if(site.kind==='cave'){
        const version=show(site.label.toUpperCase());
        text('p','Dangerous depths. If you fall you lose carried loot and pay a small rescue toll of up to 10 internal credits. Banked credits, gear and XP are kept. Wallet, SOL and treasury balances are never affected.');
        text('p','Fight, gather and descend for better loot, then return to the entrance on depth 1 to bank what you carry.');
        text('p',site.description);
        text('p',site.discovery);
        const actions=document.createElement('div');actions.className='cave-entry-actions';content.append(actions);
        const enter=document.createElement('button');enter.type='button';enter.className='primary';enter.textContent='ENTER CAVE';
        enter.onclick=()=>{enter.disabled=true;if(dialog.open&&version===interactionVersion)dialog.close();void enterCave(site.id,site.position).finally(()=>{enter.disabled=false;});};
        const cancel=document.createElement('button');cancel.type='button';cancel.textContent='NOT YET';
        cancel.onclick=()=>{if(dialog.open&&version===interactionVersion)dialog.close();};
        actions.append(enter,cancel);
        return;
      }
      if(site.kind==='pass'){
        if(site.requiredLevel){
          const version=show(site.label.toUpperCase());
          const level=farmSnapshot?.account?.level??1;
          const reached=level>=site.requiredLevel;
          text('p',site.description);
          text('p',site.discovery);
          text('p',reached
            ? 'The gate is sealed from the far side. The darklands beyond are not open yet.'
            : `You have not reached level ${site.requiredLevel} yet. The gate will not answer until then.`);
          text('p',`Required level ${site.requiredLevel} · your level ${level}.`);
          farmHud.notice(reached
            ? `${site.label} is sealed until the darklands open`
            : `LOCKED · You have not reached level ${site.requiredLevel} yet`,'warn');
          const actions=document.createElement('div');actions.className='cave-entry-actions';content.append(actions);
          const cancel=document.createElement('button');cancel.type='button';cancel.textContent='NOT YET';
          cancel.onclick=()=>{if(dialog.open&&version===interactionVersion)dialog.close();};
          actions.append(cancel);
          return;
        }
        const version=show('FROSTGATE PASS');
        text('p',site.description);
        text('p',site.discovery);
        text('p','The trail beyond the arch leaves the overworld and opens onto the northern snowfield. Your world position is saved before you cross.');
        const actions=document.createElement('div');actions.className='cave-entry-actions';content.append(actions);
        const enter=document.createElement('button');enter.type='button';enter.className='primary';enter.textContent='CROSS THE PASS';
        enter.onclick=()=>{enterVenue(site.id,site.position,`/world?return=${site.id}`,{avoidRadius:0});resetInput();void leavePresence();document.body.classList.add('leaving');setTimeout(()=>location.assign('/snow'),reducedMotion?0:220);};
        const cancel=document.createElement('button');cancel.type='button';cancel.textContent='NOT YET';
        cancel.onclick=()=>{if(dialog.open&&version===interactionVersion)dialog.close();};
        actions.append(enter,cancel);
        return;
      }
      show(site.label);
      text('p',site.description);
      text('p',site.discovery);
      text('p','Follow the outer loop to find the other caves, shrines and the northern pass.');
      return;
    }
    const camp=CAMP_SITES.find(value=>value.id===target.id);
    if(camp){
      recordDiscovery(camp.id);
      show(camp.label);
      text('p',camp.description);
      text('p',camp.discovery);
      text('p','The camp is a rest point on the outer loop. The road back to the city is always within sight.');
      return;
    }
    const scenic=SCENIC_SITE_BY_ID[target.id];
    if(scenic){
      show(scenic.label);
      text('p',scenic.description);
      text('p',scenic.discovery);
      text('p','A scenic destination on the outer trails. Nothing here is required, traded or rewarded.');
      return;
    }
    if(target.id===HIDDEN_COMPANION.id){
      show(HIDDEN_COMPANION.name);
      for(const line of HIDDEN_COMPANION.lines)text('p',line);
      text('p','The glade is quiet again. This companion is not part of any quest, list or reward.');
      return;
    }
    const zones:Record<string,[string,string]>={
      'forest-clearing':['Forest clearing','A quiet trail and wooded rest point beyond the plaza.'],
      'botanical-garden':['Botanical garden','Walk among planted beds, varied trees and the garden campfire.'],
      'agent-agency':['Agent agency','This building is reserved for a future agent gathering place.'],
    };
    const [title,description]=zones[target.id]||[target.label,'A place to explore in the shared world.'];show(title);text('p',description);
  }
  else {const version=show('Free Tic-Tac-Toe table');mountTable(content,()=>dialog.open&&interactionVersion===version);}
}
const SKIN_SWATCH:Record<string,string>={body_porcelain:'#f2d8c4',body_light:'#e6b78d',body_tan:'#c98f5f',body_brown:'#9c6640',body_deep:'#74492f',body_ebony:'#4e2f20'};
const HAIR_SWATCH:Record<string,string>={black:'#1b1919',blonde:'#e3c06a',blue:'#4b7fd0',brown:'#7b4a2c',red:'#b8432f',silver:'#c9cdd2'};
const OUTFIT_SWATCH:Record<string,string>={charcoal:'#363b42',cream:'#e6dcc2',forest:'#2f5d3a',navy:'#2d3f6b',rust:'#a55b33',violet:'#6c4b91'};
let characterCatalog:AppearanceCatalog|null=null;
let characterBound=false;
function appearanceOf():Appearance { return player.appearance??settings.appearance??DEFAULT_APPEARANCE; }
function categoryStyles(ids:string[],prefix:string):string[] {
  return [...new Set(ids.map(id=>layerParts(id,prefix)?.style).filter((value):value is string=>Boolean(value)))];
}
function categoryColors(ids:string[],prefix:string):string[] {
  return [...new Set(ids.map(id=>layerParts(id,prefix)?.color).filter((value):value is string=>Boolean(value)))];
}
function layerFor(ids:string[],prefix:string,style:string,color:string):string|undefined {
  return ids.find(id=>{const parts=layerParts(id,prefix);return parts?.style===style&&parts?.color===color;});
}
function rebuildSwatches(container:HTMLElement|null,values:string[],selected:string,colors:Record<string,string>,label:string,pick:(value:string)=>void):void {
  if(!container)return;
  const hadFocus=container.contains(document.activeElement);
  container.replaceChildren();
  values.forEach((value,index)=>{
    const button=document.createElement('button');button.type='button';button.className='character-swatch';
    button.style.setProperty('--swatch',colors[value]||'#8b9c8b');button.dataset.value=value;
    button.setAttribute('aria-label',`${label} ${index+1}`);button.setAttribute('aria-pressed',String(value===selected));
    button.onclick=()=>pick(value);container.append(button);
  });
  // Re-rendering a swatch row must not drop keyboard focus mid-selection.
  if(hadFocus)[...container.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.dataset.value===selected)?.focus();
}
function setAppearance(next:Appearance):void {
  player.appearance=next;settings.appearance=next;appearanceSprites.preload(next);
  persist();updateCharacterControls();void drawCharacterPreview();
  const client=presenceClient;
  if(client)void client.updateAppearance(next).catch(()=>presenceClient===client&&presenceError(client));
}
function patchAppearance(patch:Partial<Appearance>):void {setAppearance({...appearanceOf(),...patch,version:1});}
function cycleStyle(ids:string[],prefix:string,currentStyle:string,currentColor:string,delta:number):string {
  const styles=categoryStyles(ids,prefix),index=Math.max(0,styles.indexOf(currentStyle));
  const style=styles[(index+delta+styles.length)%styles.length]??styles[0]??currentStyle;
  return layerFor(ids,prefix,style,currentColor)??layerFor(ids,prefix,style,categoryColors(ids,prefix)[0]??currentColor)??`${prefix}_${style}`;
}
function cycleAccessory(delta:number):void {
  const catalog=characterCatalog;if(!catalog)return;
  const options:(string|null)[]=[null,...catalog.accessory],current=appearanceOf().accessory;
  const index=Math.max(0,options.indexOf(current));
  patchAppearance({accessory:options[(index+delta+options.length)%options.length]??null});
}
function randomAppearance():Appearance {
  const catalog=characterCatalog;
  if(!catalog)return {...DEFAULT_APPEARANCE};
  const pick=<T,>(values:T[]):T=>values[Math.floor(Math.random()*values.length)]!;
  return {version:1,body:pick(catalog.body),hair:pick(catalog.hair),outfit:pick(catalog.outfit),accessory:Math.random()<0.35?null:pick(catalog.accessory)};
}
function updateCharacterControls():void {
  const status=$('character-status'),appearance=appearanceOf();
  if(!characterCatalog){
    if(status)status.textContent='Character kit unavailable — refresh to try again.';
    return;
  }
  if(status)status.textContent='Changes save automatically.';
  const catalog=characterCatalog;
  rebuildSwatches($('character-body-swatches'),catalog.body,appearance.body,SKIN_SWATCH,'Skin tone',body=>patchAppearance({body}));
  const hair=layerParts(appearance.hair,'hair')??{style:'bob',color:'black'};
  const hairLabel=$('character-hair-label');if(hairLabel)hairLabel.textContent=hair.style.toUpperCase();
  rebuildSwatches($('character-hair-colors'),categoryColors(catalog.hair,'hair'),hair.color,HAIR_SWATCH,'Hair colour',color=>{
    patchAppearance({hair:layerFor(catalog.hair,'hair',hair.style,color)??appearance.hair});
  });
  const outfit=layerParts(appearance.outfit,'outfit')??{style:'hoodie',color:'charcoal'};
  const outfitLabel=$('character-outfit-label');if(outfitLabel)outfitLabel.textContent=outfit.style.toUpperCase();
  rebuildSwatches($('character-outfit-colors'),categoryColors(catalog.outfit,'outfit'),outfit.color,OUTFIT_SWATCH,'Outfit colour',color=>{
    patchAppearance({outfit:layerFor(catalog.outfit,'outfit',outfit.style,color)??appearance.outfit});
  });
  const accessoryLabel=$('character-accessory-label');
  if(accessoryLabel)accessoryLabel.textContent=appearance.accessory?appearance.accessory.replace(/^accessory_/,'').toUpperCase():'NONE';
}
let portraitVersion=0;
async function drawCharacterPreview():Promise<void> {
  const version=++portraitVersion;
  const sprite=SPRITES.find(value=>value.id===player.spriteId&&value.selectable);
  let sheet:CanvasImageSource|null=null;
  if(player.appearance)sheet=await appearanceSprites.loadSheet(player.appearance);
  else if(sprite){
    const image=new Image();image.src=sprite.sheet;
    try{await image.decode();sheet=image;}catch{/* keep the preview empty if the art cannot load */}
  }
  if(version!==portraitVersion||!sheet)return;
  for(const [id,frames] of [['character-preview',[0]],['character-preview-strip',[0,3,6,9]]] as const){
    const surface=$<HTMLCanvasElement>(id),ctx=surface.getContext('2d');if(!ctx)continue;
    ctx.imageSmoothingEnabled=false;ctx.clearRect(0,0,surface.width,surface.height);
    frames.forEach((frame,index)=>ctx.drawImage(sheet,(frame%3)*32,Math.floor(frame/3)*32,32,32,index*surface.height,0,surface.height,surface.height));
  }
}
function bindCharacterControls():void {
  if(characterBound)return;characterBound=true;
  const stepHair=(delta:number):void=>{const catalog=characterCatalog;if(!catalog)return;const hair=layerParts(appearanceOf().hair,'hair')??{style:'bob',color:'black'};patchAppearance({hair:cycleStyle(catalog.hair,'hair',hair.style,hair.color,delta)});};
  const stepOutfit=(delta:number):void=>{const catalog=characterCatalog;if(!catalog)return;const outfit=layerParts(appearanceOf().outfit,'outfit')??{style:'hoodie',color:'charcoal'};patchAppearance({outfit:cycleStyle(catalog.outfit,'outfit',outfit.style,outfit.color,delta)});};
  const hairPrev=$<HTMLButtonElement>('character-hair-prev'),hairNext=$<HTMLButtonElement>('character-hair-next');
  const outfitPrev=$<HTMLButtonElement>('character-outfit-prev'),outfitNext=$<HTMLButtonElement>('character-outfit-next');
  const accessoryPrev=$<HTMLButtonElement>('character-accessory-prev'),accessoryNext=$<HTMLButtonElement>('character-accessory-next');
  if(hairPrev)hairPrev.onclick=()=>stepHair(-1);if(hairNext)hairNext.onclick=()=>stepHair(1);
  if(outfitPrev)outfitPrev.onclick=()=>stepOutfit(-1);if(outfitNext)outfitNext.onclick=()=>stepOutfit(1);
  if(accessoryPrev)accessoryPrev.onclick=()=>cycleAccessory(-1);if(accessoryNext)accessoryNext.onclick=()=>cycleAccessory(1);
  const randomize=$<HTMLButtonElement>('character-randomize'),reset=$<HTMLButtonElement>('character-reset');
  if(randomize)randomize.onclick=()=>setAppearance(randomAppearance());
  if(reset)reset.onclick=()=>setAppearance({...DEFAULT_APPEARANCE});
}
async function setupCharacterCreator():Promise<void> {
  bindCharacterControls();
  try{characterCatalog=await loadAppearanceCatalog();}
  catch{characterCatalog=null;}
  if(characterCatalog){appearanceSprites.preload(appearanceOf());updateCharacterControls();void drawCharacterPreview();}
  else updateCharacterControls();
}
function setIntroNote(message:string,tone:'info'|'good'|'warn'='info'):void{
  const note=$('intro-auth-note');if(!note)return;note.textContent=message;note.dataset.tone=tone;
}
function updateIntroAccount(snapshot?:FarmSnapshot|null):void{
  if(entryStart&&!entered)return;
  const account=snapshot?.account,google=$<HTMLButtonElement>('intro-google');
  $('enter-world').textContent=account?.signed_in?'Enter as '+account.display_name+' ▸':'Continue as guest ▸';
  if(introSigningIn&&!account?.signed_in)return;
  if(account?.signed_in){
    if(google){google.textContent='Signed in';google.disabled=true;}
    setIntroNote(`Saved instance · ${account.display_name}. Your character and plaza position follow your account.`,'good');
    return;
  }
  if(google){google.disabled=!authConfigured;google.textContent='Continue with Google';}
  setIntroNote(account
    ?authConfigured
      ?`Temporary account · ${account.display_name}. Your credits and crops save on this browser; sign in to link them to Google.`
      :`Temporary account · ${account.display_name}. Your credits and crops save for your next visit on this browser. Google sign-in is not configured on this deployment.`
    :authConfigured
      ?'Sign in with Google to save your character, plaza position and farm progress on every device.'
      :'Google sign-in is not configured on this deployment. Each browser gets a temporary account automatically; credits and crops are saved for your next visit.',authConfigured?'info':'good');
}
const characterTabs=[...character.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
let characterTab='overview',characterContentKey='',introSigningIn=false;
let creatorReady:Promise<void>|undefined;
function selectCharacterTab(tab:HTMLButtonElement,focus=false):void{
  characterTab=tab.dataset.characterTab!;
  for(const button of characterTabs){
    const selected=button===tab;
    button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
    $(button.getAttribute('aria-controls')!).hidden=!selected;
  }
  const tabs=tab.parentElement!;
  const edge=tabs.getBoundingClientRect(),rect=tab.getBoundingClientRect();
  if(rect.left<edge.left)tabs.scrollLeft+=rect.left-edge.left;
  else if(rect.right>edge.right)tabs.scrollLeft+=rect.right-edge.right;
  if(focus)tab.focus({preventScroll:true});
  renderCharacterMenu();
}
for(const [index,tab] of characterTabs.entries()){
  tab.onclick=()=>selectCharacterTab(tab);
  tab.onkeydown=event=>{
    let next:number;
    switch(event.key){
      case 'ArrowRight':next=(index+1)%characterTabs.length;break;
      case 'ArrowLeft':next=(index+characterTabs.length-1)%characterTabs.length;break;
      case 'Home':next=0;break;
      case 'End':next=characterTabs.length-1;break;
      default:return;
    }
    event.preventDefault();selectCharacterTab(characterTabs[next]!,true);
  };
}
function characterNotice(message:string,warn=false):void{
  const host=$('character-notice');host.hidden=!message;host.textContent=message;host.dataset.tone=warn?'warn':'info';
}
function characterStats(id:string,rows:ReadonlyArray<readonly [string,string|number]>):void{
  const host=$(id);host.replaceChildren();
  for(const [label,value] of rows){const cell=text('div','',host);text('dt',label,cell);text('dd',String(value),cell);}
}
function renderCharacterMenu():void{
  if(!character.open)return;
  const account=farmSnapshot?.account,progress=progressView,run=cave?.run;
  const catalog=equipmentCatalog(),equipped=account?.equipment.equipped;
  const weapon=catalog.find(item=>item.id===equipped?.weapon),armor=catalog.find(item=>item.id===equipped?.armor);
  const evidence=characterTab==='achievements'?currentTrophyEvidence():null;
  // Identical poll results must not replace buttons while a player is using them.
  const key=JSON.stringify([characterTab,entered,account?.display_name,account?.signed_in,account?.level,account?.xp,account?.credits,account?.xp_next,account?.level_progress,account?.seconds_played,account?.plots_used,account?.plots_limit,
    account?.inventory,account?.equipment,account?.hotbar,account?.stats,account?.cave,account?.discovery,progress,run?.player.hp,run?.player.stamina,run?.player.max_hp,run?.player.max_stamina,
    evidence?unlockedTrophyCount(trophyState,evidence):null]);
  if(key===characterContentKey)return;
  characterContentKey=key;
  $('character-name').textContent=account?.display_name??'Visitor';
  $('character-identity').textContent=account?(account.signed_in?'Saved account':'Guest · this browser'):'World identity';
  $('character-level').textContent=account?`Level ${account.level} · ${account.xp} XP`:'';
  const loadout=$('character-equipped');loadout.replaceChildren();
  for(const [label,item,id] of [['Weapon',weapon,equipped?.weapon],['Armor',armor,equipped?.armor]] as const){
    const row=text('li','',loadout);if(item)row.append(equipmentIconCanvas(item.id,2));
    const copy=text('div','',row);text('span',label,copy);text('strong',item?.name??id??(account?'None':'—'),copy);
  }
  const stats:Array<[string,string|number]>=account?[
    ['Level',account.level],['Credits',account.credits],['Play time',durationLabel(account.seconds_played)],['Harvested',account.stats.harvested],
    ['Deepest cave',account.cave?.deepest_depth??'—'],['Extractions',account.cave?.runs_extracted??'—'],
  ]:[];
  characterStats('character-stat-grid',stats);
  const combat:Array<[string,string|number]>=[];
  if(run){combat.push(['HP',`${Math.round(run.player.hp)} / ${run.player.max_hp}`],['Stamina',`${Math.round(run.player.stamina)} / ${run.player.max_stamina}`]);}
  if(weapon?.damage!==undefined)combat.push(['Weapon damage',weapon.damage]);
  if(weapon?.range!==undefined)combat.push(['Weapon reach',weapon.range]);
  if(armor?.mitigation!==undefined)combat.push(['Damage reduction',`${Math.round(armor.mitigation*100)}%`]);
  if(armor?.bonus_hp!==undefined)combat.push(['Armor HP bonus',`+${armor.bonus_hp}`]);
  if(account?.stats.cave_kills!==undefined)combat.push(['Cave kills',account.stats.cave_kills]);
  if(account?.cave)combat.push(['Cave defeats',account.cave.deaths]);
  characterStats('character-combat-grid',combat);
  $('character-combat-note').textContent=combat.length?'Cave stats · Arena uses standard loadouts.':'No cave stats to show yet.';
  $('character-account').hidden=!entered||!account;

  const host=document.getElementById(`character-content-${characterTab}`);
  if(!host)return;
  const focused=document.activeElement;
  const focusKey=focused instanceof HTMLElement&&host.contains(focused)?focused.dataset.characterAction:null;
  host.replaceChildren();
  if(!account){
    if(characterTab!=='overview')text('p','Account data is not available yet.',host);
    return;
  }
  switch(characterTab){
    case 'overview':
      text('p',`${account.discovery.sites.length} recorded discoveries · ${account.plots_used}/${account.plots_limit} farm plots`,host);
      if(account.cave?.relics.length)text('p',`Relics · ${account.cave.relics.map(id=>CAVE_RELICS.find(relic=>relic.id===id)?.name??id).join(', ')}`,host);
      break;
    case 'inventory': {
      const rows=Object.entries(account.inventory).filter(([,quantity])=>quantity>0);
      if(!rows.length)text('p','Your pack is empty.',host);
      const grid=text('ul','',host);grid.className='character-bag';
      for(const [id,quantity] of rows){
        const row=text('li','',grid);row.dataset.item=id;
        if(ITEM_ICON_IDS.includes(id))row.append(itemIconCanvas(id,2));
        text('span',catalog.find(item=>item.id===id)?.name??RESOURCE_ITEMS.find(item=>item.id===id)?.name??id,row);
        text('strong',`×${quantity}`,row);
      }
      text('p','Sell crops at the Bazaar. Switch to Equipment to manage gear and hotbar slots.',host);
      break;
    }
    case 'equipment': {
      text('h4','Hotbar',host);
      const slots=text('ol','',host);slots.className='character-hotbar';
      for(const [slot,id] of account.hotbar.slice(0,3).entries()){
        const row=text('li',id?catalog.find(item=>item.id===id)?.name??id:'Empty',slots);
        if(id&&entered){
          const clear=characterAction(`clear-${slot}`,'Clear',()=>hotbarCommand('clear',slot));
          clear.setAttribute('aria-label',`Clear hotbar slot ${slot+1}`);row.append(clear);
        }
      }
      equipmentSection(host,true);
      if(!entered)text('p','Enter the world to change equipment or hotbar slots.',host);
      break;
    }
    case 'progression': {
      text('p',`World level ${account.level} · ${account.xp} XP · ${Math.max(0,account.xp_next-account.xp)} XP to next level`,host);
      const bar=document.createElement('progress');bar.max=1;bar.value=account.level_progress;bar.setAttribute('aria-label','World level progress');host.append(bar);
      if(!account.signed_in){text('p','Sign in to track season objectives and verified activity across devices.',host);break;}
      if(!progress){text('p','Season progress is not available yet.',host);break;}
      text('h4',progress.season.title,host);
      text('p',`Season level ${progress.season.level} · ${progress.season.points} points · ${progress.season.points_next} to next level`,host);
      for(const [label,window] of [['Daily',progress.objectives.day],['Weekly',progress.objectives.week]] as const){
        text('h4',`${label} objectives · resets in ${resetLabel(window.resets_at)}`,host);
        for(const objective of window.items)objectiveRow(host,objective);
      }
      break;
    }
    case 'achievements':
      if(progress){
        text('h4',`Account badges · ${progress.achievements.unlocked}/${progress.achievements.total}`,host);
        for(const achievement of progress.achievements.items)achievementRow(host,achievement);
      }else text('p',account.signed_in?'Account badges are not available yet.':'Sign in for account achievement badges.',host);
      if(evidence){
        text('h4',`Trophy case · ${unlockedTrophyCount(trophyState,evidence)}/${TROPHY_CATALOG.length}`,host);
        text('p','See the Diary for your full trophy case, including browser-local discoveries.',host);
        for(const trophy of TROPHY_CATALOG){
          const view=trophyView(trophy,trophyState,evidence);
          if(view.unlocked)text('p',`✓ ${trophy.name} · ${trophy.authority==='server'?'World account':'This browser'}`,host);
        }
      }
      break;
  }
  if(focusKey){
    const next=host.querySelector<HTMLButtonElement>(`[data-character-action="${CSS.escape(focusKey)}"]`);
    (next&&!next.disabled?next:host.parentElement)?.focus({preventScroll:true});
  }
}
function openCharacter(mode:'entry'|'character'):void{
  if(character.open)return;
  if(chatOpen)closeChat();if(quickChatOpen)closeQuickChat();resetInput();
  character.dataset.mode=mode;
  character.setAttribute('closedby',mode==='entry'?'none':'closerequest');
  $('character-title').textContent=mode==='entry'?'Step into the live world':'Character';
  $('character-kicker').textContent=mode==='entry'?'AFTERGROWTH / ARRIVAL':'AFTERGROWTH / FIELD DOSSIER';
  $('character-close').hidden=mode==='entry';
  characterContentKey='';characterNotice('');character.showModal();
  selectCharacterTab(characterTabs[0]!);
  if(mode==='character')$('character-close').focus();
  if(!creatorReady)creatorReady=setupCharacterCreator();else void drawCharacterPreview();
}
void fetch('/api/world/auth',{signal:AbortSignal.timeout(5000)}).then(response=>response.ok?response.json():null).then(config=>{
  authConfigured=Boolean(config?.configured&&config?.publishable_key);updateIntroAccount(farmSnapshot);
}).catch(()=>{authConfigured=false;updateIntroAccount(farmSnapshot);});
$('intro-google').onclick=async()=>{
  if(!authConfigured||introSigningIn||entryStart&&!entered)return;
  introSigningIn=true;
  const button=$<HTMLButtonElement>('intro-google');button.disabled=true;setIntroNote('Opening sign-in…');
  try{
    // Finish the guest-cookie handshake before the existing Clerk adoption call.
    await farmRequest;
    const signed=await signInAbove(character);
    if(signed){savedProfileApplied=false;setIntroNote('Signed in. Loading your saved character…','good');await loadFarm();}
    else setIntroNote('Sign-in did not complete. You can still play as a guest.','warn');
  }catch(error){setIntroNote(error instanceof Error?error.message:'Sign-in failed','warn');}
  finally{introSigningIn=false;if(!farmSnapshot?.account?.signed_in)button.disabled=false;button.focus();}
};
$('avatar-change').onclick=()=>{if(entered)openCharacter('character');};
$('character-close').onclick=()=>{if(entered)character.close();};
$('character-account').onclick=()=>{if(entered){character.close();void showAccount();}};
$('plaza-tour-skip').onclick=()=>skipPlazaTour();
syncPlazaTourCard();
$('enter-world').onclick=enterWorld;
const legend=document.querySelector<HTMLDetailsElement>('.world-legend');if(legend&&matchMedia('(max-width:680px)').matches)legend.open=false;
legend?.querySelector('[data-close-legend]')?.addEventListener('click',()=>{legend.open=false;});
const worldMenu=document.querySelector<HTMLDetailsElement>('.world-menu');
const closeWorldMenu=()=>{if(worldMenu)worldMenu.open=false;};
const revealFooterPanel=(id:string):void=>{
  const panel=document.getElementById(id) as HTMLDetailsElement|null;if(!panel)return;
  panel.open=true;
  panel.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
};
if(worldMenu){
  for(const item of worldMenu.querySelectorAll<HTMLElement>('[data-world-menu]')){
    item.addEventListener('click',()=>{
      const action=item.dataset.worldMenu;closeWorldMenu();
      if(action==='directions'){if(legend)legend.open=true;}
      else if(action==='diary'||action==='discoveries')showDiary();
      else if(action==='season')void showSeason();
      else if(action==='events')void showEvents();
      else if(action==='help')revealFooterPanel('world-help');
      else if(action==='directory')revealFooterPanel('world-directory');
      else if(action==='account')void showAccount();
    });
  }
  for(const link of worldMenu.querySelectorAll<HTMLAnchorElement>('a'))link.addEventListener('click',()=>{
    const next=parseGraphicsQuality(link.dataset.quality);
    if(next)saveGraphicsPreference(next);
    closeWorldMenu();
  });
  worldMenu.querySelector(`[data-quality="${quality}"]`)?.setAttribute('aria-current','true');
  document.addEventListener('pointerdown',event=>{if(worldMenu.open&&!worldMenu.contains(event.target as Node))closeWorldMenu();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')closeWorldMenu();});
}
$('hud-account').onclick=()=>{void showAccount();};
$('hud-season').onclick=()=>{void showSeason();};
$('minimap-journal').onclick=()=>{showDiary();};
byId<HTMLButtonElement>('cave-potion-btn')?.addEventListener('click',()=>{void caveUsePotion3D();});
byId<HTMLButtonElement>('cave-defend-btn')?.addEventListener('click',()=>{void caveDefend3D();});
byId<HTMLButtonElement>('cave-respawn')?.addEventListener('click',()=>{void caveRespawn3D();});
byId<HTMLButtonElement>('cave-leave')?.addEventListener('click',()=>{void caveLeaveDead3D();});
window.addEventListener('keydown',event=>{
  if(!entered||!cave||!city||character.open||dialog.open)return;
  const target=event.target;
  if(target instanceof HTMLElement&&(target.matches('input,textarea,select')||target.isContentEditable))return;
  if(event.metaKey||event.ctrlKey||event.altKey)return;
  if(event.code==='KeyR'){event.preventDefault();void caveUsePotion3D();}
  if(event.code==='KeyF'){event.preventDefault();void caveDefend3D();}
});
/* Chat controls: T toggles the dock, Escape closes it, and typing in the chat
   input is ignored by the movement handler. */
chatToggle.onclick=()=>{if(chatOpen)closeChat();else openChat();};
for(const tab of chatRoot.querySelectorAll<HTMLElement>('[data-chat-tab]'))tab.onclick=()=>void setChatTab(tab.dataset.chatTab as ChatTab);
chatForm.addEventListener('submit',event=>{event.preventDefault();void sendChatFromInput();});
window.addEventListener('keydown',event=>{
  if(!entered||character.open||dialog.open)return;
  const target=event.target;
  const typing=target instanceof HTMLElement&&(target.matches('input,textarea,select')||target.isContentEditable);
  if(event.key==='Escape'&&chatOpen&&(!typing||target===chatInput)){event.preventDefault();closeChat();return;}
  if(typing||event.metaKey||event.ctrlKey||event.altKey)return;
  if(event.key==='t'||event.key==='T'){event.preventDefault();if(chatOpen)closeChat();else openChat();}
});
updateDiscoverySummary();
updateQuestGiverMarker();
syncRegion(false);
(window as unknown as {__worldTrophies?:()=>Record<string,unknown>}).__worldTrophies=()=>{
  const evidence=currentTrophyEvidence();
  return {unlocked:Object.keys(trophyState.unlocked),earned:TROPHY_CATALOG.filter(trophy=>trophyView(trophy,trophyState,evidence).unlocked).map(trophy=>trophy.id),
    claimable:TROPHY_CATALOG.filter(trophy=>trophyClaimable(trophy,evidence)).map(trophy=>trophy.id),
    duels:trophyState.duels.length,total:TROPHY_CATALOG.length};
};
character.addEventListener('cancel',event=>{if(!entered)event.preventDefault();});
$('interaction-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{
  // The frame loop already resets input while the dialog is open. Resetting
  // again from this (asynchronous) close event would swallow a key press made
  // between the dialog closing and the event arriving.
  requestAnimationFrame(()=>{
    const active=document.activeElement;
    if(!dialog.open&&(active===document.body||active===document.documentElement||dialog.contains(active)))canvas.focus();
  });
});
character.addEventListener('close',()=>{
  // Same reasoning as the interaction dialog: the frame loop owns input resets
  // while the setup dialog is open, so a late close event must not clear a
  // fresh key press.
  requestAnimationFrame(()=>{
    // Some browsers do not let a never-activated page veto native dismissal.
    if(!entered&&!introSigningIn&&!entryStart&&!stopped&&!character.open){character.showModal();return;}
    if(entered&&!character.open&&(restoreWorldFocus||document.activeElement===document.body))canvas.focus();
    restoreWorldFocus=false;
  });
});
function onWorldPointer(event:PointerEvent):void {
  if(!entered||!renderer||dialog.open||character.open||stopped)return;
  noteInputBurst();
  canvas.focus();if(city)return;
  const rect=canvas.getBoundingClientRect(),view=renderer.viewport();
  const point={x:camera.x+(event.clientX-rect.left)*view.width/rect.width,y:camera.y+(event.clientY-rect.top)*view.height/rect.height};
  const time=performance.now();
  const questHit=Math.hypot(point.x-questGiver.position.x,point.y-questGiver.position.y)<30;
  const actor=questHit?questGiver:npcs.find(a=>Math.hypot(point.x-a.position.x,point.y-a.position.y)<30);
  if(actor&&Math.hypot(player.position.x-actor.position.x,player.position.y-actor.position.y)<=72){
    moveTarget=null;
    clickSparkle(point,time);
    if(actor===questGiver)void interact({id:'quest-giver',type:'quest',position:questGiver.position,radius:72,label:'Talk to Marlow'});
    else void interact({id:actor.agentId!,type:'agent',position:actor.position,radius:72,label:`Inspect ${actor.name}`});
    return;
  }
  // Remote visitors are clickable too: their public profile opens when their
  // hashed ref is attached to the presence actor.
  const remote=[...remotePlayers.values()].find(value=>Math.hypot(point.x-value.actor.position.x,point.y-value.actor.position.y)<30);
  if(remote&&Math.hypot(player.position.x-remote.actor.position.x,player.position.y-remote.actor.position.y)<=72){
    const ref=remoteRefs.get(remote.actor.id);
    if(ref)void openProfile(ref);else farmHud.notice('That visitor is not signed in','info');
    return;
  }
  // Mouse and touch both walk to the tapped point, like a classic RPG.
  moveTarget=clampToWorld(actor?actor.position:point);
  targetStuckMs=0;targetLastPosition={...player.position};
  clickSparkle(moveTarget,time);
}
async function refreshProfiles():Promise<void> {
  if(stopped||!entered)return;
  try{
    profiles=await gateway.getAgentProfiles();
    if(Date.now()>=nextHistoryRefresh){
      nextHistoryRefresh=Date.now()+20_000;
      try{publicHistory=await gateway.history();}catch{publicHistory=[];}
    }
    for(const profile of profiles){
      const existing=npcs.find(npc=>npc.agentId===profile.id);
      if(existing)existing.recentWinner=profile.recentWinner;
    }
    updateWorldLabel();
    updateConnectionLabel();
    const directory=$('agent-directory'),current=new Set<string>();
    for(const profile of profiles){
      const id='directory-agent-'+profile.id;current.add(id);
      let b=document.getElementById(id) as HTMLButtonElement|null;
      if(!b){b=document.createElement('button');b.id=id;b.onclick=()=>showProfile(profile.id);directory.append(b);}
      b.textContent=`${profile.name} · ${profile.arenaStatus.toUpperCase()}${profile.roomId?` · ${profile.roomId.toUpperCase()}`:''}`;
    }
    for(const b of directory.querySelectorAll<HTMLButtonElement>('button'))if(!current.has(b.id))b.remove();
    if(requestedAgent&&entered){showProfile(requestedAgent);requestedAgent=null;}
  }catch{updateConnectionLabel();}
  if(!stopped)setTimeout(refreshProfiles,5000);
}
async function refreshWorldLive():Promise<void>{
  if(stopped)return;
  const [roomResult,survivalResult]=await Promise.allSettled([gateway.listRooms(),loadSurvivalSnapshot()]);
  const lines=liveMatchMessages(roomResult.status==='fulfilled'?roomResult.value:[],survivalResult.status==='fulfilled'?survivalResult.value:null);
  liveNotice.textContent=lines.length?`LIVE · ${lines[worldLiveIndex++%lines.length]}`:'LIVE · plaza open · the next public match is starting soon';
  liveNotice.hidden=!!city&&!lines.length;
}
function savePlazaTour():void{try{localStorage.setItem(TOUR_KEY,JSON.stringify({step:tourStep,done:tourDone}));}catch{}}
/** Mirror the saved tour progress into the intro card without rebuilding it. */
function syncPlazaTourCard():void{
  const list=document.getElementById('plaza-tour-steps');
  if(list){
    [...list.querySelectorAll('li')].forEach((item,index)=>{
      item.dataset.state=index<tourStep?'done':index===tourStep&&!tourDone?'current':'upcoming';
    });
  }
  const skip=document.getElementById('plaza-tour-skip') as HTMLButtonElement|null;
  if(skip)skip.hidden=tourDone;
}
function skipPlazaTour():void{
  if(tourDone)return;
  tourDone=true;savePlazaTour();syncPlazaTourCard();
  farmHud.notice('FIRST STEPS SKIPPED · EXPLORE AT YOUR OWN PACE','info');
}
function plazaTourGuide():{target:{x:number;y:number};label:string}|null{
  if(!entered||tourDone)return null;
  const step=PLAZA_TOUR[tourStep];
  return step?{target:{...step.target},label:step.label}:null;
}
/** Advance when the visitor reaches the current stop. Nothing is awarded. */
function updatePlazaTour():void{
  if(!entered||tourDone)return;
  if(!tourAnnounced){tourAnnounced=true;syncPlazaTourCard();const first=PLAZA_TOUR[tourStep];if(first&&!city)farmHud.notice(first.notice,'info');}
  const step=PLAZA_TOUR[tourStep];
  if(!step||Math.hypot(player.position.x-step.target.x,player.position.y-step.target.y)>step.radius)return;
  tourStep+=1;
  if(tourStep>=PLAZA_TOUR.length){
    tourDone=true;savePlazaTour();syncPlazaTourCard();
    farmHud.notice('FIRST STEPS COMPLETE · THE PLAZA IS YOURS','good');
  }else{
    savePlazaTour();syncPlazaTourCard();
    farmHud.notice(PLAZA_TOUR[tourStep]!.notice,'good');
  }
}
function farmGuide():{target:{x:number;y:number};label:string}|null{
  if(!entered||!farmSnapshot?.account)return null;
  const account=farmSnapshot.account;
  const carrying=CROPS.reduce((sum,kind)=>sum+(account.inventory[kind]||0),0);
  // Guidance is strictly local: a plot or the bazaar is only pointed at once
  // the visitor is standing within roughly 20 in-world metres of it.
  if(carrying>0)return withinFarmGuidance(player.position,farmSnapshot.bazaar.position)
    ?{target:{...farmSnapshot.bazaar.position},label:'Sell produce'}:null;
  const ready=farmSnapshot.tiles.filter(tile=>tile.mine&&tile.stage==='ready'&&withinFarmGuidance(player.position,tile.position));
  const candidates=ready.length?ready:farmSnapshot.tiles.filter(tile=>tile.stage==='wild'&&withinFarmGuidance(player.position,tile.position));
  if(!candidates.length)return null;
  const nearest=[...candidates].sort((a,b)=>Math.hypot(player.position.x-a.position.x,player.position.y-a.position.y)-Math.hypot(player.position.x-b.position.x,player.position.y-b.position.y)||a.id.localeCompare(b.id))[0]!;
  return {target:{...nearest.position},label:ready.length?`Harvest ${cropLabel(nearest.crop).toLowerCase()}`:'Plant a crop'};
}
/* Region-aware ambient motes: fireflies in the garden, warm dust at the
   market, pale motes in the north, violet embers near Duskfall. Visual only. */
let lastAmbientMoteAt=0;
const AMBIENT_MOTES:Record<string,{colors:string[];life:number;size:number;driftY:number}> = {
  city:{colors:['#e5c979','#d7b675','#f0e0b0'],life:2_600,size:1,driftY:-24},
  east:{colors:['#9fd283','#cfe2a8','#7fae6a'],life:3_200,size:2,driftY:-14},
  south:{colors:['#e0b47a','#f0cf75','#c98f4a'],life:2_800,size:1,driftY:-20},
  west:{colors:['#a7c489','#7f9f6a','#d8cb75'],life:3_000,size:2,driftY:18},
  north:{colors:['#dff4ff','#8fc8dd','#cfe9df'],life:3_600,size:1,driftY:12},
  frostline:{colors:['#dff4ff','#b7d9e5','#ffffff'],life:3_600,size:1,driftY:14},
  duskfall:{colors:['#dcc4f2','#a885d6','#f0c36f'],life:3_000,size:2,driftY:-10},
};
function ambientMotes(time:number):void {
  if(document.hidden||time-lastAmbientMoteAt<650)return;
  lastAmbientMoteAt=time;
  const spec=AMBIENT_MOTES[regionAt(player.position)];
  if(!spec)return;
  const x=player.position.x+(Math.random()*420-210),y=player.position.y+(Math.random()*280-140);
  particles.push({
    id:`ambient-${time}`,position:{x,y},
    velocity:{x:(Math.random()*2-1)*26,y:spec.driftY*(0.5+Math.random())},
    color:spec.colors[Math.floor(Math.random()*spec.colors.length)]!,expiresAt:time+spec.life,life:spec.life,size:spec.size,
  });
}
function frame(time:number):void {
  if(stopped||!entered||!renderer||!keyboard||!touch)return;
  const dt=Math.min(.1,(time-previous)/1000);previous=time;
  if(dialog.open||character.open)resetInput();
  const k=keyboard.read(),t=touch.read();
  if(k.x||k.y||k.interact||t.x||t.y||t.interact)noteInputBurst();
  if(cave&&city){updateCave3DFrame(time,dt,k,t);raf=requestAnimationFrame(frame);return;}
  // Start populating the city's resource meshes before the warm-up draw.
  if(city?.loading&&presenceClient?.player_id&&!presenceConnecting&&time>=resourceRefresh){
    resourceRefresh=time+5000;
    void loadWorldEconomy().catch(()=>{});
  }
  if(entered&&!city?.loading&&!dialog.open&&!character.open&&!quickChatOpen&&!document.hidden){
    const raw=normalizeInput(k.x+t.x,k.y+t.y,k.interact||t.interact);
    const input=city?.controls(raw,dt,player.position)??raw;
    if(input.x||input.y){moveTarget=null;targetStuckMs=0;}
    if(input.x||input.y||!moveTarget)moveActor(player,input,dt,city?.speed??150,city?.walls??WALLS,city?.blocked,city?.radius);
    else if(moveToward(player,moveTarget,dt,150,WALLS)){
      moveTarget=null;targetStuckMs=0;
      arrivalPuff(player.position,time);
    }else{
      const step=Math.hypot(player.position.x-targetLastPosition.x,player.position.y-targetLastPosition.y);
      targetStuckMs=step>.25?0:targetStuckMs+dt*1000;
      targetLastPosition={...player.position};
      if(targetStuckMs>650){moveTarget=null;targetStuckMs=0;}
    }
    if(player.movementState==='walking')footstepPuff(player.position,time);
    ambientMotes(time);
    for(const npc of npcs)if(npc.speech&&npc.speech.expiresAt<=time)npc.speech=undefined;
    const closeNpc=npcs.filter(npc=>Math.hypot(player.position.x-npc.position.x,player.position.y-npc.position.y)<170)
      .sort((a,b)=>Math.hypot(player.position.x-a.position.x,player.position.y-a.position.y)-Math.hypot(player.position.x-b.position.x,player.position.y-b.position.y)||a.id.localeCompare(b.id))[0];
    const closeProfile=closeNpc?.agentId?profiles.find(profile=>profile.id===closeNpc.agentId):undefined;
    const activeThoughts=npcs.filter(npc=>npc.speech&&npc.speech.expiresAt>time).length;
    if(closeNpc&&closeProfile&&!closeNpc.speech&&activeThoughts<3&&speechLimiter.allow(closeNpc.id,Date.now())){
      const count=(thoughtCounts.get(closeNpc.id)||0)+1;thoughtCounts.set(closeNpc.id,count);
      const rivalry=closeNpc.agentId?rivalryRecordFor(rivalryState,closeNpc.agentId):undefined;
      const speech=publicSpeech(closeProfile,closeNpc.activityState||'wander',thoughtSeed(closeNpc.id,count,Math.floor(Date.now()/60_000)),{visitorName,publicHistory,rivalry});
      closeNpc.speech={text:speech.text,expiresAt:time+24000,synthetic:speech.synthetic};
    }
    // Visitor-scoped refreshes wait for the presence join to own the visitor
    // cookie. Firing them from the first frame races the join, so one response
    // can mint a second identity and leave a ghost actor in the plaza.
    if(presenceClient?.player_id&&time>=resourceRefresh){resourceRefresh=time+5000;void loadWorldEconomy().catch(()=>{});void loadFarm();}
    const resourceTargets:Interactable[]=worldResources.filter(resource=>resource.available).map(resource=>({id:`resource:${resource.id}`,position:resource.position,radius:64,type:'zone',label:`${resource.kind==='ore'?`Mine ${resource.variant??'ore'}`:'Harvest plants'} · ${resource.rarity.replace('_',' ')}`}));
    const plotTargets:Interactable[]=(farmSnapshot?.tiles||[]).map(tile=>({id:`plot:${tile.id}`,position:tile.position,radius:70,type:'zone' as const,
      label:tile.stage==='wild'?'Plant a crop':tile.mine?(tile.stage==='ready'?`Harvest ${cropLabel(tile.crop).toLowerCase()}`:`${cropLabel(tile.crop).toLowerCase()} growing`):`${cropLabel(tile.crop).toLowerCase()} field`}));
    const targets=[...LANDMARKS,...resourceTargets,...plotTargets,...npcs.map(a=>({id:a.agentId!,position:a.position,radius:72,type:'agent' as const,label:`${a.speech&&a.speech.expiresAt>time?'Talk to':'Inspect'} ${a.name}`}))];
    if(city)for(const {actor} of remotePlayers.values()){
      if(city.facing(actor.position,player.position)){
        targets.push({id:actor.id,position:actor.position,radius:64,type:'agent',label:'View '+actor.name});
      }
    }
    nearby=city?.recordAt(player.position)?.target??nearestInteraction(player.position,targets);
    if(input.interact)void interact();
    if(!city?.intro)updatePlazaTour();
    if(player.movementState==='walking'&&time-lastMoveEvent>500){emit({type:'world:actor-moved',actorId:player.id,position:{...player.position}});lastMoveEvent=time;}
    if(time-lastSave>3000){persist();lastSave=time;}
  }else{player.movementState='idle';if(!entered||dialog.open||character.open)resetInput();}
  if(entered&&presenceClient&&!presenceConnecting&&time-lastPresenceMoveAt>=(city?100:80)){
    const state=`${player.position.x},${player.position.y},${player.facing},${player.movementState}`;
    if(state!==lastPresenceMoveState){
      lastPresenceMoveAt=time;const client=presenceClient;
      void client.move({...player.position},player.facing,player.movementState==='walking'?'walk':'idle').then(sent=>{
        if(sent)lastPresenceMoveState=state;
      }).catch(error=>{
        // A pair of packets arriving together is not a lost session. Leave
        // the new position dirty for the next movement tick.
        if(error?.code==='PRESENCE_RATE_LIMITED'){lastPresenceMoveAt=performance.now();return;}
        presenceError(client);
      });
    }
  }
  if(!preview&&entered&&!document.hidden&&lastPlayTick&&Date.now()-lastPlayTick>=15_000){
    const seconds=Math.min(30,Math.round((Date.now()-lastPlayTick)/1000));lastPlayTick=Date.now();
    void farmClient.post('heartbeat',{seconds}).then(result=>mergeFarmAccount(result.account as FarmAccount|undefined)).catch(()=>{});
  }
  // Season activity is a separate, bounded heartbeat. It only reports windows
  // that contained real input; the server re-checks elapsed time and caps.
  if(entered&&!document.hidden&&farmSnapshot?.account?.signed_in===true&&Date.now()-lastActiveReportAt>=15_000){
    const inputs=activeInputBursts,seconds=Math.min(30,Math.max(1,Math.round((Date.now()-lastActiveReportAt)/1000)));
    lastActiveReportAt=Date.now();activeInputBursts=0;
    if(inputs>0)void reportActive(seconds,inputs).then(progress=>{if(progress){progressView=progress;updateSeasonChip();}}).catch(()=>{});
  }
  const message=nearby
    ? nearby.prompt
      ? `${touchFirst?'TAP':'E'} · ${nearby.prompt.toUpperCase()}`
      : `${touchFirst?'Tap Interact':'E / Interact'} · ${nearby.label}`
    : city ? (touchFirst?'Drag to look · Joystick to walk':'WASD  Move     /     Drag  Look     /     Shift  Run     /     Space  Jump     /     E  Interact     /     H  Hide UI')
    : (touchFirst?'Tap the ground to walk · tap Interact near things':'WASD / arrows or click to move · E to interact');
  if(city){
    hint.hidden=!nearby&&!touchFirst;
    document.body.classList.toggle('has-action',Boolean(nearby));
  }
  if(hint.textContent!==message)hint.textContent=message;
  $<HTMLButtonElement>('interact').disabled=!nearby;
  if(entered)syncRegion(!dialog.open&&!character.open);
  minimap.update({
    player:player.position,facing:city?.heading??player.facing,markers:discoveryMarkers,
    humans:nearbyHumans(player.position,[...remotePlayers.values()].map(remote=>remote.actor.position)),
  },time);
  camera=followCamera(camera,player.position,renderer.viewport().width,renderer.viewport().height,dt);
  updateQuickChat(time);
  const interpolation=1-Math.exp(-14*Math.max(0,dt));
  for(const remote of remotePlayers.values()){
    if(city){interpolateSnapshot(remote.actor.position,remote.target,interpolation);continue;}
    remote.actor.position.x+=(remote.target.x-remote.actor.position.x)*interpolation;
    remote.actor.position.y+=(remote.target.y-remote.actor.position.y)*interpolation;
  }
  for(const actor of externalAgents){const target=externalTargets.get(actor.agentId!);if(target)interpolateSnapshot(actor.position,target,interpolation);}
  for(const npc of npcs){
    const target=npc.agentId?agentTargets.get(npc.agentId):undefined;if(!target)continue;
    if(city){interpolateSnapshot(npc.position,target,interpolation);continue;}
    npc.position.x+=(target.x-npc.position.x)*interpolation;
    npc.position.y+=(target.y-npc.position.y)*interpolation;
  }
  for(let index=particles.length-1;index>=0;index--)if(particles[index]!.expiresAt<=time)particles.splice(index,1);
  const farmGuideTarget=farmGuide();
  // Exposes the contextual guidance range to tests without changing rendering.
  const guideKey=farmGuideTarget?`${farmGuideTarget.label}@${Math.round(farmGuideTarget.target.x)},${Math.round(farmGuideTarget.target.y)}`:'';
  if(canvas.dataset.farmGuide!==guideKey)canvas.dataset.farmGuide=guideKey;
  // A local farm errand always outranks the first-steps tour.
  const tourGuideTarget=plazaTourGuide();
  const tourKey=tourGuideTarget?`${tourGuideTarget.label}@${Math.round(tourGuideTarget.target.x)},${Math.round(tourGuideTarget.target.y)}`:'';
  if(canvas.dataset.plazaTour!==tourKey)canvas.dataset.plazaTour=tourKey;
  const markerKey=questGiver.questMarker||'';
  if(canvas.dataset.questMarker!==markerKey)canvas.dataset.questMarker=markerKey;
  renderer.render({actors:[player,questGiver,...[...remotePlayers.values()].map(remote=>remote.actor),...npcs,...externalAgents],camera,nearby,time,resources:worldResources,particles,farmTiles:farmSnapshot?.tiles||[],guide:farmGuideTarget??tourGuideTarget,moveTarget});raf=requestAnimationFrame(frame);
}
window.addEventListener('pagehide',()=>{stopped=true;if(entered)persist();cancelAnimationFrame(raf);keyboard?.destroy();touch?.destroy();renderer?.destroy();
  if(presenceHeartbeat)window.clearInterval(presenceHeartbeat);if(presenceReconnect)window.clearTimeout(presenceReconnect);if(worldLiveTimer)window.clearInterval(worldLiveTimer);presenceClient?.close();presenceClient=undefined;});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
// The lab uses the production state and controller; no second renderer or game engine.
if(location.pathname==='/labs/world'){
  const lab=$('world-lab');lab.hidden=false;
  const teleport=async(position:{x:number;y:number})=>{await leavePresence();moveTarget=null;player.position=safePosition(position);persist();if(entered)startPresence();canvas.focus();};
  (window as unknown as {__worldTeleport?:(position:{x:number;y:number})=>Promise<void>}).__worldTeleport=teleport;
  for(const landmark of LANDMARKS){const b=document.createElement('button');b.textContent='Teleport: '+landmark.label;b.onclick=()=>{void teleport(landmark.position);};lab.append(b);}
  for(const [name,position] of Object.entries(EXPLORATION_PROBES)){const b=document.createElement('button');b.textContent='Walk probe: '+name;b.onclick=()=>{void teleport(position);};lab.append(b);}
  const badge=document.createElement('button');badge.textContent='Toggle preview crown';badge.onclick=()=>{if(npcs[0])npcs[0].recentWinner=!npcs[0].recentWinner;};lab.append(badge);
  const thought=document.createElement('button');thought.textContent='Offer nearest NPC thought';thought.onclick=()=>{
    const actor=[...npcs].sort((a,b)=>Math.hypot(a.position.x-player.position.x,a.position.y-player.position.y)-Math.hypot(b.position.x-player.position.x,b.position.y-player.position.y))[0];
    if(!actor?.agentId)return;
    // Profiles load asynchronously. Keep the lab control usable immediately by
    // falling back to the actor identity until the canonical profile arrives.
    const profile=profiles.find(value=>value.id===actor.agentId)??{name:actor.name,strategy:'analyst'};
    const preview={x:player.position.x+42,y:player.position.y};actor.position={...preview};agentTargets.set(actor.agentId,preview);labPinnedAgents.set(actor.agentId,performance.now()+60000);const speech=publicSpeech(profile,actor.activityState||'wander',7);actor.speech={text:speech.text,expiresAt:performance.now()+60000,synthetic:speech.synthetic};(window as unknown as {__labThoughtAgentName?:string}).__labThoughtAgentName=actor.name;
  };lab.append(thought);
  (window as unknown as {__worldQuestProbe?:unknown}).__worldQuestProbe={
    camps:CAMP_SITES.map(site=>({id:site.id,x:site.position.x,y:site.position.y+64})),
    questGiver:{...QUEST_GIVER.position},
  };
  const log=document.createElement('pre');lab.append(log);setInterval(()=>log.textContent=JSON.stringify({player:{...player.position,movementState:player.movementState,facing:player.facing},entered,interactionOpen:dialog.open,characterOpen:character.open,hidden:document.hidden,region:REGIONS[currentRegion],discovered:[...discoveries],minimap:{open:!minimap.isCollapsed(),markers:discoveryMarkers.length,outer:discoveryMarkers.filter(marker=>marker.kind!=='city').length},npcs:npcs.map(actor=>({id:actor.id,name:actor.name,position:{...actor.position},movementState:actor.movementState,activityState:actor.activityState,attention:!!actor.speech})),events},null,2),250);
}
async function initializeRenderer():Promise<void>{
  const opts:WebGLContextAttributes={antialias:quality!=='low',powerPreference:quality==='low'?'low-power':'high-performance'};
  // The strict probe is the actual context. Never start a second WebGL renderer.
  const strictContext=mayShowCity?canvas.getContext('webgl2',{...opts,failIfMajorPerformanceCaveat:true}):null;
  const cityContext=strictContext??(mayShowCity&&viewParam==='city'?canvas.getContext('webgl2',opts):null);
  const savedPosition=farmSnapshot?.account?.signed_in?farmSnapshot.account.profile?.position:null;
  if(preferredWorldView({requested:viewParam,stored:storedView,strictWebgl:!!strictContext,relaxedWebgl:!!cityContext})==='city'&&cityContext){
    try{
      $('city-boot').hidden=false;
      const {CityView,CAFE}=await import('./aftergrowth/index.js');
      if(stopped)return;
      const fresh=restartCafe||(!savedPosition&&!hasPlayedBefore&&!confirmedInTab&&!returningFromVenue&&navigation?.type!=='reload'&&!['/world','/world/','/labs/world'].includes(referrerPath));
      city=new CityView(canvas,fresh,restartCafe&&url.searchParams.get('wait')==='1',quality,cityContext);
      if(fresh){player.position={...CAFE};player.facing='up';}
      else if(!returningFromVenue)player.position=city.safe(savedPosition??loadSettings(city.safe).position);
      else player.position=city.safe(player.position);
      if(restartCafe){
        for(const key of ['spawn','wait','return'])url.searchParams.delete(key);
        history.replaceState(history.state,'',url);
      }
      if(localCity)$('cafe-replay').hidden=false;
      const toggle=$<HTMLAnchorElement>('switch-view');
      toggle.href='/world?view=map';toggle.textContent='Overhead map (legacy)';
      document.body.classList.add('first-person');
      if(matchMedia('(max-width: 800px)').matches)minimap.setCollapsed(true,true);
    }catch(error){
      $('city-boot').hidden=true;
      console.warn('First person unavailable. Using the overhead map.',error);
      city=undefined;
    }
  }
  if(!city&&cityContext){
    cityContext.getExtension('WEBGL_lose_context')?.loseContext();
    const replacement=canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(replacement);canvas=replacement;
  }
  if(!city&&location.pathname!=='/labs/world'){
    try{sessionStorage.setItem('world-view','map');}catch{}
    const back=document.createElement('a');back.href='/world?view=city';back.textContent='First person (3D)';
    document.querySelector('.world-header nav')?.prepend(back);
  }
  if(!city&&savedPosition&&!returningFromVenue)player.position=safePosition(savedPosition);
  renderer=city??new CanvasWorldRenderer(canvas);
  keyboard=new KeyboardInput(canvas,{holdDelayMs:QUICK_CHAT_HOLD_MS,onHold:openQuickChat,onHoldEnd:closeQuickChatFromHold});
  touch=new TouchJoystickInput($('joystick'),$('joystick-knob'),$<HTMLButtonElement>('interact'));
  // Act on the click immediately instead of waiting for the next frame's input
  // buffer, which a blur or reset can clear before it is read. Register this
  // after TouchJoystickInput so its click listener runs first and touch.reset()
  // clears its buffered interaction; otherwise a fast dialog close would replay
  // the same click on the next frame and reopen the dialog.
  $('interact').addEventListener('click',()=>{if(!entered||!nearby||character.open||dialog.open)return;touch?.reset();void interact();});
  canvas.addEventListener('pointerdown',onWorldPointer);
  const view=renderer.viewport();camera=followCamera({...MAP.spawn},player.position,view.width,view.height,100);
}

let entryStart:Promise<void>|null=null;
function enterWorld():void{
  if(entryStart||entered||stopped||introSigningIn)return;
  performance.mark('world-entry-confirmed');
  const button=$<HTMLButtonElement>('enter-world');button.disabled=true;button.textContent='Entering Aftergrowth…';
  entryStart=(async()=>{
    // A completed farm read establishes the visitor cookie before anything else
    // visitor-scoped can run. It also gives us the saved spawn before we join.
    if(!preview&&!farmSnapshot)await loadFarm();
    if(stopped)return;
    await initializeRenderer();
    if(stopped)return;
    try{
      sessionStorage.setItem('agent-world-entered','1');
      localStorage.setItem('lastseat-entry-v1',farmSnapshot?.account?.signed_in?'account':'guest');
    }catch{/* storage is optional */}
    entered=true;restoreWorldFocus=true;
    document.body.classList.remove('awaiting-entry');
    for(const element of document.querySelectorAll<HTMLElement>('[data-world-play]'))element.inert=false;
    if(character.open)character.close();
    const joined=startPresence();
    updateConnectionLabel();renderItemHud();
    if(!city?.loading)canvas.focus();
    lastPlayTick=lastActiveReportAt=Date.now();
    previous=performance.now();raf=requestAnimationFrame(frame);
    if(preview)return;
    void refreshProfiles();void refreshWorldLive();
    worldLiveTimer=window.setInterval(()=>void refreshWorldLive(),4000);
    void joined.then(()=>{
      if(stopped||!presenceClient?.player_id)return;
      void refreshSocialMe();
      void syncGameplayProfile().then(profile=>{if(profile)rivalryState=loadRivalryState();});
      if(!farmSnapshot||replayPosition)void loadFarm();
    });
  })().catch(error=>{
    console.warn('Unable to start the world',error);
    entryStart=null;
    button.disabled=false;button.textContent='Retry entry';openCharacter('entry');
    setIntroNote('Aftergrowth could not start. Try again or reload with the overhead map.','warn');
  });
}

const afterEntry=()=>{
  if(stopped)return;
  if(landingEntry||confirmedInTab)enterWorld();
  else{openCharacter('entry');void loadFarm();}
};
const entryGate=(window as Window & {entryGate?:Promise<unknown>}).entryGate??Promise.resolve();
void entryGate.then(afterEntry,afterEntry);
