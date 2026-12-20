import type { Interactable, Position, Rect } from './model.js';
import { COLOSSEUM } from './colosseum.js';
import { DUSKFALL_OBSTACLES, inDuskfallVerge } from './duskfall.js';
import { BLOCKCHAIN_HOUSE, BLOCKCHAIN_HOUSE_GARDENS, BLOCKCHAIN_HOUSE_INTERACTION, BLOCKCHAIN_HOUSE_RADIUS, BLOCKCHAIN_HOUSE_ROADS } from './blockchain-house.js';
import { HIDDEN_COMPANION } from './companion.js';
import { SCENIC_OBSTACLES, SCENIC_SITES, SCENIC_TRAILS, inScenicClearing } from './scenery.js';
// World coordinates retain the original plaza coordinates. The map extends
// around them, so saved positions and every existing entrance remain valid.
// The world is now roughly twice the old area. It is painted into four
// offscreen chunks by the renderer so no single surface approaches the 16.7M
// pixel canvas ceiling used by mobile Safari.
export const MAP = { minX: -2200, minY: -2600, maxX: 4100, maxY: 2900, width: 6300, height: 5500, tile: 32, spawn: { x: 772, y: 500 } };
export const WORLD_BOUNDS = { minX: MAP.minX + 52, minY: MAP.minY + 76,
  maxX: MAP.minX + MAP.width - 52, maxY: MAP.minY + MAP.height - 52 };
/** The hand-authored town inside the procedural outer ring. */
export const CORE_BOUNDS = { minX: -896, minY: -576, maxX: 2688, maxY: 1728 };
export type RingSide = 'north' | 'south' | 'east' | 'west';
/** Dirt loop through the outer districts. Caves and ruins branch from it.
 * The loop keeps the original town ring; the doubled map adds a long northern
 * pass, deep outer woods and remote shrine trails beyond it. */
export const OUTER_LOOP = { left: -1160, right: 2960, top: -880, bottom: 2000 };
export interface ExplorationSite {
  id:string; kind:'cave'|'ruin'|'shrine'|'pass'; facing:RingSide; radius:number; position:Position;
  label:string; description:string; discovery:string;
  /** Optional rune identity so neighbouring shrines never read as copies. */
  accent?:'moss'|'amber'|'violet'|'frost';
  /** Optional action wording when the default kind prompt would be misleading. */
  prompt?:string;
  /** Locked thresholds show a level requirement and never transfer the visitor. */
  requiredLevel?:number;
  /** Hidden sites are not painted or journal-listed until a visitor finds them. */
  hidden?:boolean;
  /** A riddle shown in the diary while a hidden site is still undiscovered. */
  hint?:string;
}
/** Action wording is intentionally literal: only interactions that exist. */
export const EXPLORATION_PROMPTS = {
  cave:'Enter cave',ruin:'Inspect ruins',shrine:'Visit shrine',pass:'Cross the pass',camp:'Rest at camp',
} as const;
/**
 * Generated landmarks sit on the outer dirt loop. They add destinations and
 * interaction text without another map or a second renderer. The coordinates
 * are deterministic and remain outside every hand-authored path and building.
 */
/** The southern darklands are teased now and stay sealed until their update. */
export const DUSKFALL_REQUIRED_LEVEL = 12;
export const EXPLORATION_SITES: ExplorationSite[] = [
  {id:'cave-north',kind:'cave',facing:'south',position:{x:-700,y:OUTER_LOOP.top},radius:78,label:'Northern cave',
    description:'A cold draft slips from a crack in the hillside. Stacked stones mark the entrance.',
    discovery:'Pale crystal glints just inside the mouth, too deep to reach without a light.'},
  {id:'cave-east',kind:'cave',facing:'west',position:{x:OUTER_LOOP.right,y:300},radius:78,label:'Tideworn cave',
    description:'Warm air breathes from the eastern cave and carries a faint smell of iron.',
    discovery:'Old tool marks score the walls near the entrance, as if someone once mined here.'},
  {id:'cave-south',kind:'cave',facing:'north',position:{x:1250,y:OUTER_LOOP.bottom},radius:78,label:'Rootbound cave',
    description:'Tree roots stitch the ceiling of this low cave together above the southern trail.',
    discovery:'A shallow pool at the threshold reflects daylight back into the dark.'},
  {id:'cave-west',kind:'cave',facing:'east',position:{x:OUTER_LOOP.left,y:900},radius:78,label:'West hollow',
    description:'A wide, dry cave used by travellers as a windbreak on the western trail.',
    discovery:'Charcoal and a child-sized spiral carving remain on the back wall.'},
  {id:'sunken-shrine',kind:'shrine',facing:'east',position:{x:OUTER_LOOP.left-204,y:420},radius:74,label:'Sunken shrine',accent:'moss',
    description:'Broken pillars lean out of the moss beside the outer loop.',
    discovery:'A mossy offering bowl rests at the centre of the stones, long since empty.'},
  {id:'mossy-ruin',kind:'ruin',facing:'west',position:{x:OUTER_LOOP.right+192,y:OUTER_LOOP.top},radius:74,label:'Mossy ruin',
    description:'The collapsed footing of an old watchpost blends into the northern trees.',
    discovery:'A weather-beaten marker still points back toward the plaza.'},
  {id:'old-watchtower',kind:'ruin',facing:'north',position:{x:560,y:OUTER_LOOP.bottom+202},radius:74,label:'Old watchtower',
    description:'A lantern keeper once watched the road to Duskfall from this now overgrown tower footing.',
    discovery:'A worn lintel reads: LAST LIGHT BEFORE DUSKFALL. The keeper left an empty wick tray behind.'},
  {id:'whispering-grove',kind:'shrine',facing:'west',position:{x:OUTER_LOOP.right+192,y:1250},radius:74,label:'Whispering grove',accent:'amber',
    description:'A ring of old trees surrounds a small standing stone east of the loop.',
    discovery:'A wind chime of bone and tin hangs from a branch, moving without wind.'},
  // Remote districts reward the walk: each sits off its own trail beyond the
  // loop, with rock, water or old construction instead of more empty grass.
  {id:'shattered-ridge',kind:'ruin',facing:'south',position:{x:2700,y:-1010},radius:82,label:'Shattered ridge',
    description:'A spine of split stone rises above the northern tree line. The path ends at a narrow gap between two slabs.',
    discovery:'Chisel marks on the inner face suggest the gap was once a doorway.'},
  {id:'rift-monolith',kind:'shrine',facing:'east',position:{x:-1320,y:-790},radius:78,label:'Rift monolith',accent:'violet',
    description:'A dark standing stone leans over a shallow depression in the north-west scrub.',
    discovery:'A ring of smaller stones holds rainwater; a cold draft rises from the centre.'},
  {id:'old-quarry',kind:'ruin',facing:'east',position:{x:-1320,y:1560},radius:84,label:'Old quarry',
    description:'Stepped cuts in the hillside mark a quarry long since abandoned. A cracked handcart rests by the trail.',
    discovery:'Rust-stained pick heads lie scattered below the upper ledge.'},
  {id:'echo-cave',kind:'cave',facing:'west',position:{x:3090,y:1360},radius:78,label:'Echo cave',
    description:'A low black mouth in the eastern ridge returns every footstep a heartbeat late.',
    discovery:'Old torch brackets are fixed into the rock just inside the entrance.'},
  {id:'lantern-grove',kind:'shrine',facing:'west',position:{x:3090,y:1760},radius:78,label:'Lantern grove',accent:'amber',
    description:'Dead lanterns hang from the outer trees beside the south-east trail.',
    discovery:'One lantern still holds a dry wick, as if someone meant to return and light it.'},
  // The northern pass is the long approach to a separate snow destination.
  // The other three sites sit deep in the widened ring, each with its own
  // trail back to the loop and its own rune colour.
  {id:'frostgate-pass',kind:'pass',facing:'south',position:{x:576,y:-2320},radius:94,label:'Frostgate Pass',accent:'frost',
    description:'Two black cliffs close around a carved gate. Cold air pours through the gap and the stones are dusted with old snow.',
    discovery:'Beyond the arch the trail turns white. A rune-cut keystone names the northern crossing: FROSTGATE.'},
  {id:'starfall-circle',kind:'shrine',facing:'east',position:{x:-1820,y:-560},radius:78,label:'Starfall circle',accent:'violet',
    description:'A ring of pale stones leans inward beneath the north-west trees. Violet marks catch the light along their inner faces.',
    discovery:'The stones are warm to the touch. Fine silver grit fills the centre, as if something fell there long ago.'},
  {id:'ember-shrine',kind:'shrine',facing:'west',position:{x:3720,y:520},radius:78,label:'Ember shrine',accent:'amber',
    description:'A squat stone shrine stands alone in the far eastern grass, its runes banked like coals.',
    discovery:'The bowl at its foot is still warm. A single ember turns over in the ash without going out.'},
  {id:'hollow-arch',kind:'ruin',facing:'north',position:{x:900,y:2600},radius:82,label:'Hollow arch',accent:'moss',
    description:'A broken arch spans the southern meadow trail. Grass grows through the fallen lintel.',
    discovery:'The keystone is missing, but the arch still frames the old road back toward the city.'},
  // A sealed southern threshold. The darklands beyond are intentionally not
  // built yet: the gate only advertises the future region and its level band.
  {id:'duskfall-gate',kind:'pass',facing:'north',position:{x:300,y:2660},radius:94,label:'Duskfall Gate',accent:'violet',
    prompt:'Inspect the sealed gate',requiredLevel:DUSKFALL_REQUIRED_LEVEL,
    description:'The wardens built a basalt throat around this black iron gate. Amber lanterns still burn beside its mossy pillars.',
    discovery:'Violet runes pulse along the lintel. A worn plate reads: DUSKFALL — LEVEL 12. Tool marks show the gate was barred from the far side.'},
  // Quiet signs: no marker points at them. Each sits beside a place a curious
  // visitor already has a reason to stand, and the diary offers only a riddle.
  {id:'colosseum-echo',kind:'shrine',facing:'south',position:{x:COLOSSEUM.center.x+90,y:COLOSSEUM.center.y},radius:66,label:'Colosseum echo',accent:'amber',hidden:true,
    hint:'Stand inside the Colosseum and listen for a crowd that is no longer there.',
    description:'The sand is scuffed in a ring around this spot. Sound behaves strangely inside the walls.',
    discovery:'For a breath the old crowd chant returns: ONE SEAT LEFT. A laurel and a tally of long-past bouts are carved underfoot.'},
  {id:'garden-moth',kind:'shrine',facing:'west',position:{x:1810,y:690},radius:66,label:'Gold-dust moth',accent:'moss',hidden:true,
    hint:'Something small lands in the botanical garden when the fountain is in sight.',
    description:'A pale flicker moves between the flower beds, never settling for long in the open garden.',
    discovery:'A moth with gold-dusted wings rests on the oldest bed. Its wings carry the same crest as the plaza fountain.'},
  {id:'shrine-keepsake',kind:'ruin',facing:'east',position:{x:OUTER_LOOP.left-204,y:510},radius:66,label:'Keeper keepsake',hidden:true,
    hint:'The sunken shrine keeps more than an empty bowl.',
    description:'Loose stones and an empty offering bowl. Something metal catches the light beneath the moss.',
    discovery:'Beneath the bowl: a keeper tally of twelve nights, three lamps and one road, signed with the same spiral carved in the west hollow.'},
  {id:'forest-waystone',kind:'shrine',facing:'south',position:{x:1379,y:563},radius:66,label:'Wayfarer\'s waystone',accent:'moss',hidden:true,prompt:'Inspect the waystone',
    hint:'The waystation arch stands east of the sleeper bus. A waystone waits by the cistern.',
    description:'A waist-high stone slab stands beside the dry cistern. Copper wire is wound around its base, long since green with age.',
    discovery:'The carving reads: REST, THEN WALK. Under the clay: OLIVE CLOISTER, ONE MARK. The keepers left the round for anyone still walking.'},
  {id:'whispering-stone',kind:'shrine',facing:'east',position:{x:3352,y:1292},radius:66,label:'Whisper stone',accent:'amber',hidden:true,prompt:'Inspect the whisper stone',
    hint:'The olive cloister keeps a leaning stone at the far end of its broken arcade.',
    description:'A tilted slab leans against the fallen cloister. Air moves through its cracks with a low, hollow sound.',
    discovery:'The hollow faces east: at dusk the old grove still whispers a short count of names, none of them spoken clearly. Below them, cut small: LANTERN CHAPEL, SOUTH.'},
  {id:'lantern-vigil',kind:'shrine',facing:'east',position:{x:3304,y:1684},radius:66,label:'Keeper\'s lantern',accent:'amber',hidden:true,prompt:'Inspect the keeper\'s lantern',
    hint:'The chapel on the eastern terrace kept one light for the last bus.',
    description:'A copper lantern sits on the stone altar inside the broken apse, its glass clouded by seasons of dust.',
    discovery:'The lantern still holds a dry wick and a folded scrap of canvas: "For whoever arrives after the last bus. Keep it lit." The round ends here, or begins again at the waystation.'},
];
/** Small deterministic PRNG keeps generated content stable between sessions. */
function seededRandom(seed:number):()=>number {
  let state=seed>>>0;
  return ()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
}
export type WorldZone = 'plaza'|'arena'|'research'|'table_area'|'forest'|'forest_edge'|'garden'|'agency'|'market'|'path_north'|'path_east'|'west_expansion'|'east_expansion'|'north_expansion'|'south_expansion'|'campfire_clearing';
export const ZONES: Record<WorldZone, Rect> = {
  plaza:{x:320,y:300,width:880,height:620}, arena:{x:780,y:96,width:300,height:620}, research:{x:680,y:96,width:300,height:230},
  forest:{x:1120,y:128,width:440,height:900}, garden:{x:1440,y:460,width:760,height:680}, agency:{x:1440,y:96,width:260,height:260},
  table_area:{x:96,y:416,width:252,height:276},forest_edge:{x:1840,y:80,width:680,height:800},
  path_north:{x:400,y:-520,width:360,height:800}, path_east:{x:1056,y:420,width:704,height:300},
  west_expansion:{x:-820,y:-360,width:800,height:1360},east_expansion:{x:1800,y:-360,width:800,height:1360},
  north_expansion:{x:0,y:-500,width:1600,height:480},south_expansion:{x:0,y:1160,width:1800,height:480},
  campfire_clearing:{x:1930,y:660,width:340,height:280},
  market:{x:280,y:1120,width:1240,height:530},
};
/**
 * The authored central plaza floor. The renderer paints its stonework inside
 * this rectangle, and the first path entry keeps using the same geometry so
 * collision, minimap projection and the original layout stay unchanged.
 */
export const PLAZA_FLOOR: Rect = { x: 392, y: 300, width: 760, height: 560 };
/**
 * The fountain footprint is shared by collision, art, floor medallion and tests.
 * It sits at the exact centre of the plaza floor: the social square is built
 * around it, and Marlow keeps his established spot north of it.
 */
export const FOUNTAIN: Rect = { x: 716, y: 548, width: 112, height: 64 };
export type BuildingKind = 'major'|'house'|'stall';
export interface Building extends Rect { name:string;color:string;roof?:string;accent?:string;kind?:BuildingKind;custom?:'blockchain-house' }
export const BUILDINGS: Building[] = [
  { x:112,y:120,width:256,height:176,name:'AGENT HOUSE',color:'#9e7154',roof:'#493d3a',kind:'major' },
  { x:704,y:120,width:240,height:176,name:'RESEARCH HOUSE',color:'#71938b',roof:'#344845',kind:'major' },
  { x:610,y:-840,width:340,height:280,name:'ARENA',color:'#b18355',roof:'#493d36',kind:'major' },
  { x:1464,y:128,width:208,height:160,name:'AGENCY',color:'#806b80',roof:'#443b4a',kind:'major' },
  { x:-340,y:1010,width:236,height:156,name:'DETENTION COMPOUND',color:'#6f7070',roof:'#343d45',kind:'major' },
  // Compact background buildings break up the expanded districts without
  // competing with the four major landmarks.
  {x:-690,y:170,width:142,height:112,name:'WEST COTTAGE',color:'#8f7559',roof:'#4d5c46',accent:'#d1bd86',kind:'house'},
  {x:-410,y:610,width:164,height:120,name:'TRAIL HOUSE',color:'#7f7861',roof:'#604842',accent:'#b7c796',kind:'house'},
  {x:-170,y:-270,width:148,height:110,name:'NORTH LODGE',color:'#8a6f58',roof:'#465a62',accent:'#d5bd88',kind:'house'},
  {x:920,y:-330,width:170,height:120,name:'LOOKOUT',color:'#7b7968',roof:'#6f4c43',accent:'#b9d0a0',kind:'house'},
  {x:2210,y:160,width:158,height:116,name:'GARDEN HOME',color:'#8c795b',roof:'#495f4b',accent:'#d4c787',kind:'house'},
  {x:2290,y:1160,width:176,height:124,name:'EAST WORKSHOP',color:'#727b72',roof:'#514c61',accent:'#d6b578',kind:'house'},
  {x:110,y:1210,width:166,height:126,name:'MARKET HOME',color:'#907359',roof:'#5e493e',accent:'#d8bd83',kind:'house'},
  {x:1370,y:1450,width:164,height:126,name:'STORE HOUSE',color:'#777a66',roof:'#405b58',accent:'#c8bd85',kind:'house'},
  {x:790,y:-440,width:150,height:108,name:'NORTH COTTAGE',color:'#8b735b',roof:'#4d5968',accent:'#d7c48c',kind:'house'},
  {x:1120,y:880,width:150,height:112,name:'FOREST CABIN',color:'#786c54',roof:'#425643',accent:'#c6b97e',kind:'house'},
  {x:800,y:1570,width:170,height:90,name:'SOUTH COTTAGE',color:'#89745e',roof:'#6b4943',accent:'#d8c08a',kind:'house'},
  // The bazaar is decorative world building. Its exchange stall deliberately
  // uses fictional signage and never presents live balances or execution.
  {x:390,y:1200,width:136,height:88,name:'FOOD',color:'#8f6248',roof:'#a65f4e',accent:'#f0c36f',kind:'stall'},
  {x:610,y:1168,width:142,height:92,name:'EXCHANGE',color:'#343a37',roof:'#252a29',accent:'#e1b94d',kind:'stall'},
  {x:1030,y:1185,width:150,height:92,name:'TREASURY',color:'#526b70',roof:'#40515e',accent:'#d8b865',kind:'stall'},
  {x:1210,y:1308,width:142,height:90,name:'TOOLS',color:'#6f6659',roof:'#4e5352',accent:'#c7a86f',kind:'stall'},
  {x:470,y:1490,width:150,height:90,name:'GOODS',color:'#77634f',roof:'#59624b',accent:'#d7c38b',kind:'stall'},
];
// The Blockchain House is a major institution rather than a background house:
// its art is hand-painted in blockchain-house-art.ts and its collision is the
// same authored footprint every other building uses.
BUILDINGS.push(BLOCKCHAIN_HOUSE);
/** The Colosseum is a real walled structure, not just a painted landmark. */
export const COLOSSEUM_FOOTPRINT: Rect = { ...COLOSSEUM.outer };
const { outer: co, inner: ci, entrance: ce } = COLOSSEUM;
export const COLOSSEUM_WALLS: Rect[] = [
  { x: co.x, y: co.y, width: co.width, height: ci.y - co.y },
  { x: co.x, y: ci.y + ci.height, width: co.width, height: co.y + co.height - (ci.y + ci.height) },
  { x: ci.x + ci.width, y: ci.y, width: co.x + co.width - (ci.x + ci.width), height: ci.height },
  { x: co.x, y: ci.y, width: ci.x - co.x, height: ce.y - ci.y },
  { x: co.x, y: ce.y + ce.height, width: ci.x - co.x, height: ci.y + ci.height - (ce.y + ce.height) },
];
export function insideColosseumFootprint(point: Position, radius = 0): boolean {
  return point.x + radius > COLOSSEUM_FOOTPRINT.x
    && point.x - radius < COLOSSEUM_FOOTPRINT.x + COLOSSEUM_FOOTPRINT.width
    && point.y + radius > COLOSSEUM_FOOTPRINT.y
    && point.y - radius < COLOSSEUM_FOOTPRINT.y + COLOSSEUM_FOOTPRINT.height;
}
export interface GroundArea extends Rect {color:string}
// Blocky overlapping terrain areas replace the old long polygon diagonals.
// The hand-authored central palette is restored exactly: this is the plaza
// grass character the renderer builds on. Only the renderer's tint field adds
// broader variation on top, so these authored colours stay the reference.
export const TERRAIN_AREAS: GroundArea[] = [
  {x:-830,y:-490,width:410,height:650,color:'#34513f'},{x:-620,y:-390,width:360,height:400,color:'#34513f'},{x:-830,y:840,width:470,height:780,color:'#355240'},
  {x:-610,y:760,width:320,height:520,color:'#355240'},{x:-100,y:-500,width:510,height:340,color:'#35513e'},{x:180,y:-390,width:380,height:270,color:'#35513e'},
  {x:1900,y:-490,width:660,height:1580,color:'#2d4c39'},{x:1810,y:240,width:420,height:620,color:'#2d4c39'},
  // The garden approaches in short steps so the biome edge reads as pixel
  // terrain instead of one tall vector-like seam.
  {x:1460,y:470,width:690,height:170,color:'#3d6047'},{x:1510,y:640,width:640,height:180,color:'#3d6047'},
  {x:1570,y:820,width:580,height:220,color:'#3d6047'},{x:1660,y:1040,width:490,height:150,color:'#3d6047'},
  {x:1780,y:530,width:440,height:520,color:'#3d6047'},
];
// Three stepped bands per side darken the outer ring without one giant
// vector-like rectangle. The old map remains untouched underneath.
export const OUTER_TERRAIN_AREAS: GroundArea[] = [
  // Outskirts keep their biome identity, but each old band colour is pulled
  // 65% back toward the plaza grass so no single giant rectangle dominates.
  {x:MAP.minX+40,y:MAP.minY+40,width:MAP.width-80,height:220,color:'#2d4939'},
  {x:MAP.minX+96,y:MAP.minY+200,width:MAP.width-192,height:200,color:'#324d3d'},
  {x:MAP.minX+180,y:MAP.minY+340,width:MAP.width-360,height:150,color:'#2e4b3a'},
  {x:MAP.minX+40,y:MAP.maxY-260,width:MAP.width-80,height:220,color:'#2d4939'},
  {x:MAP.minX+96,y:MAP.maxY-400,width:MAP.width-192,height:200,color:'#324d3d'},
  {x:MAP.minX+180,y:MAP.maxY-490,width:MAP.width-360,height:150,color:'#2e4b3a'},
  {x:MAP.minX+40,y:MAP.minY+360,width:200,height:MAP.height-760,color:'#2e4b3a'},
  {x:MAP.minX+160,y:MAP.minY+400,width:180,height:MAP.height-840,color:'#334e3e'},
  {x:MAP.minX+280,y:MAP.minY+440,width:160,height:MAP.height-920,color:'#2e4b3a'},
  {x:MAP.maxX-240,y:MAP.minY+360,width:200,height:MAP.height-760,color:'#2e4b3a'},
  {x:MAP.maxX-340,y:MAP.minY+400,width:180,height:MAP.height-840,color:'#334e3e'},
  {x:MAP.maxX-440,y:MAP.minY+440,width:160,height:MAP.height-920,color:'#2e4b3a'},
  // Remote texture: dense woodland in the wet corners and bare ridge bands
  // around the quarry and shattered stone. Painted under paths and props.
  {x:MAP.minX+120,y:MAP.minY+180,width:360,height:340,color:'#2b4538'},
  {x:MAP.maxX-620,y:MAP.minY+140,width:420,height:420,color:'#2b4538'},
  {x:MAP.maxX-520,y:MAP.maxY-760,width:440,height:460,color:'#2b4538'},
  {x:MAP.minX+120,y:MAP.maxY-720,width:420,height:380,color:'#2c473a'},
  {x:2540,y:-1010,width:380,height:190,color:'#36453c'},
  {x:MAP.minX+90,y:1420,width:420,height:230,color:'#36453c'},
  // Broad biome patches keep the widened ring varied: mossy north-west,
  // dark pine east, dry quarry grass and a softer southern meadow.
  {x:MAP.minX+260,y:OUTER_LOOP.top-260,width:760,height:330,color:'#33503e'},
  {x:OUTER_LOOP.right-720,y:OUTER_LOOP.top-300,width:660,height:360,color:'#2f4b3b'},
  {x:MAP.minX+220,y:OUTER_LOOP.bottom-220,width:820,height:300,color:'#375340'},
  {x:OUTER_LOOP.right-760,y:OUTER_LOOP.bottom-260,width:700,height:340,color:'#314d3d'},
  {x:OUTER_LOOP.left-260,y:560,width:300,height:520,color:'#385542'},
  {x:OUTER_LOOP.right-80,y:980,width:280,height:520,color:'#2d4939'},
  // The doubled ring adds cold tundra, deep woodland and meadow bands so the
  // new outer distances never repeat the old edge as a flat green shelf.
  {x:MAP.minX+120,y:MAP.minY+80,width:1900,height:760,color:'#364940'},
  {x:MAP.minX+1000,y:MAP.minY+40,width:2500,height:900,color:'#384a41'},
  {x:MAP.maxX-1300,y:MAP.minY+120,width:1200,height:820,color:'#32463c'},
  {x:MAP.minX+180,y:MAP.minY+260,width:2200,height:460,color:'#3a4d43'},
  {x:MAP.minX+2400,y:MAP.minY+140,width:900,height:420,color:'#415249'},
  {x:MAP.minX+80,y:MAP.maxY-820,width:1700,height:760,color:'#36523f'},
  {x:MAP.maxX-1500,y:MAP.maxY-900,width:1400,height:840,color:'#314d3d'},
  {x:MAP.minX+80,y:1360,width:720,height:980,color:'#334e3f'},
  {x:MAP.maxX-720,y:920,width:640,height:1080,color:'#2f4b3b'},
];
TERRAIN_AREAS.push(...OUTER_TERRAIN_AREAS);
export interface WorldPath extends Rect {color?:string;surface?:'clearing'}
/** Dirt spurs from the loop to the generated shrines and outer camps. */
export const OUTER_EXPLORATION_PATHS: WorldPath[] = [
  {x:OUTER_LOOP.left-204,y:420,width:204,height:56,color:'#786b55'},
  {x:OUTER_LOOP.right,y:OUTER_LOOP.top-28,width:192,height:56,color:'#786b55'},
  {x:532,y:OUTER_LOOP.bottom-28,width:56,height:202,color:'#786b55'},
  {x:OUTER_LOOP.right,y:1222,width:192,height:56,color:'#786b55'},
  // Trails to the remote districts. They join the same outer loop, so every
  // site stays reachable through one continuous route network.
  {x:2672,y:-1010,width:56,height:158,color:'#786b55'},
  {x:-1320,y:-818,width:188,height:56,color:'#786b55'},
  {x:-1320,y:1532,width:188,height:56,color:'#786b55'},
  {x:2840,y:1332,width:278,height:56,color:'#786b55'},
  {x:2840,y:1732,width:278,height:56,color:'#786b55'},
  // The long northern approach to Frostgate. It joins the loop connector and
  // widens into a stone forecourt at the gate.
  {x:548,y:-2320,width:56,height:1468,color:'#6f6657'},
  {x:452,y:-2352,width:248,height:84,color:'#6f6657'},
  // Trails to the three new outer landmarks. Each starts on the loop.
  {x:-1820,y:-588,width:688,height:56,color:'#786b55'},
  {x:-1868,y:-616,width:132,height:112,color:'#6f6553'},
  {x:2960,y:492,width:800,height:56,color:'#786b55'},
  {x:3652,y:472,width:132,height:112,color:'#6f6553'},
  {x:872,y:2000,width:56,height:632,color:'#786b55'},
  {x:836,y:2540,width:132,height:112,color:'#6f6553'},
  // The sealed southern approach: a darker spur from the loop to Duskfall.
  {x:272,y:OUTER_LOOP.bottom-28,width:56,height:700,color:'#5d5850'},
  {x:176,y:2628,width:248,height:84,color:'#55514b'},
];
export const OUTER_LOOP_PATHS: WorldPath[] = [
  {x:OUTER_LOOP.left-28,y:OUTER_LOOP.top-28,width:OUTER_LOOP.right-OUTER_LOOP.left+56,height:56,color:'#786b55'},
  {x:OUTER_LOOP.left-28,y:OUTER_LOOP.bottom-28,width:OUTER_LOOP.right-OUTER_LOOP.left+56,height:56,color:'#786b55'},
  {x:OUTER_LOOP.left-28,y:OUTER_LOOP.top-28,width:56,height:OUTER_LOOP.bottom-OUTER_LOOP.top+56,color:'#786b55'},
  {x:OUTER_LOOP.right-28,y:OUTER_LOOP.top-28,width:56,height:OUTER_LOOP.bottom-OUTER_LOOP.top+56,color:'#786b55'},
  // Four short connectors join the old road network to the outer loop.
  {x:548,y:OUTER_LOOP.top-28,width:56,height:-400-(OUTER_LOOP.top-28),color:'#786b55'},
  {x:OUTER_LOOP.left-28,y:420,width:-730-(OUTER_LOOP.left-28),height:56,color:'#786b55'},
  {x:1222,y:1540,width:56,height:OUTER_LOOP.bottom+28-1540,color:'#786b55'},
  // This east connector leaves from the lower edge of the east road so the
  // ore-east-2 grass patch just north of it stays natural ground.
  {x:1978,y:866,width:OUTER_LOOP.right+28-1978,height:56,color:'#786b55'},
];
export const PATHS: WorldPath[] = [
  {...PLAZA_FLOOR},{x:72,y:420,width:1024,height:84},{x:860,y:300,width:112,height:400},
  {x:140,y:494,width:148,height:152},{x:480,y:688,width:160,height:140},{x:-730,y:420,width:802,height:84},
  {x:520,y:-420,width:112,height:720},{x:392,y:860,width:364,height:620},
  // The northern competitive district: a forecourt before the Arena and a
  // branch that meets the Frostgate road without obstructing it.
  {x:560,y:-592,width:240,height:48,color:'#8a7a5d'},{x:660,y:-560,width:240,height:90,color:'#8a7a5d'},
  {x:700,y:-600,width:160,height:24,color:'#9a8a68'},
  // One 84 px road leaves the plaza. Its north spur reaches the Agency door;
  // its south turn forms the garden junction without a separate paved block.
  {x:1152,y:420,width:592,height:84},{x:1526,y:288,width:84,height:132},
  {x:1660,y:420,width:84,height:280},
  // West streets form a loose loop around the table and cottage cluster.
  {x:-650,y:260,width:72,height:160},{x:-650,y:260,width:520,height:64},{x:-190,y:260,width:64,height:244},
  {x:-500,y:650,width:254,height:62},{x:-500,y:500,width:62,height:212},{x:-246,y:650,width:318,height:62},
  // The west loop now has a visible industrial approach to the Compound gate.
  {x:-246,y:712,width:64,height:298},{x:-310,y:946,width:128,height:64},
  {x:632,y:-210,width:373,height:84},{x:1040,y:556,width:64,height:406},{x:1040,y:914,width:100,height:64},
  // South road widens into a market loop and small cross streets.
  {x:392,y:1040,width:364,height:500},{x:300,y:1100,width:1150,height:72},{x:300,y:1172,width:72,height:390},
  {x:300,y:1490,width:1150,height:72},{x:1378,y:1100,width:72,height:462},{x:760,y:1172,width:92,height:318},
  {x:372,y:1360,width:1006,height:72},{x:980,y:1172,width:68,height:188},
  {x:836,y:1490,width:96,height:128},
  // A short paved spur leaves the market road for the Colosseum's west arch.
  { ...COLOSSEUM.approach, color: '#6f6657' },
  // The narrower garden trail branches from that junction and steps east.
  {x:1744,y:636,width:152,height:64,color:'#786b55'},{x:1832,y:636,width:64,height:230,color:'#786b55'},
  {x:1832,y:802,width:210,height:64,color:'#786b55'},{x:1978,y:802,width:64,height:178,color:'#786b55'},
  // Small gravel camp clearings on the outer edges of the world.
  {x:-620,y:-464,width:120,height:28,color:'#786b55'},{x:-574,y:-478,width:28,height:76,color:'#786b55'},
  {x:2260,y:-444,width:120,height:28,color:'#786b55'},{x:2306,y:-468,width:28,height:76,color:'#786b55'},
  {x:-842,y:1106,width:108,height:28,color:'#786b55'},{x:-804,y:1082,width:28,height:76,color:'#786b55'},
  {x:2540,y:886,width:120,height:28,color:'#786b55'},{x:2586,y:862,width:28,height:76,color:'#786b55'},
  {x:-780,y:1586,width:120,height:28,color:'#786b55'},{x:-734,y:1562,width:28,height:76,color:'#786b55'},
  {x:2140,y:1606,width:120,height:28,color:'#786b55'},{x:2186,y:1582,width:28,height:76,color:'#786b55'},
  // The Treasury campfire keeps a small gravel apron just off the market road.
  {x:1120,y:1444,width:80,height:24,color:'#786b55'},{x:1148,y:1424,width:24,height:54,color:'#786b55'},
  // The outer loop and its connectors create one continuous exploration route
  // through every generated district.
  ...OUTER_LOOP_PATHS,...OUTER_EXPLORATION_PATHS,
];
// The Blockchain House forecourt and every scenic trail join the existing road
// network. Adding them before vegetation is generated lets the normal placement
// rules keep trunks, stones and flower beds off the new walking surfaces.
PATHS.push(...BLOCKCHAIN_HOUSE_ROADS,...SCENIC_TRAILS);
export interface GroundDetail extends Position {kind:'stone'|'crack'|'gravel';tone:0|1|2}
const detailAreas=[{x:400,y:310,width:740,height:530},{x:-710,y:425,width:760,height:72},{x:310,y:1110,width:1120,height:440},
  // The pass road and the new outer trails carry the same authored wear marks.
  {x:548,y:-2300,width:56,height:1440},{x:-1800,y:-580,width:660,height:48},
  {x:2980,y:500,width:760,height:48},{x:880,y:2020,width:48,height:600},
];
export const GROUND_DETAILS: GroundDetail[] = Array.from({length:260},(_,index)=>{
  const area=detailAreas[index%detailAreas.length]!;
  const seed=(Math.imul(index+19,1103515245)+12345)>>>0;
  return {x:area.x+8+seed%Math.max(1,area.width-16),y:area.y+8+((seed>>>9)+(index*37))%Math.max(1,area.height-16),
    kind:(['stone','crack','gravel'] as const)[index%3]!,tone:(index%3) as 0|1|2};
});
export interface MarketProp extends Position {kind:'well'|'sign'|'crates'|'barrels'}
export const MARKET_PROPS: MarketProp[] = [
  {x:900,y:1392,kind:'well'},{x:710,y:1090,kind:'sign'},{x:548,y:1268,kind:'crates'},
  {x:1190,y:1465,kind:'barrels'},{x:1080,y:1290,kind:'crates'},{x:665,y:1460,kind:'barrels'},
];
/** Plaza furniture is authored, not generated: every piece has a reason to be there. */
export interface PlazaBench extends Position { facing:'left'|'right'|'down' }
export interface PlazaPlanter extends Position { width:number; height:number; tone:0|1|2 }
export const PLAZA_LAMPS: Position[] = [
  {x:411,y:342},{x:820,y:354},{x:411,y:698},{x:1099,y:698},{x:699,y:822},{x:1039,y:822},
];
export const PLAZA_BENCHES: PlazaBench[] = [
  {x:480,y:446,facing:'right'},{x:652,y:458,facing:'left'},
  {x:700,y:686,facing:'left'},{x:1112,y:574,facing:'left'},
];
export const PLAZA_PLANTERS: PlazaPlanter[] = [
  // Two quiet stone beds frame the square; the others belong to the Bazaar.
  {x:394,y:594,width:24,height:14,tone:2},{x:1114,y:594,width:24,height:14,tone:1},
  {x:408,y:1300,width:24,height:14,tone:0},{x:632,y:1288,width:24,height:14,tone:1},
  {x:1062,y:1300,width:24,height:14,tone:2},{x:1218,y:1418,width:24,height:14,tone:0},
  {x:492,y:1594,width:24,height:14,tone:1},{x:1392,y:1192,width:24,height:14,tone:2},
];
/** Most terracotta pots now live beside shops, keeping the first square open. */
export const PLAZA_URNS: Position[] = [
  {x:398,y:388},{x:550,y:1310},{x:1230,y:1400},{x:1370,y:1508},
];
export interface PlazaTrophy extends Position { kind:'cup'|'laurel'|'star'|'medal'; facing:'left'|'right' }
/**
 * Authored trophy plinths frame the northern arrival corridor and the fountain.
 * They are pure recognition decor, echoing the Discovery Journal trophy case:
 * no claim surface, no reward and no collision beyond the small stone base.
 */
export const PLAZA_TROPHIES: PlazaTrophy[] = [
  {x:640,y:360,kind:'cup',facing:'right'},
  {x:904,y:360,kind:'cup',facing:'left'},
  {x:640,y:560,kind:'laurel',facing:'right'},
  {x:904,y:560,kind:'medal',facing:'left'},
];
export interface PlazaBunting { from:Position; to:Position; tone:0|1|2 }
export const PLAZA_BUNTING: PlazaBunting[] = [
  {from:{...PLAZA_LAMPS[0]!},to:{...PLAZA_LAMPS[1]!},tone:0},
  {from:{...PLAZA_LAMPS[2]!},to:{...PLAZA_LAMPS[4]!},tone:1},
  {from:{...PLAZA_LAMPS[5]!},to:{...PLAZA_LAMPS[3]!},tone:2},
];
/** A small inlaid compass rose marks the Bazaar-facing threshold. */
export const PLAZA_COMPASS: Position = {x:772,y:832};
/**
 * Petals and leaf litter settle on the plaza stone. They are visual only: no
 * footprint, no collision, and no effect on the authored walking routes.
 */
export const PLAZA_PETALS: Position[] = [
  {x:430,y:382},{x:470,y:610},{x:590,y:660},{x:642,y:590},{x:700,y:640},
  {x:760,y:470},{x:820,y:540},{x:900,y:640},{x:960,y:480},{x:1040,y:560},
  {x:640,y:800},{x:900,y:810},{x:1080,y:760},{x:520,y:760},
];
export interface PlazaBird extends Position { facing:'left'|'right' }
/** Small plaza sparrows. Visual only: no footprint, no collision, no loot. */
export const PLAZA_BIRDS: PlazaBird[] = [
  {x:648,y:430,facing:'right'},{x:714,y:462,facing:'left'},{x:556,y:416,facing:'right'},
];
/**
 * The first-visit route. It only points; it never gates movement or awards
 * anything. Steps complete when the visitor walks into their radius.
 */
export interface PlazaTourStep { id:'fountain'|'arena'|'bazaar'; label:string; target:Position; radius:number; notice:string }
export const PLAZA_TOUR: PlazaTourStep[] = [
  {id:'fountain',label:'See the fountain',target:{x:FOUNTAIN.x+FOUNTAIN.width/2,y:FOUNTAIN.y+FOUNTAIN.height/2},radius:58,notice:'FIRST STEPS · THE FOUNTAIN'},
  {id:'arena',label:'Find the Arena door',target:{x:780,y:-540},radius:78,notice:'FIRST STEPS · THE ARENA'},
  {id:'bazaar',label:'Visit the Bazaar',target:{x:681,y:1292},radius:80,notice:'FIRST STEPS · THE BAZAAR'},
];
/** A resident quest giver who stands off the fountain's main walking lines. */
export const QUEST_GIVER = Object.freeze({
  id: 'quest-giver', name: 'Marlow', position: { x: 766, y: 410 } as Position, radius: 64,
});
function overlaps(rect:Rect,point:Position,radius:number):boolean {
  return point.x+radius>rect.x&&point.x-radius<rect.x+rect.width&&point.y+radius>rect.y&&point.y-radius<rect.y+rect.height;
}
/** All unpaved map ground is natural terrain; path and building footprints are not. */
export function isNaturalGround(point:Position,radius=0):boolean {
  if(point.x-radius<MAP.minX+48||point.y-radius<MAP.minY+72||point.x+radius>MAP.minX+MAP.width-48||point.y+radius>MAP.minY+MAP.height-48)return false;
  return !PATHS.some(path=>overlaps(path,point,radius))&&!BUILDINGS.some(building=>overlaps(building,point,radius));
}
/**
 * Decoration geometry lives in one place so placement rules, the renderer and
 * the collision masks cannot drift apart. The numbers mirror the painted
 * footprints exactly: a tree crown is the dense 48x46 block, a rock is the
 * 24x21 body plus highlight.
 */
export function treeTrunkRect(tree:Position&{scale?:number}):Rect {
  const scale=tree.scale||1;
  return {x:tree.x,y:tree.y+24*scale,width:12*scale,height:28*scale};
}
export function treeCanopyRect(tree:Position&{scale?:number}):Rect {
  const scale=tree.scale||1;
  return {x:tree.x-18*scale,y:tree.y-12*scale,width:48*scale,height:46*scale};
}
export function rockRect(point:Position):Rect { return {x:point.x-12,y:point.y-13,width:24,height:21}; }
function rectsIntersect(a:Rect,b:Rect):boolean {
  return a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
}
function inflate(rect:Rect,pad:number):Rect {
  return {x:rect.x-pad,y:rect.y-pad,width:rect.width+pad*2,height:rect.height+pad*2};
}
/** Distance from a point to the polyline the NPCs actually walk, not just its waypoints. */
export function distanceToNpcRoute(point:Position):number {
  let closest=Infinity;
  for(let index=0;index<NPC_WAYPOINTS.length;index++){
    const from=NPC_WAYPOINTS[index]!,to=NPC_WAYPOINTS[(index+1)%NPC_WAYPOINTS.length]!;
    const dx=to.x-from.x,dy=to.y-from.y;
    const t=Math.max(0,Math.min(1,((point.x-from.x)*dx+(point.y-from.y)*dy)/(dx*dx+dy*dy)));
    closest=Math.min(closest,Math.hypot(point.x-from.x-t*dx,point.y-from.y-t*dy));
  }
  return closest;
}
/** True when a decoration footprint touches a tree trunk or its dense crown. */
export function touchesTree(point:Position,tree:Position&{scale?:number},footprint:Rect,pad=0):boolean {
  const rock=inflate(footprint,pad);
  return rectsIntersect(rock,inflate(treeTrunkRect(tree),pad))||rectsIntersect(rock,treeCanopyRect(tree));
}
/**
 * Authoritative sites for farm plots and resource nodes. Trees keep a clearing
 * around every one so soil and ore grow beside a trunk, never underneath it.
 * Kept in sync with service/world-farm.js and service/world-economy.js by
 * test/world.test.js.
 */
export const WORLD_SITES: Position[] = [
  // Farm anchors.
  {x:-720,y:600},{x:-350,y:-450},{x:1000,y:-420},{x:2400,y:-200},{x:2500,y:680},
  {x:1730,y:380},{x:1950,y:1450},{x:-500,y:1500},{x:1020,y:1610},
  // Resource spawn pools.
  {x:300,y:-240},{x:180,y:-280},{x:-800,y:850},{x:-820,y:770},{x:1400,y:900},{x:1300,y:840},
  {x:1550,y:-450},{x:1430,y:-430},{x:1800,y:1600},{x:1680,y:1560},{x:250,y:1600},{x:130,y:1560},
  {x:2600,y:300},{x:2480,y:260},{x:2600,y:1600},{x:2480,y:1560},{x:-800,y:-450},{x:-800,y:-370},
  {x:-490,y:210},{x:-420,y:170},{x:2080,y:820},{x:2040,y:760},
  // Resource pools in the doubled outer ring. They stay far from the plaza
  // and from one another, so finding one is a deliberate expedition.
  {x:330,y:-2060},{x:250,y:-2140},{x:-420,y:-2280},{x:-500,y:-2210},
  {x:-1960,y:700},{x:-1880,y:760},{x:-1930,y:1650},{x:-1850,y:1590},
  {x:3820,y:1200},{x:3740,y:1140},{x:3300,y:2480},{x:3220,y:2540},
];
export const WORLD_SITE_CLEARANCE = 110;
/**
 * Eight deterministic camps sit just outside the dirt loop. Their positions
 * are seeded from fixed anchors, so every visitor sees the same clearings.
 */
export interface OuterCamp extends Position { side:RingSide }
const OUTER_CAMP_ANCHORS: Array<[number,number,RingSide]> = [
  [-300,-980,'north'],[1700,-990,'north'],[-650,2120,'south'],[1850,2100,'south'],
  [-1330,-100,'west'],[-1310,720,'west'],[3140,100,'east'],[3120,1580,'east'],
];
const CAMP_JITTER=seededRandom(0x0ca3f1);
export const OUTER_CAMPS: OuterCamp[] = OUTER_CAMP_ANCHORS.map(([x,y,side])=>({
  x:Math.round(x+(CAMP_JITTER()-.5)*18),y:Math.round(y+(CAMP_JITTER()-.5)*18),side,
}));
export interface CampSite {
  id:string; kind:'camp'; facing:RingSide; radius:number; position:Position;
  label:string; description:string; discovery:string;
}
/**
 * Camps are discoverable rest points, not new gameplay. Their names describe
 * the actual trail or nearby landmark so the journal never needs invented lore.
 */
const CAMP_LABELS:Record<RingSide,[string,string]>={
  north:['North overlook camp','North ruin camp'],south:['South perimeter camp','South trail camp'],
  west:['West wood camp','West hollow camp'],east:['East ridge camp','East workshop camp'],
};
const CAMP_NOTES:Record<RingSide,[string,string]>={
  north:['A gravel clearing and low fire sit above the northern trail.','The northern ruin road keeps a sheltered fire at its edge.'],
  south:['A quiet fire marks the far southern edge of the world.','The southern trail ends at a small, well-used camp.'],
  west:['A fire and split-log seats sit inside the western tree line.','The western hollow camp rests below the cave trail.'],
  east:['A windbreak and fire overlook the eastern ridge.','The east workshop road passes a low campfire and log seats.'],
};
export const CAMP_SITES:CampSite[]=OUTER_CAMPS.map((camp,index)=>{
  const sideIndex=OUTER_CAMPS.slice(0,index).filter(other=>other.side===camp.side).length;
  return {
    id:`camp-${camp.side}-${sideIndex+1}`,kind:'camp',facing:camp.side,position:{x:camp.x,y:camp.y},radius:76,
    label:CAMP_LABELS[camp.side][sideIndex]!,description:CAMP_NOTES[camp.side][sideIndex]!,
    discovery:'The outer loop is in sight and the fire is still warm. Rest here before the walk back.',
  };
});
function campApron(camp:Position):WorldPath[] {
  return [
    {x:camp.x-60,y:camp.y-14,width:120,height:28,color:'#786b55'},
    {x:camp.x-14,y:camp.y-38,width:28,height:76,color:'#786b55'},
  ];
}
function campSpur(camp:OuterCamp):WorldPath {
  if(camp.side==='north')return {x:camp.x-28,y:camp.y-28,width:56,height:OUTER_LOOP.top+28-(camp.y-28),color:'#786b55'};
  if(camp.side==='south')return {x:camp.x-28,y:OUTER_LOOP.bottom-28,width:56,height:camp.y+28-(OUTER_LOOP.bottom-28),color:'#786b55'};
  if(camp.side==='west')return {x:camp.x-28,y:camp.y-28,width:OUTER_LOOP.left+28-(camp.x-28),height:56,color:'#786b55'};
  return {x:OUTER_LOOP.right-28,y:camp.y-28,width:camp.x+28-(OUTER_LOOP.right-28),height:56,color:'#786b55'};
}
export const OUTER_CAMP_PATHS: WorldPath[] = OUTER_CAMPS.flatMap(camp=>[...campApron(camp),campSpur(camp)]);
PATHS.push(...OUTER_CAMP_PATHS);
/** Landmarks keep their interaction circles clear of generated vegetation. */
function clearsExploration(point:Position,extra=0):boolean {
  return EXPLORATION_SITES.every(site=>Math.hypot(site.position.x-point.x,site.position.y-point.y)>site.radius+extra);
}
/** Natural-ground placement rules keep decoration off roads, plazas, sites and camps. */
export function canPlaceTree(point:Position):boolean {
  return !insideColosseumFootprint(point,36)&&!inDuskfallVerge(point)&&!inScenicClearing(point,24)&&isNaturalGround(point,28)
    && WORLD_SITES.every(site=>Math.hypot(site.x-point.x,site.y-point.y)>WORLD_SITE_CLEARANCE)
    && CAMPFIRES.every(fire=>Math.hypot(fire.x-point.x,fire.y-point.y)>72)
    && NPC_WAYPOINTS.every(waypoint=>Math.hypot(waypoint.x-point.x,waypoint.y-point.y)>40)
    && clearsExploration(point,40);
}
export function canPlaceBush(point:Position):boolean {
  if(insideColosseumFootprint(point,16)||inDuskfallVerge(point)||inScenicClearing(point,18)||!isNaturalGround(point,16)||!clearsExploration(point,36))return false;
  if(WORLD_SITES.some(site=>Math.hypot(site.x-point.x,site.y-point.y)<WORLD_SITE_CLEARANCE-16))return false;
  if(CAMPFIRES.some(fire=>Math.hypot(fire.x-point.x,fire.y-point.y)<60))return false;
  if(NPC_WAYPOINTS.some(waypoint=>Math.hypot(waypoint.x-point.x,waypoint.y-point.y)<30))return false;
  if(distanceToNpcRoute(point)<26)return false;
  return !TREES.some(tree=>touchesTree(point,tree,{x:point.x-13,y:point.y-13,width:26,height:26},2));
}
export function canPlaceFlower(point:Position):boolean {
  return !insideColosseumFootprint(point,8)&&!inDuskfallVerge(point)&&!inScenicClearing(point,12)&&isNaturalGround(point,10)
    && TREES.every(tree=>{const scale=tree.scale||1;return Math.hypot(tree.x+6*scale-point.x,tree.y+38*scale-point.y)>46;})
    && ROCKS.every(rock=>Math.hypot(rock.x-point.x,rock.y-point.y)>44)
    && BUSHES.every(bush=>!bush.solid||Math.hypot(bush.x-point.x,bush.y-point.y)>bush.size/2+16)
    && WORLD_SITES.every(site=>Math.hypot(site.x-point.x,site.y-point.y)>WORLD_SITE_CLEARANCE)
    && CAMPFIRES.every(fire=>Math.hypot(fire.x-point.x,fire.y-point.y)>38)
    && clearsExploration(point,28);
}
/** Stones stay apart unless deliberately grouped by the authored town data. */
const ROCK_MIN_DISTANCE = 42;
/**
 * Rocks are solid scenery, so they need a full exclusion pass: ground surface,
 * landmarks, farm/resource sites, camps, routes, trunks, crowns, other rocks
 * and soft planting. `placed` carries the rocks accepted so far because ROCKS
 * does not exist yet while its own candidates are being filtered.
 */
export function canPlaceRock(point:Position,placed:Position[]=[]):boolean {
  if(insideColosseumFootprint(point,14)||inDuskfallVerge(point)||inScenicClearing(point,18)||!isNaturalGround(point,16)||!clearsExploration(point,44))return false;
  if(WORLD_SITES.some(site=>Math.hypot(site.x-point.x,site.y-point.y)<WORLD_SITE_CLEARANCE-8))return false;
  if(CAMPFIRES.some(fire=>Math.hypot(fire.x-point.x,fire.y-point.y)<82))return false;
  if(NPC_WAYPOINTS.some(waypoint=>Math.hypot(waypoint.x-point.x,waypoint.y-point.y)<48))return false;
  if(distanceToNpcRoute(point)<30)return false;
  if(MARKET_PROPS.some(prop=>Math.hypot(prop.x-point.x,prop.y-point.y)<42))return false;
  if(TREES.some(tree=>touchesTree(point,tree,rockRect(point),3)))return false;
  if(BUSHES.some(bush=>Math.hypot(bush.x-point.x,bush.y-point.y)<bush.size/2+16))return false;
  return placed.every(other=>Math.hypot(other.x-point.x,other.y-point.y)>=ROCK_MIN_DISTANCE);
}

export interface WorldTree extends Position { scale?: number; tint?: 0|1|2 }
export interface WorldBush extends Position { size: number; solid?: boolean; tint?: 0|1|2 }
export interface VegetationGroup { district:'north'|'south'|'west'|'east'; trees:WorldTree[]; bushes:WorldBush[]; flowers:Rect[]; rocks:Position[] }
export const VEGETATION_GROUPS: VegetationGroup[] = [
  {district:'north',trees:[{x:-520,y:-360,scale:.9,tint:1}],bushes:[{x:-475,y:-325,size:22,tint:2},{x:-555,y:-305,size:18}],flowers:[{x:-480,y:-285,width:54,height:24}],rocks:[]},
  {district:'north',trees:[{x:120,y:-350,scale:1.05,tint:2}],bushes:[{x:170,y:-315,size:24,tint:1}],flowers:[],rocks:[{x:78,y:-305}]},
  {district:'north',trees:[{x:1320,y:-330,scale:.9}],bushes:[{x:1280,y:-290,size:20,tint:2},{x:1370,y:-280,size:18,tint:1}],flowers:[{x:1288,y:-250,width:58,height:24}],rocks:[]},
  // Sparse woodland frames the north road and Agency spur, leaving both clear.
  {district:'north',trees:[{x:30,y:-310,scale:.9,tint:1},{x:245,y:-410,scale:1.05,tint:2}],bushes:[{x:85,y:-210,size:18,tint:2},{x:310,y:-300,size:22,tint:1}],flowers:[{x:265,y:-225,width:48,height:24}],rocks:[]},
  {district:'north',trees:[{x:690,y:-350,scale:.85,tint:1},{x:1050,y:-440,scale:1.1,tint:2}],bushes:[{x:860,y:-75,size:20,tint:2},{x:1100,y:-170,size:18,tint:1}],flowers:[{x:990,y:-100,width:54,height:25}],rocks:[]},
  {district:'north',trees:[{x:1460,y:-370,scale:1.05,tint:2},{x:1690,y:-240,scale:.9,tint:1},{x:1840,y:-380,scale:1}],bushes:[{x:1515,y:-320,size:22,tint:1},{x:1750,y:-160,size:19,tint:2}],flowers:[{x:1710,y:-75,width:52,height:24}],rocks:[{x:1600,y:-80}]},
  {district:'east',trees:[{x:1320,y:35,scale:.9,tint:1},{x:1900,y:300,scale:1.05,tint:2}],bushes:[{x:1400,y:95,size:19,tint:2},{x:1770,y:355,size:18,tint:1},{x:1980,y:340,size:22,tint:1}],flowers:[{x:1940,y:400,width:48,height:24}],rocks:[]},
  {district:'east',trees:[{x:2160,y:390,scale:.9,tint:2}],bushes:[{x:2110,y:455,size:19,tint:1},{x:2210,y:480,size:22,tint:2}],flowers:[{x:2160,y:530,width:55,height:24}],rocks:[]},
  {district:'south',trees:[{x:-710,y:1290,scale:1.05,tint:2}],bushes:[{x:-655,y:1325,size:22,tint:1}],flowers:[{x:-650,y:1360,width:56,height:24}],rocks:[]},
  {district:'south',trees:[{x:-350,y:1480,scale:.9,tint:1}],bushes:[{x:-300,y:1510,size:20,tint:2}],flowers:[],rocks:[{x:-395,y:1530}]},
  {district:'south',trees:[{x:1660,y:1450,scale:1.1}],bushes:[{x:1715,y:1490,size:24,tint:1},{x:1620,y:1510,size:18,tint:2}],flowers:[{x:1690,y:1530,width:62,height:25}],rocks:[]},
  {district:'west',trees:[{x:-790,y:40,scale:.9}],bushes:[{x:-745,y:78,size:20,tint:1}],flowers:[],rocks:[{x:-730,y:120}]},
  {district:'west',trees:[{x:-770,y:650,scale:1.1,tint:1}],bushes:[{x:-720,y:690,size:22,tint:2},{x:-810,y:710,size:18}],flowers:[{x:-710,y:730,width:58,height:25}],rocks:[]},
  {district:'west',trees:[{x:-220,y:980,scale:.95,tint:2}],bushes:[{x:-170,y:1020,size:24,tint:1}],flowers:[],rocks:[{x:-260,y:1040}]},
  {district:'east',trees:[{x:2180,y:-250,scale:1.05,tint:1}],bushes:[{x:2235,y:-210,size:20,tint:2}],flowers:[{x:2220,y:-175,width:58,height:24}],rocks:[]},
  {district:'east',trees:[{x:2490,y:400,scale:.9,tint:2}],bushes:[{x:2440,y:445,size:22,tint:1}],flowers:[],rocks:[{x:2520,y:470}]},
  {district:'east',trees:[{x:2470,y:1210,scale:1.1}],bushes:[{x:2415,y:1250,size:24,tint:2},{x:2520,y:1270,size:18,tint:1}],flowers:[{x:2390,y:1290,width:64,height:26}],rocks:[]},
];
export const CAMPFIRES: Position[] = [
  {x:1760,y:740},{x:2180,y:1060},{x:-470,y:970},{x:1160,y:1455},
  // Outer camps sit on gravel clearings at the edges of the shared map.
  {x:-560,y:-450},{x:2320,y:-430},{x:-790,y:1120},{x:2600,y:900},{x:-720,y:1600},{x:2200,y:1620},
  // Deterministic camps around the new outer loop.
  ...OUTER_CAMPS,
];
// Ordered, collision-free targets provide a cheap loop through every district.
// The NPC controller still uses the existing movement/collision code.
export const NPC_WAYPOINTS: Position[] = [
  // Clear both the overhead map and the first-person streets, including the café.
  {x:430,y:310},{x:430,y:430},{x:472,y:418},{x:540,y:430},{x:678,y:394},
  {x:740,y:430},{x:740,y:510},{x:488,y:516},{x:470,y:534},{x:464,y:534},
  {x:434,y:516},{x:428,y:510},{x:430,y:510},{x:340,y:430},{x:0,y:430},
  {x:-54,y:406},{x:-258,y:412},{x:-300,y:430},{x:-438,y:424},{x:-650,y:430},
  {x:-650,y:760},{x:-548,y:844},{x:-512,y:850},{x:-452,y:886},{x:-400,y:900},
  {x:-352,y:1184},{x:-200,y:1300},{x:94,y:1348},{x:176,y:1360},{x:200,y:1370},
  {x:700,y:1450},{x:658,y:1390},{x:658,y:1354},{x:700,y:1320},{x:1000,y:1320},
  {x:1024,y:1122},{x:1000,y:1100},{x:1500,y:1100},{x:1500,y:860},{x:1880,y:860},
  {x:1880,y:820},{x:2050,y:820},{x:2300,y:820},{x:2448,y:820},{x:2448,y:824},
  {x:2960,y:824},{x:2960,y:894},{x:2960,y:1250},{x:3152,y:1250},
  {x:3152,y:1420},{x:3210,y:1500},{x:3180,y:1620},{x:3090,y:1760},
  {x:2960,y:1760},{x:2960,y:894},{x:2960,y:824},{x:2448,y:824},{x:2448,y:608},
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
];
export interface OuterVegetation { trees:WorldTree[]; bushes:WorldBush[]; flowers:Rect[]; rocks:Position[] }
interface RingBand { x0:number;x1:number;y0:number;y1:number;count:number }
/**
 * Deterministic outer-ring generator. It seeds woodland clusters outside the
 * dirt loop, then scatters low planting and rocks through the fringe. The
 * normal placement filters still run over every candidate, so roads, sites,
 * camps and cave approaches stay open.
 */
function generateOuterVegetation():OuterVegetation {
  const rand=seededRandom(0x0d1e5eed);
  const result:OuterVegetation={trees:[],bushes:[],flowers:[],rocks:[]};
  const bands:RingBand[]=[
    {x0:MAP.minX+140,x1:MAP.maxX-140,y0:MAP.minY+140,y1:OUTER_LOOP.top-80,count:34},
    {x0:MAP.minX+140,x1:MAP.maxX-140,y0:OUTER_LOOP.bottom+80,y1:MAP.maxY-140,count:26},
    {x0:MAP.minX+140,x1:OUTER_LOOP.left-80,y0:OUTER_LOOP.top-40,y1:OUTER_LOOP.bottom+40,count:24},
    {x0:OUTER_LOOP.right+80,x1:MAP.maxX-140,y0:OUTER_LOOP.top-40,y1:OUTER_LOOP.bottom+40,count:24},
  ];
  const clusters:Position[]=[];
  const acceptable=(point:Position,clearance:number):boolean=>
    !insideColosseumFootprint(point,clearance)&&!inScenicClearing(point,clearance)&&isNaturalGround(point,clearance)
    && WORLD_SITES.every(site=>Math.hypot(site.x-point.x,site.y-point.y)>WORLD_SITE_CLEARANCE+18)
    && CAMPFIRES.every(fire=>Math.hypot(fire.x-point.x,fire.y-point.y)>110)
    && NPC_WAYPOINTS.every(waypoint=>Math.hypot(waypoint.x-point.x,waypoint.y-point.y)>80)
    && clearsExploration(point,92)
    && clusters.every(cluster=>Math.hypot(cluster.x-point.x,cluster.y-point.y)>140);
  /** Site/camp/route clearances for an individual plant or stone, not a whole cluster. */
  const localClear=(point:Position,extra=0):boolean=>
    !inScenicClearing(point,18+extra)&&isNaturalGround(point,18+extra)
    && WORLD_SITES.every(site=>Math.hypot(site.x-point.x,site.y-point.y)>WORLD_SITE_CLEARANCE+18+extra)
    && CAMPFIRES.every(fire=>Math.hypot(fire.x-point.x,fire.y-point.y)>110+extra)
    && NPC_WAYPOINTS.every(waypoint=>Math.hypot(waypoint.x-point.x,waypoint.y-point.y)>80+extra)
    && distanceToNpcRoute(point)>72+extra
    && clearsExploration(point,92+extra);
  for(const band of bands){
    for(let index=0;index<band.count;index++){
      for(let attempt=0;attempt<32;attempt++){
        const point={x:Math.round(band.x0+rand()*(band.x1-band.x0)),y:Math.round(band.y0+rand()*(band.y1-band.y0))};
        if(acceptable(point,72)){clusters.push(point);break;}
      }
    }
  }
  for(const [index,center] of clusters.entries()){
    const tint=(index%3) as 0|1|2;
    const localTrees:WorldTree[]=[];
    const firstTree:WorldTree={x:center.x+Math.round((rand()-.5)*24),y:center.y+Math.round((rand()-.5)*22),
      scale:.85+Math.round(rand()*30)/100,tint};
    localTrees.push(firstTree);result.trees.push(firstTree);
    if(rand()>.58){
      const companion:WorldTree={x:center.x+Math.round((rand()-.5)*92),y:center.y+Math.round((rand()-.5)*80),
        scale:.8+Math.round(rand()*25)/100,tint:((index+1)%3) as 0|1|2};
      localTrees.push(companion);result.trees.push(companion);
    }
    const bushCount=2+Math.floor(rand()*3);
    for(let bush=0;bush<bushCount;bush++){
      let chosen:Position|undefined;
      for(let attempt=0;attempt<14;attempt++){
        const angle=rand()*Math.PI*2,distance=34+rand()*60;
        const point={x:center.x+Math.round(Math.cos(angle)*distance),y:center.y+Math.round(Math.sin(angle)*distance)};
        if(!localClear(point))continue;
        if(localTrees.some(tree=>touchesTree(point,tree,{x:point.x-13,y:point.y-13,width:26,height:26},2)))continue;
        if(result.bushes.some(other=>Math.hypot(other.x-point.x,other.y-point.y)<22+other.size/2))continue;
        chosen=point;break;
      }
      if(chosen)result.bushes.push({...chosen,size:17+Math.round(rand()*12),tint:((index+bush)%3) as 0|1|2,solid:rand()>.76});
    }
    if(rand()>.3){
      const flower={x:center.x-24-Math.round(rand()*30),y:center.y+18+Math.round(rand()*24)};
      if(localClear(flower))result.flowers.push({...flower,width:44+Math.round(rand()*26),height:20+Math.round(rand()*10)});
    }
    // Stones circle the grove rather than sitting on its trunks or under its
    // crowns: the old 30-76px band overlapped nearly every planted tree.
    const rockCount=1+(rand()>.55?1:0);
    for(let rock=0;rock<rockCount;rock++){
      for(let attempt=0;attempt<28;attempt++){
        const angle=rand()*Math.PI*2,distance=68+rand()*58;
        const point={x:center.x+Math.round(Math.cos(angle)*distance),y:center.y+Math.round(Math.sin(angle)*distance)};
        if(!localClear(point,6))continue;
        if(localTrees.some(tree=>touchesTree(point,tree,rockRect(point),3)))continue;
        if(result.bushes.some(bush=>Math.hypot(bush.x-point.x,bush.y-point.y)<bush.size/2+18))continue;
        if(result.rocks.some(other=>Math.hypot(other.x-point.x,other.y-point.y)<ROCK_MIN_DISTANCE))continue;
        result.rocks.push(point);break;
      }
    }
  }
  // Low planting and stones fill the fringe between the loop and the old town.
  for(let index=0;index<190;index++){
    const side=Math.floor(rand()*4);
    const point:RingBand=side===0
      ?{x0:MAP.minX+120,x1:MAP.maxX-120,y0:MAP.minY+120,y1:CORE_BOUNDS.minY-40,count:1}
      :side===1
      ?{x0:MAP.minX+120,x1:MAP.maxX-120,y0:CORE_BOUNDS.maxY+40,y1:MAP.maxY-120,count:1}
      :side===2
      ?{x0:MAP.minX+120,x1:CORE_BOUNDS.minX-40,y0:MAP.minY+120,y1:MAP.maxY-120,count:1}
      :{x0:CORE_BOUNDS.maxX+40,x1:MAP.maxX-120,y0:MAP.minY+120,y1:MAP.maxY-120,count:1};
    const sample={x:Math.round(point.x0+rand()*(point.x1-point.x0)),y:Math.round(point.y0+rand()*(point.y1-point.y0))};
    if(insideColosseumFootprint(sample,20)||inScenicClearing(sample,20)||!isNaturalGround(sample,18)||!clearsExploration(sample,55))continue;
    if(CAMPFIRES.some(fire=>Math.hypot(fire.x-sample.x,fire.y-sample.y)<90))continue;
    if(WORLD_SITES.some(site=>Math.hypot(site.x-sample.x,site.y-sample.y)<80))continue;
    if(clusters.some(cluster=>Math.hypot(cluster.x-sample.x,cluster.y-sample.y)<20))continue;
    result.bushes.push({x:sample.x,y:sample.y,size:16+Math.round(rand()*12),tint:(index%3) as 0|1|2,solid:rand()>.86});
    if(rand()>.62)result.flowers.push({x:sample.x-16-Math.round(rand()*24),y:sample.y+16+Math.round(rand()*18),
      width:38+Math.round(rand()*22),height:18+Math.round(rand()*10)});
    if(rand()>.58){
      for(let attempt=0;attempt<8;attempt++){
        const point={x:sample.x+Math.round((rand()-.5)*46),y:sample.y+Math.round((rand()-.5)*34)};
        if(!localClear(point,4))continue;
        if(result.trees.some(tree=>touchesTree(point,tree,rockRect(point),3)))continue;
        if(result.bushes.some(bush=>Math.hypot(bush.x-point.x,bush.y-point.y)<bush.size/2+16))continue;
        if(result.rocks.some(other=>Math.hypot(other.x-point.x,other.y-point.y)<ROCK_MIN_DISTANCE))continue;
        result.rocks.push(point);break;
      }
    }
  }
  return result;
}
export const OUTER_VEGETATION=generateOuterVegetation();
/**
 * One companion tree is seeded beside every authoritative site. Candidate
 * positions are deterministic, and the normal filters keep them off roads,
 * buildings, campfires, routes, and one another.
 */
const SITE_COMPANION_TREES: WorldTree[] = WORLD_SITES.map((site,index)=>{
  const angle=index*2.399963229728653;
  const distance=126+(index%3)*12;
  return {x:Math.round(site.x+Math.cos(angle)*distance),y:Math.round(site.y+Math.sin(angle)*distance),scale:index%4===0?1.1:.9,tint:(index%3) as 0|1|2};
});
const TREE_CANDIDATES: WorldTree[] = [
  {x:60,y:120},{x:65,y:280},{x:60,y:710},{x:340,y:770},{x:1060,y:180},{x:1056,y:350},{x:1030,y:770},
  {x:1160,y:190},{x:1270,y:170},{x:1375,y:230},{x:1190,y:360},{x:1330,y:410},{x:1410,y:560},{x:1160,y:650},{x:1290,y:720},{x:1380,y:760},
  {x:-720,y:-360,scale:1.2,tint:1},{x:-650,y:80,scale:.85,tint:2},{x:-760,y:390,scale:1.15},{x:-540,y:840,scale:.9,tint:1},
  {x:-250,y:1310,scale:1.1,tint:2},{x:240,y:1460,scale:.85},{x:1080,y:1490,scale:1.2,tint:1},
  {x:130,y:-420,scale:.9,tint:2},{x:570,y:-310,scale:1.15},{x:1100,y:-400,scale:.85,tint:1},
  {x:1920,y:-280,scale:1.1,tint:2},{x:2380,y:100,scale:.9},{x:2470,y:690,scale:1.2,tint:1},{x:2330,y:1250,scale:.85,tint:2},
  // Woodland frames the northern competitive district and its forecourt.
  {x:560,y:-560,scale:1,tint:1},{x:1000,y:-520,scale:.9,tint:2},{x:1000,y:-700,scale:1.05,tint:1},{x:1730,y:240,scale:1,tint:2},
  {x:1520,y:960,scale:1.1,tint:1},{x:1680,y:1060,scale:.85,tint:2},{x:1830,y:990,scale:1.2},
  {x:2020,y:940,scale:.9,tint:1},{x:2140,y:660,scale:1.1,tint:2},{x:2040,y:400,scale:.85},
  // Outer woodland fills the open edges of the expanded map.
  {x:-570,y:-470,scale:1.05,tint:2},{x:-440,y:-460,scale:.9,tint:1},
  {x:360,y:-470,scale:1,tint:1},{x:450,y:-390,scale:.9,tint:2},{x:830,y:-450,scale:1.05,tint:1},
  {x:1240,y:-470,scale:.9,tint:2},{x:1660,y:-470,scale:1.05,tint:1},{x:1800,y:-440,scale:.9,tint:2},
  {x:2050,y:-450,scale:1.05,tint:1},{x:2190,y:-480,scale:.9,tint:2},{x:2470,y:-420,scale:1,tint:1},
  {x:2600,y:-360,scale:1.1,tint:2},{x:2500,y:-120,scale:.9,tint:1},{x:2280,y:-300,scale:.9,tint:2},
  {x:-820,y:-180,scale:1,tint:2},{x:-810,y:500,scale:.95,tint:1},{x:-830,y:1220,scale:1.05,tint:2},
  {x:-800,y:1520,scale:.9,tint:1},{x:-610,y:1180,scale:1.05,tint:2},{x:-560,y:520,scale:.9,tint:1},
  {x:-360,y:500,scale:1.05,tint:2},{x:-380,y:180,scale:.85,tint:2},{x:-560,y:120,scale:1,tint:1},
  {x:-700,y:900,scale:.9,tint:2},{x:-660,y:1300,scale:.9,tint:1},
  {x:2560,y:100,scale:1,tint:2},{x:2620,y:600,scale:.9,tint:1},{x:2580,y:1080,scale:1.05,tint:2},
  {x:2620,y:1350,scale:.9,tint:1},{x:2540,y:1500,scale:1,tint:2},{x:2200,y:700,scale:.9,tint:1},
  {x:2380,y:850,scale:1.05,tint:2},{x:2300,y:1050,scale:.9,tint:1},{x:2400,y:1420,scale:.85,tint:2},
  {x:2050,y:1300,scale:1,tint:1},{x:2500,y:1000,scale:.9,tint:2},
  {x:380,y:1600,scale:1,tint:2},{x:560,y:1600,scale:.9,tint:1},{x:1400,y:1600,scale:1.05,tint:2},
  {x:2020,y:1620,scale:1,tint:1},{x:2300,y:1600,scale:.9,tint:2},{x:-120,y:1620,scale:.9,tint:2},
  {x:0,y:1550,scale:1,tint:1},{x:150,y:1600,scale:.85,tint:2},
  // Small groves inside the road loops and plaza outskirts.
  {x:420,y:120,scale:.9,tint:1},{x:600,y:60,scale:.9,tint:1},{x:1000,y:80,scale:.9,tint:2},
  {x:1300,y:600,scale:.9,tint:1},{x:1500,y:400,scale:.85,tint:2},{x:860,y:1000,scale:.9,tint:1},
  {x:960,y:1320,scale:.85,tint:2},{x:180,y:780,scale:.9,tint:2},{x:40,y:640,scale:1,tint:1},
  {x:-40,y:320,scale:.85,tint:2},
  // Guaranteed companions for sites boxed in by roads or the map edge.
  {x:1700,y:760,scale:1,tint:1},{x:1150,y:1640,scale:.9,tint:1},
  {x:2590,y:1450,scale:.9,tint:2},{x:2350,y:1620,scale:.9,tint:1},
  {x:1150,y:-360,scale:.9,tint:2},{x:1700,y:780,scale:1,tint:1},
  {x:1150,y:1600,scale:.9,tint:1},{x:-690,y:-470,scale:.9,tint:2},{x:-680,y:-350,scale:.9,tint:1},
  // Guaranteed companions and framing for the new outer resource clearings
  // and the long northern pass.
  {x:470,y:-1980,scale:1,tint:2},{x:-260,y:-2130,scale:.9,tint:1},
  {x:-1820,y:620,scale:1,tint:2},{x:-1790,y:1730,scale:.9,tint:1},
  {x:3960,y:1080,scale:1,tint:2},{x:3420,y:2380,scale:.9,tint:1},
  {x:420,y:-1500,scale:1.1,tint:2},{x:760,y:-1600,scale:1,tint:1},
  {x:300,y:-1900,scale:.9,tint:2},{x:850,y:-2050,scale:1.05,tint:1},
  {x:-1680,y:-880,scale:1,tint:1},{x:-1980,y:-320,scale:.9,tint:2},
  {x:3720,y:760,scale:1,tint:2},{x:3860,y:1660,scale:.9,tint:1},
  {x:1020,y:2440,scale:1,tint:2},{x:640,y:2680,scale:.9,tint:1},
  // Trees frame the gate and the three remote landmarks so none of them sits
  // in an empty field. The normal placement filters still run over each one.
  {x:410,y:-2280,scale:1,tint:2},{x:760,y:-2260,scale:.95,tint:1},
  {x:-1960,y:-480,scale:1,tint:2},{x:3860,y:620,scale:.95,tint:1},
  {x:780,y:2500,scale:1,tint:2},{x:1020,y:2520,scale:.9,tint:1},
  ...VEGETATION_GROUPS.flatMap(group=>group.trees),
  ...OUTER_VEGETATION.trees,
];
const TREE_MIN_DISTANCE = 32;
export const TREES: WorldTree[] = [...SITE_COMPANION_TREES,...TREE_CANDIDATES].reduce<WorldTree[]>((placed,tree)=>{
  const scale=tree.scale||1;
  const trunk={x:tree.x+6*scale,y:tree.y+38*scale};
  if(canPlaceTree(tree)
    && isNaturalGround(trunk,28)
    && placed.every(other=>Math.hypot(other.x-tree.x,other.y-tree.y)>=TREE_MIN_DISTANCE)) placed.push(tree);
  return placed;
},[]);
const BUSH_CANDIDATES: WorldBush[] = [
  {x:1460,y:680,size:28,solid:true},{x:1520,y:790,size:20,tint:1},{x:1580,y:900,size:26,solid:true,tint:2},
  {x:1690,y:550,size:22,tint:1},{x:1810,y:510,size:30,solid:true},{x:1940,y:590,size:20,tint:2},
  {x:2080,y:780,size:28,solid:true,tint:1},{x:1950,y:1040,size:24,tint:2},
  {x:-580,y:700,size:24,tint:1},{x:-420,y:-180,size:30,solid:true},{x:360,y:-300,size:22,tint:2},
  {x:950,y:1420,size:28,solid:true},{x:2250,y:360,size:24,tint:1},{x:2280,y:1060,size:30,solid:true},
  {x:-745,y:210,size:22,tint:2},{x:-525,y:180,size:30,solid:true,tint:1},{x:-350,y:790,size:20,tint:2},
  {x:-120,y:590,size:26,tint:1},{x:330,y:260,size:20,tint:2},{x:650,y:82,size:28,solid:true,tint:1},
  {x:1090,y:360,size:22,tint:2},{x:1435,y:330,size:24,tint:1},{x:1700,y:250,size:20,tint:2},
  {x:2180,y:120,size:28,solid:true,tint:1},{x:2410,y:870,size:22,tint:2},{x:2180,y:1310,size:24,tint:1},
  {x:70,y:1150,size:26,tint:2},{x:290,y:1250,size:20,tint:1},{x:370,y:1580,size:28,solid:true},
  {x:780,y:1595,size:22,tint:2},{x:1190,y:1580,size:30,solid:true,tint:1},{x:1570,y:1320,size:24,tint:2},
  {x:1480,y:1110,size:20,tint:1},{x:1870,y:1180,size:28,solid:true,tint:2},
  {x:-700,y:545,size:20,tint:1},{x:-330,y:345,size:22,tint:2},{x:-95,y:745,size:18,tint:1},
  // Low scrub gathers beside the northern gate and the new outer landmarks.
  {x:434,y:-2184,size:20,tint:2},{x:718,y:-2172,size:18,tint:1},
  {x:-1904,y:-492,size:20,tint:1},{x:3796,y:632,size:18,tint:2},{x:742,y:2478,size:20,tint:2},
  ...VEGETATION_GROUPS.flatMap(group=>group.bushes),
  ...OUTER_VEGETATION.bushes,
];
const BUSH_MIN_DISTANCE = 24;
export const BUSHES: WorldBush[] = BUSH_CANDIDATES.reduce<WorldBush[]>((placed,bush)=>{
  if(canPlaceBush(bush)&&placed.every(other=>Math.hypot(other.x-bush.x,other.y-bush.y)>=BUSH_MIN_DISTANCE))placed.push(bush);
  return placed;
},[]);
const ROCK_CANDIDATES: Position[] = [{x:1210,y:260},{x:1360,y:320},{x:1250,y:520},{x:1390,y:650},{x:2240,y:540},{x:-620,y:1180},{x:-760,y:720},{x:1760,y:1200},{x:2380,y:1420},
  // Weathered stones gather at the far-north gate and the remote sites.
  {x:390,y:-2200},{x:770,y:-2200},{x:-1980,y:-420},{x:3840,y:680},{x:760,y:2470},
  ...VEGETATION_GROUPS.flatMap(group=>group.rocks),...OUTER_VEGETATION.rocks];
export const ROCKS: Position[] = ROCK_CANDIDATES.reduce<Position[]>((placed,rock)=>{
  if(canPlaceRock(rock,placed))placed.push(rock);
  return placed;
},[]);
const FLOWER_CANDIDATES: Rect[] = [
  {x:1510,y:600,width:90,height:42},{x:1620,y:830,width:98,height:46},{x:1770,y:570,width:96,height:40},
  {x:1900,y:845,width:102,height:44},{x:2050,y:970,width:94,height:40},
  {x:-742,y:315,width:74,height:32},{x:-410,y:750,width:76,height:30},{x:1480,y:305,width:88,height:32},
  {x:2220,y:290,width:86,height:32},{x:180,y:1360,width:76,height:30},{x:1260,y:1440,width:82,height:30},
  {x:-715,y:550,width:62,height:26},{x:-355,y:350,width:58,height:24},
  ...VEGETATION_GROUPS.flatMap(group=>group.flowers),
  ...OUTER_VEGETATION.flowers,
];
export const FLOWER_BEDS: Rect[] = FLOWER_CANDIDATES.filter(bed=>canPlaceFlower({x:bed.x+bed.width/2,y:bed.y+bed.height/2}));
/**
 * Small non-blocking scenery fills the empty ground between the major props.
 * Logs, stumps, mushrooms, pebbles and ferns share the same exclusion rules as
 * rocks, but never enter WALLS: they decorate pathsides without changing routes.
 */
export type GroundPropKind = 'log'|'stump'|'mushroom'|'pebbles'|'fern';
export interface GroundProp extends Position { kind:GroundPropKind; tint:0|1|2; flip:boolean }
export function groundPropRect(point:Position):Rect { return {x:point.x-16,y:point.y-10,width:32,height:20}; }
export function canPlaceGroundProp(point:Position,placed:Position[]=[]):boolean {
  if(inDuskfallVerge(point)||inScenicClearing(point,20)||!isNaturalGround(point,20)||!clearsExploration(point,70))return false;
  if(WORLD_SITES.some(site=>Math.hypot(site.x-point.x,site.y-point.y)<WORLD_SITE_CLEARANCE+10))return false;
  if(CAMPFIRES.some(fire=>Math.hypot(fire.x-point.x,fire.y-point.y)<84))return false;
  if(NPC_WAYPOINTS.some(waypoint=>Math.hypot(waypoint.x-point.x,waypoint.y-point.y)<52))return false;
  if(distanceToNpcRoute(point)<32)return false;
  const footprint=inflate(groundPropRect(point),4);
  if(TREES.some(tree=>rectsIntersect(footprint,inflate(treeTrunkRect(tree),6))))return false;
  if(ROCKS.some(rock=>rectsIntersect(inflate(groundPropRect(point),4),rockRect(rock))))return false;
  if(BUSHES.some(bush=>Math.hypot(bush.x-point.x,bush.y-point.y)<bush.size/2+20))return false;
  if(FLOWER_BEDS.some(bed=>rectsIntersect(footprint,bed)))return false;
  return placed.every(other=>Math.hypot(other.x-point.x,other.y-point.y)>=64);
}
function generateGroundProps():GroundProp[] {
  const rand=seededRandom(0x0a3e5c1);
  const kinds:GroundPropKind[]=['log','stump','mushroom','pebbles','fern'];
  const bands:RingBand[]=[
    {x0:MAP.minX+150,x1:MAP.maxX-150,y0:MAP.minY+150,y1:CORE_BOUNDS.minY-60,count:70},
    {x0:MAP.minX+150,x1:MAP.maxX-150,y0:CORE_BOUNDS.maxY+60,y1:MAP.maxY-150,count:70},
    {x0:MAP.minX+150,x1:CORE_BOUNDS.minX-60,y0:CORE_BOUNDS.minY-60,y1:CORE_BOUNDS.maxY+60,count:36},
    {x0:CORE_BOUNDS.maxX+60,x1:MAP.maxX-150,y0:CORE_BOUNDS.minY-60,y1:CORE_BOUNDS.maxY+60,count:36},
  ];
  const placed:GroundProp[]=[];
  for(const band of bands)for(let index=0;index<band.count;index++){
    for(let attempt=0;attempt<18;attempt++){
      const point={x:Math.round(band.x0+rand()*(band.x1-band.x0)),y:Math.round(band.y0+rand()*(band.y1-band.y0))};
      if(!canPlaceGroundProp(point,placed))continue;
      placed.push({...point,kind:kinds[placed.length%kinds.length]!,tint:(placed.length%3) as 0|1|2,flip:rand()>.5});
      break;
    }
  }
  return placed;
}
export const GROUND_PROPS: GroundProp[] = generateGroundProps();
export const ARENA_LOUNGE_WAYPOINT = NPC_WAYPOINTS.findIndex(point=>point.x===850&&point.y===760);
/** Developer-only browser probes start just inside the former map edges. */
export const EXPLORATION_PROBES = {
  west:{x:90,y:430},east:{x:1702,y:460},north:{x:576,y:-250},south:{x:700,y:1060},
  garden:{x:1870,y:668},campfire:{x:1702,y:740},market:{x:820,y:1320},agency:{x:1568,y:340},eastRoad:{x:1300,y:460},
  colosseum:{x:COLOSSEUM.center.x,y:COLOSSEUM.center.y},
  caveNorth:{x:-700,y:OUTER_LOOP.top},caveEast:{x:OUTER_LOOP.right,y:300},
  caveSouth:{x:1250,y:OUTER_LOOP.bottom},caveWest:{x:OUTER_LOOP.left,y:900},
  outerNorth:{x:-300,y:OUTER_LOOP.top},outerSouth:{x:1850,y:OUTER_LOOP.bottom},
  shrineWest:{x:OUTER_LOOP.left-204,y:420},ruinEast:{x:OUTER_LOOP.right+192,y:1250},
  campNorth:{x:OUTER_CAMPS[0]!.x,y:OUTER_CAMPS[0]!.y+64},
  frostgate:{x:576,y:-2320},passApproach:{x:576,y:-1500},
  duskfall:{x:300,y:2660},duskApproach:{x:300,y:OUTER_LOOP.bottom},
  duskRest:{x:-130,y:2270},duskPool:{x:-20,y:2530},duskGarden:{x:570,y:2490},
  starfall:{x:-1820,y:-560},emberShrine:{x:3720,y:520},hollowArch:{x:900,y:2600},
} satisfies Record<string,Position>;
const TREE_TRUNKS: Rect[] = TREES.map(treeTrunkRect);
export const WALLS: Rect[] = [...BUILDINGS,
  ...COLOSSEUM_WALLS, // solid stone shell with a single west entrance gap
  { ...FOUNTAIN }, // plaza fountain
  { x: 184, y: 530, width: 80, height: 48 }, // free table
  { x: 480, y: 720, width: 160, height: 32 }, // archive terminal
  // Plaza furniture keeps the floor readable without blocking the main routes.
  ...PLAZA_LAMPS.map(({x,y})=>({x:x-6,y:y-2,width:12,height:6})),
  ...PLAZA_BENCHES.map(({x,y,facing})=>({x:x-(facing==='down'?11:14),y:y-4,width:facing==='down'?22:28,height:12})),
  ...PLAZA_PLANTERS.map(({x,y,width,height})=>({x:x+2,y:y+6,width:width-4,height:height-6})),
  ...PLAZA_URNS.map(({x,y})=>({x:x-8,y:y+1,width:16,height:7})),
  ...PLAZA_TROPHIES.map(({x,y})=>({x:x-11,y:y+2,width:22,height:8})),
  ...TREE_TRUNKS,
  ...BUSHES.filter(bush=>bush.solid).map(({x,y,size})=>({x:x-size/2,y:y-size/3,width:size,height:size/2})),
  ...ROCKS.map(({x,y})=>({x:x-12,y:y-8,width:24,height:16})),
  ...CAMPFIRES.map(({x,y})=>({x:x-12,y:y-8,width:24,height:20})),
  ...MARKET_PROPS.filter(prop=>prop.kind==='well').map(({x,y})=>({x:x-22,y:y-14,width:44,height:28})),
  ...BLOCKCHAIN_HOUSE_GARDENS,
  ...SCENIC_OBSTACLES,
  ...DUSKFALL_OBSTACLES,
];
export const LANDMARKS: Interactable[] = [
  { id: 'arena-door', type: 'arena', position: { x: 780, y: -540 }, radius: 72, label: 'Enter Arena' },
  { id: 'plaza-fountain', type: 'zone', position: { x: FOUNTAIN.x + FOUNTAIN.width/2, y: FOUNTAIN.y + FOUNTAIN.height + 22 }, radius: 40, label: 'Inspect the fountain', prompt: 'Inspect the fountain' },
  { id: 'quest-giver', type: 'quest', position: { ...QUEST_GIVER.position }, radius: QUEST_GIVER.radius, label: 'Talk to Marlow · quests', prompt: 'Talk to Marlow' },
  { id: 'tutorial-sign', type: 'zone', position: { ...MARKET_PROPS.find(prop=>prop.kind==='sign')! }, radius: 66, label: 'Read the Last Seat guide', prompt: 'Read the guide' },
  { id: 'plaza-table', type: 'table', position: { x: 224, y: 609 }, radius: 68, label: 'Sit · free Tic-Tac-Toe' },
  { id: 'archive', type: 'research', position: { x: 560, y: 790 }, radius: 64, label: 'Open arena statistics' },
  { id: 'forest-clearing', type: 'zone', position: { x: 1280, y: 500 }, radius: 86, label: 'Explore forest clearing' },
  { id: 'botanical-garden', type: 'zone', position: { x: 1702, y:620 }, radius: 86, label: 'Explore botanical garden' },
  { id: 'agent-agency', type: 'zone', position: { x: 1568, y: 318 }, radius: 76, label: 'Visit agent agency' },
  { id: 'south-market', type: 'zone', position: { x: 681, y: 1292 }, radius: 76, label: 'Open Bazaar profile terminal' },
  { id: 'colosseum', type: 'zone', position: { ...COLOSSEUM.center }, radius: COLOSSEUM.interaction_radius,
    label: COLOSSEUM.label, prompt: COLOSSEUM.prompt },
  { id: 'treasury-house', type: 'zone', position: { x: 1105, y: 1292 }, radius: 72, label: 'Enter Treasury House' },
  { id: 'blockchain-house', type: 'zone', position: { ...BLOCKCHAIN_HOUSE_INTERACTION }, radius: BLOCKCHAIN_HOUSE_RADIUS,
    label: 'Enter Blockchain House', prompt: 'Enter Blockchain House' },
  { id: 'compound-entrance', type: 'zone', position: { x: -220, y: 994 }, radius: 76, label: 'Enter detention compound' },
  ...SCENIC_SITES.filter(site=>!site.hidden).map(site=>({ id:site.id, type:'zone' as const,
    position:{...site.position}, radius:site.radius, label:site.label, prompt:site.prompt })),
  { id: HIDDEN_COMPANION.id, type: 'zone', position: { ...HIDDEN_COMPANION.position },
    radius: HIDDEN_COMPANION.radius, label: HIDDEN_COMPANION.label, prompt: HIDDEN_COMPANION.prompt },
  ...EXPLORATION_SITES.map(site=>({ id:site.id, type:'zone' as const, position:{...site.position},
    radius:site.radius, label:site.label, prompt:site.prompt??EXPLORATION_PROMPTS[site.kind] })),
  ...CAMP_SITES.map(site=>({ id:site.id, type:'zone' as const, position:{...site.position},
    radius:site.radius, label:site.label, prompt:EXPLORATION_PROMPTS.camp })),
];
export function collides(position: Position, walls: Rect[] = WALLS, radius = 12): boolean {
  if (position.x < MAP.minX + 40 + radius || position.y < MAP.minY + 64 + radius
    || position.x > MAP.minX + MAP.width - 40 - radius || position.y > MAP.minY + MAP.height - 40 - radius) return true;
  return walls.some(w => position.x + radius > w.x && position.x - radius < w.x + w.width
    && position.y + radius > w.y && position.y - radius < w.y + w.height);
}
export function safePosition(value: unknown): Position {
  if (value && typeof value === 'object' && 'x' in value && 'y' in value
    && typeof value.x === 'number' && typeof value.y === 'number'
    && Number.isFinite(value.x) && Number.isFinite(value.y) && !collides(value as Position)) return { x: value.x, y: value.y };
  return { ...MAP.spawn };
}
