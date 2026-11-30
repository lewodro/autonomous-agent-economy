import { DUSKFALL_PALETTE as P, DUSKFALL_POND, DUSKFALL_PROPS, type DuskfallProp } from './duskfall.js';

type Brush = (x:number,y:number,w:number,h:number,color:string)=>void;
function brush(c:CanvasRenderingContext2D):Brush {
  return (x,y,w,h,color)=>{c.fillStyle=color;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h));};
}

/** Stepped authored ground silhouettes, with an unpainted quiet lawn between scenes. */
export function paintDuskfallGround(c:CanvasRenderingContext2D):void {
  const r=brush(c);
  for(const [x,y,w,h,color] of [
    [-330,2090,980,110,'#344a48'],[-290,2200,920,110,'#304444'],
    [-340,2310,1030,130,P.floor],[-290,2440,970,150,'#2b3f40'],
    [-350,2590,1060,110,'#304144'],[-270,2700,870,130,'#344946'],
    [-200,2830,640,18,'#3c514a'],
  ] as const)r(x,y,w,h,color);
  // Deep-blue wet ground, violet flower soil and moss are clustered around
  // actual points of interest, rather than sprinkled over the whole biome.
  for(const [x,y,w,h,color] of [
    [-308,2340,165,46,'#314a4c'],[-330,2386,226,57,'#314a4c'],
    [-286,2443,210,53,'#314a4c'],[-224,2496,124,32,'#354d50'],
    [455,2378,143,38,'#37484b'],[432,2416,207,61,'#37484b'],
    [472,2477,188,54,'#3d4b50'],[525,2531,103,27,'#3b4b50'],
    [-310,2599,174,46,'#354649'],[-334,2645,250,68,'#38464a'],
    [-280,2713,218,62,'#3c484e'],[-230,2775,153,39,'#39484a'],
    [480,2119,142,42,'#35484a'],[445,2161,222,74,'#35484a'],
    [505,2235,150,69,'#3b4b4f'],[546,2304,94,28,'#37494a'],
  ] as const)r(x,y,w,h,color);
  // Soft blocky edges cut the rectangles into joined irregular clearings.
  for(const [x,y,w,h] of [[-358,2360,44,90],[-308,2310,56,42],[-264,2518,95,30],
    [642,2440,56,74],[592,2540,78,28],[-350,2660,50,120],[-276,2815,85,24],
    [635,2140,60,116],[590,2320,60,44]] as const)r(x,y,w,h,'#314646');
  for(const [x,y] of [[-318,2292],[-272,2340],[-254,2560],[-115,2570],[35,2290],
    [120,2512],[445,2332],[630,2570],[-210,2760],[510,2790]] as const){
    r(x,y,18,5,'#516660');r(x+5,y-5,6,5,'#465f5b');
  }
  // The barred gate fronts an actual enclosed ruin, not an open strip of grass.
  r(200,2704,200,107,'#24363a');r(223,2721,154,76,'#2b4042');
  for(const [x,y] of [[235,2740],[301,2732],[347,2776],[264,2792]] as const){
    r(x,y,29,5,'#46565a');r(x+6,y-4,14,3,'#62716d');
  }
}

/** Carved approach stones share the central road but never narrow its walking line. */
export function paintDuskfallRoad(c:CanvasRenderingContext2D):void {
  const r=brush(c);
  for(let y=2120;y<2640;y+=48){
    r(271,y,7,28,'#777273');r(323,y+13,6,23,'#484f54');
    if(y%3===0){r(282,y+32,11,2,'#818087');r(309,y+3,9,2,'#8b8581');}
  }
  for(const [x,y] of [[265,2180],[338,2280],[258,2380],[339,2480],[255,2590],[346,2590]] as const){
    r(x,y,8,5,'#65706a');r(x+3,y-3,5,3,'#879080');
  }
}

function shadow(c:CanvasRenderingContext2D,x:number,y:number,w:number):void {
  const r=brush(c);r(x-w/2,y,w,7,'#15262a');r(x-w/2+6,y+7,w-12,3,'#1d3032');
}
function flowers(c:CanvasRenderingContext2D,x:number,y:number,violet=true):void {
  const r=brush(c);
  for(const [dx,dy,color] of [[-20,2,'#aa8fab'],[-5,-8,'#c19ab6'],[10,3,'#b58db4'],[23,-5,'#d6b7cf']] as const){
    r(x+dx,y+dy+3,2,10,'#587569');r(x+dx-3,y+dy,8,4,violet?color:'#d9b879');
    r(x+dx,y+dy-2,2,3,violet?'#e2c4d7':'#f0d59b');
  }
  r(x-25,y+14,54,3,'#314940');
}
function mushrooms(c:CanvasRenderingContext2D,x:number,y:number):void {
  const r=brush(c);shadow(c,x,y+17,37);
  for(const [dx,dy,size] of [[-14,1,12],[3,-5,16],[20,6,8]] as const){
    r(x+dx,y+dy+6,4,11,'#c1b8a8');r(x+dx-3,y+dy+2,size,7,'#77749b');
    r(x+dx,y+dy,Math.max(4,size-6),3,'#a9a5bd');r(x+dx+3,y+dy+4,2,2,'#d8c8c6');
  }
}
function tree(c:CanvasRenderingContext2D,x:number,y:number,kind:'moon-pine'|'veil-tree'|'root-tree'):void {
  const r=brush(c);shadow(c,x,y+30,76);
  r(x-7,y-24,15,53,'#263733');r(x-4,y-19,5,43,'#526659');
  if(kind==='moon-pine'){
    for(const [dy,w,color] of [[-111,27,'#55617a'],[-93,51,'#4b5a71'],[-70,72,'#435667'],[-44,85,'#384e59']] as const){
      r(x-w/2,y+dy,w,19,color);r(x-w/2+8,y+dy-9,w-16,9,'#667087');
    }
    r(x-7,y-125,15,22,'#68728a');
  }else if(kind==='veil-tree'){
    r(x-31,y-96,62,45,'#415b60');r(x-45,y-77,88,43,'#384f59');
    r(x-35,y-107,65,23,'#5b6873');r(x-23,y-116,39,17,'#687486');
    for(const dx of [-37,-17,18,34]){r(x+dx,y-46,3,30,'#607c73');r(x+dx,y-16,2,13,'#739083');}
  }else{
    r(x-48,y-88,72,41,'#3f5958');r(x-32,y-105,65,42,'#536771');
    r(x-7,y-115,42,24,'#69717c');r(x-34,y-54,70,23,'#354d50');
    r(x-39,y+11,30,7,'#34483e');r(x+8,y+13,33,7,'#34483e');
  }
  r(x-13,y+25,11,4,'#35483d');r(x+3,y+25,11,4,'#35483d');
}
function stone(c:CanvasRenderingContext2D,x:number,y:number,kind:'arch'|'column'|'wall'|'slab'|'monument'|'rock'):void {
  const r=brush(c);shadow(c,x,y+16,kind==='wall'?77:kind==='arch'?84:52);
  if(kind==='arch'){
    for(const side of [-1,1]){
      const ox=x+side*27;r(ox-8,y-59,17,77,'#39464b');r(ox-6,y-58,12,70,'#657176');
      r(ox-11,y-63,22,7,'#83908a');r(ox-10,y+8,20,8,'#4b5856');
      r(ox-5,y-44,4,21,'#405c51');r(ox+2,y-23,3,16,'#506e5e');
    }
    r(x-34,y-79,68,18,'#4c5960');r(x-27,y-86,54,9,'#7b8587');
    r(x-31,y-61,62,5,'#303b42');r(x-7,y-80,14,10,'#616684');
    r(x-4,y-77,8,5,'#c1a3c7');r(x+15,y-82,9,3,'#506c58');
  }else if(kind==='wall'){
    r(x-38,y-26,76,42,'#3a484c');r(x-33,y-31,63,8,'#80877f');
    for(let row=0;row<3;row++)for(let col=0;col<4;col++){
      const bx=x-35+col*18+(row%2?8:0),by=y-22+row*12;
      r(bx,by,16,10,(row+col)%2?'#59676a':'#526067');r(bx+2,by+1,11,2,'#748180');
    }
    r(x-19,y-13,6,21,'#4d675b');r(x+21,y-28,5,18,'#5f7565');
    r(x-38,y+12,30,7,'#465e51');r(x+16,y+12,23,6,'#465e51');
  }else if(kind==='column'||kind==='monument'){
    const tall=kind==='monument';r(x-16,y+(tall?-55:-40),32,tall?70:55,'#465259');
    r(x-11,y+(tall?-62:-45),22,7,'#91948b');r(x-10,y+(tall?-52:-38),6,tall?56:40,'#77827e');
    r(x-18,y+8,36,8,'#596862');r(x-22,y+16,44,6,'#3b4b4a');
    if(tall){r(x-6,y-38,12,17,'#625d7c');r(x-3,y-34,6,7,'#c1a0c8');}
    r(x-16,y+3,8,7,'#4a6a55');r(x+8,y+7,9,6,'#5c7960');
  }else if(kind==='slab'){
    r(x-24,y+4,48,11,'#445257');r(x-18,y-1,40,6,'#818980');
    r(x-8,y+6,13,2,'#b4a7a0');r(x+12,y+8,7,2,'#607365');
  }else{
    r(x-25,y+2,52,13,'#3e4b50');r(x-18,y-9,39,15,'#637274');
    r(x-9,y-14,20,7,'#87918a');r(x+8,y-3,8,4,'#536f5f');
  }
}
function lantern(c:CanvasRenderingContext2D,x:number,y:number):void {
  const r=brush(c);shadow(c,x,y+19,26);
  r(x-3,y-56,7,74,'#354347');r(x-7,y-58,15,6,'#6c7471');
  r(x-9,y-75,19,17,'#27383c');r(x-6,y-73,13,12,'#dca465');
  r(x-3,y-70,7,7,'#f7d391');r(x-11,y-78,23,4,'#78807a');
  r(x-10,y-61,21,4,'#6d746e');r(x-13,y-80,27,3,'#485456');
  r(x-8,y+12,17,5,'#4a5753');
}
function paintProp(c:CanvasRenderingContext2D,prop:DuskfallProp):void {
  const {x,y,kind}=prop,r=brush(c);
  if(kind==='moon-pine'||kind==='veil-tree'||kind==='root-tree')return tree(c,x,y,kind);
  if(kind==='ruined-arch')return stone(c,x,y,'arch');
  if(kind==='broken-wall')return stone(c,x,y,'wall');
  if(kind==='column'||kind==='monument')return stone(c,x,y,kind);
  if(kind==='stone-slab')return stone(c,x,y,'slab');
  if(kind==='moss-rock')return stone(c,x,y,'rock');
  if(kind==='lantern')return lantern(c,x,y);
  if(kind==='violet-flowers')return flowers(c,x,y);
  if(kind==='mushrooms')return mushrooms(c,x,y);
  if(kind==='fern'){
    for(const dx of [-12,0,12]){
      r(x+dx,y-19,3,22,'#536e64');r(x+dx-9,y-17,13,5,'#647d76');
      r(x+dx+2,y-11,11,5,'#718b7b');r(x+dx-7,y-5,8,4,'#415d55');
    }
  }else if(kind==='reeds'){
    for(const dx of [-14,-4,8,18]){
      r(x+dx,y-23,2,27,'#657c68');r(x+dx+2,y-29,4,10,'#8a7d78');
      r(x+dx-4,y-10,7,3,'#476d62');
    }
  }else if(kind==='fallen-log'){
    shadow(c,x,y+15,78);r(x-38,y-2,76,17,'#53483f');r(x-34,y-5,68,5,'#8b7158');
    r(x-22,y+2,44,3,'#6e5a4a');r(x+26,y-2,8,16,'#a18160');
    r(x-8,y-9,8,6,'#4e6c54');r(x+15,y-11,9,7,'#55765b');
  }else if(kind==='stump'){
    shadow(c,x,y+14,34);r(x-14,y-14,28,29,'#5f4c42');
    r(x-16,y-17,32,8,'#9a7d61');r(x-9,y-14,18,3,'#c2a07a');
    r(x-8,y+5,5,5,'#506e54');
  }else if(kind==='camp'){
    shadow(c,x,y+20,70);r(x-24,y+5,48,9,'#4b4c48');
    for(const dx of [-18,-8,5,15])r(x+dx,y+2,8,5,'#879082');
    r(x-11,y-12,21,16,'#a36348');r(x-5,y-20,11,17,'#e7a462');
    r(x-1,y-25,5,19,'#f7ce81');r(x-44,y-3,23,8,'#6c5546');
    r(x+23,y-2,21,8,'#6c5546');
  }else if(kind==='crates'){
    shadow(c,x,y+18,54);r(x-24,y-20,28,35,'#755e4d');
    r(x+5,y-9,26,24,'#665342');r(x-21,y-17,22,3,'#a88c67');
    r(x+9,y-6,18,3,'#97805c');r(x-11,y-15,3,26,'#4c443a');
  }else if(kind==='barrel'){
    shadow(c,x,y+17,30);r(x-13,y-17,26,34,'#665245');
    r(x-16,y-13,32,5,'#919086');r(x-15,y+8,30,5,'#85847c');
    r(x-9,y-14,4,27,'#8b6c50');
  }else if(kind==='bench'){
    shadow(c,x,y+16,52);r(x-26,y-15,52,9,'#64554a');
    r(x-22,y-13,44,3,'#9e8062');r(x-25,y-2,50,8,'#745e4c');
    r(x-19,y+6,6,10,'#4d4c45');r(x+14,y+6,6,10,'#4d4c45');
  }else if(kind==='bridge'){
    shadow(c,x,y+19,86);for(let n=-3;n<=3;n++)r(x+n*12-5,y-11,10,27,n%2?'#766552':'#927659');
    r(x-45,y-16,90,5,'#4b4c43');r(x-45,y+15,90,5,'#4b4c43');
  }
}

function pond(c:CanvasRenderingContext2D):void {
  const r=brush(c),{x,y,width:w,height:h}=DUSKFALL_POND;
  r(x-13,y+20,w+26,h-38,'#1d3037');r(x-4,y+8,w+8,h-15,'#506966');
  r(x+7,y+8,w-14,h-16,'#294b56');r(x+18,y+18,w-36,h-34,'#345d66');
  r(x+45,y+31,37,4,'#789da2');r(x+99,y+54,29,3,'#6d9499');
  r(x+37,y+67,20,3,'#829ba1');r(x+111,y+26,17,3,'#a8a2a6');
  r(x+2,y+5,34,7,'#65746a');r(x+w-39,y+4,37,8,'#607367');
  r(x-12,y+34,16,44,'#53665e');r(x+w-4,y+40,17,37,'#53665e');
  r(x+13,y+h-5,48,8,'#596d62');r(x+91,y+h-7,53,9,'#50675d');
}

/** Draw static original pixel sprites by scene; their order gives foreground depth. */
export function paintDuskfallScenes(c:CanvasRenderingContext2D):void {
  pond(c);
  for(const prop of [...DUSKFALL_PROPS].sort((a,b)=>a.y-b.y))paintProp(c,prop);
}

export function paintDuskfallEnclosure(c:CanvasRenderingContext2D):void {
  const r=brush(c);
  for(const x of [176,400]){
    r(x-3,2709,30,120,'#172a2d');r(x,2709,24,116,'#47565a');
    for(let row=0;row<8;row++){
      const y=2713+row*14;
      r(x+2,y,20,11,row%2?'#536266':'#5c6a6b');
      r(x+4,y+2,13,2,'#74817d');
      if(row%3===0)r(x+11,y+8,9,3,'#476553');
    }
    r(x-3,2809,30,10,'#7b8580');
  }
  r(176,2812,248,17,'#34454a');r(180,2809,240,6,'#7d8882');
  for(let i=0;i<12;i++){
    const x=181+i*20;r(x,2816,18,9,i%2?'#536267':'#5d6c6c');
    if(i%4===1)r(x+11,2823,7,3,'#4a6756');
  }
}

/** Layered basalt masonry, inset iron work, amber lanterns and a real ground shadow. */
export function paintDuskfallGate(c:CanvasRenderingContext2D,x:number,y:number):void {
  const r=brush(c);shadow(c,x,y+49,280);
  r(x-146,y+30,292,22,'#1c2b2f');r(x-135,y+22,270,12,'#465355');
  r(x-121,y-85,98,131,'#303d42');r(x+23,y-85,98,131,'#303d42');
  for(const side of [-1,1]){
    const sx=side<0?x-122:x+28;
    r(sx-8,y-94,104,15,'#5c6869');r(sx-4,y-99,96,7,'#828d87');
    for(let row=0;row<6;row++)for(let col=0;col<4;col++){
      const bx=sx+col*24+(row%2?10:0),by=y-77+row*19;
      r(bx,by,21,16,(row+col)%3?'#4b595d':'#56636a');
      r(bx+2,by+2,15,3,'#667477');
      if((row+col)%4===0)r(bx+12,by+11,8,4,'#37594c');
    }
    r(sx+24,y+29,54,12,'#333f43');r(sx+29,y+39,44,6,'#5a6865');
    r(sx+13,y-64,6,36,'#55715d');r(sx+80,y-28,5,32,'#587a61');
  }
  // Tall inset pillars visually carry the lintel; their lower footprints are solid.
  for(const side of [-1,1]){
    const px=x+side*57;
    r(px-12,y-111,25,143,'#30393e');r(px-8,y-108,8,132,'#75817d');
    r(px-16,y-120,33,12,'#84908b');r(px-18,y+20,37,13,'#697573');
    r(px-19,y+30,39,12,'#39484b');
    r(px-4,y-74,8,9,'#6d6583');r(px-2,y-72,4,4,'#b8a0ce');
  }
  r(x-77,y-132,154,23,'#374347');r(x-80,y-140,160,11,'#727f7d');
  r(x-70,y-146,140,7,'#9ba397');r(x-52,y-127,104,8,'#586669');
  for(let n=-3;n<=3;n++)r(x+n*20-6,y-124,12,4,'#828b83');
  r(x-18,y-138,36,15,'#5a5572');r(x-10,y-134,20,7,'#c5a7d0');
  // Recess and bars remain visibly closed. The collision barrier sits at the base.
  r(x-39,y-104,78,133,'#111e22');r(x-33,y-98,66,122,'#182b2f');
  for(let bar=-29;bar<=29;bar+=10){
    r(x+bar,y-101,5,127,'#252c31');r(x+bar+1,y-98,2,120,'#6b7270');
    r(x+bar,y-68,5,5,'#89928a');
  }
  r(x-38,y-51,76,8,'#343c40');r(x-38,y-3,76,9,'#343c40');
  r(x-6,y-25,12,13,'#8d778e');r(x-3,y-23,6,7,'#d3b6d3');
  r(x-44,y+26,88,10,'#66716e');r(x-51,y+35,102,10,'#4d5b5c');
  r(x-87,y+43,174,8,'#788075');r(x-61,y+51,122,5,'#53605e');
  // Worn border, roots, climbing moss and paired warm lanterns tie gate to road.
  for(const side of [-1,1]){
    const lx=x+side*103;
    r(lx-7,y-77,14,19,'#313d3d');r(lx-4,y-74,8,12,'#e7ad6a');
    r(lx-2,y-72,4,7,'#ffe09b');r(lx-9,y-80,18,4,'#8b8d7b');
    r(lx-17,y+17,27,6,'#476a54');r(lx-6,y+23,24,5,'#5b795b');
    r(lx-22,y-32,6,22,'#55705d');r(lx-16,y-12,4,20,'#597b63');
  }
  r(x-120,y+50,31,4,'#60726a');r(x+93,y+50,29,4,'#60726a');
}

/** A sparse animated lantern catch, respecting reduced motion in the caller. */
export function paintDuskfallLights(c:CanvasRenderingContext2D,time:number,reduced:boolean):void {
  const r=brush(c),blink=reduced?0:Math.floor(time/420)%3;
  for(const {x,y,kind} of DUSKFALL_PROPS){
    if(kind!=='lantern')continue;
    r(x-7-blink,y-76,15+blink*2,3,'#e9ad69');
    r(x-2,y-69,4,4,blink===1?'#ffe7ac':'#ffd28b');
  }
  // Fixed positions, slow movement: local atmosphere rather than a noise field.
  for(const [x,y,phase] of [[-183,2360,0],[-54,2498,1],[524,2334,2],
    [618,2523,3],[-192,2721,4],[246,2518,5]] as const){
    const drift=reduced?0:Math.round(Math.sin(time/1700+phase)*4);
    r(x+drift,y,3,2,'#afc1b6');r(x+11-drift,y-6,2,2,'#819aab');
  }
}
