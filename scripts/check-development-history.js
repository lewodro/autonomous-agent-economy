import {readFile,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

const run=promisify(execFile);
const root=fileURLToPath(new URL('../',import.meta.url));
const development=path.join(root,'docs/development');
const errors=[];
const warnings=[];
const fail=message=>errors.push(message);
const warn=message=>warnings.push(message);

const readJson=async file=>JSON.parse(await readFile(file,'utf8'));
const exists=async file=>{try{await access(file,constants.F_OK);return true;}catch{return false;}};

const devlog=await readJson(path.join(root,'post/devlog.json'));
const timeline=await readJson(path.join(development,'timeline.json'));
const erasConfig=await readJson(path.join(development,'eras.json'));
const media=await readJson(path.join(development,'media-archive.json'));

if(devlog.version!==2)fail(`post/devlog.json version is ${devlog.version}, expected 2`);
if(timeline.schemaVersion!==1)fail(`timeline.json schemaVersion is ${timeline.schemaVersion}, expected 1`);
if(media.schemaVersion!==1)fail(`media-archive.json schemaVersion is ${media.schemaVersion}, expected 1`);

const categories=new Set(devlog.categories||[]);
const statuses=new Set(devlog.statuses||[]);
const ids=new Set();
for(const entry of devlog.entries||[]){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(entry.date))fail(`Bad date on ${entry.source}`);
  if(!categories.has(entry.category))fail(`Unknown category on ${entry.source}: ${entry.category}`);
  if(!statuses.has(entry.status))fail(`Unknown status on ${entry.source}: ${entry.status}`);
  if(!/^https:\/\/github\.com\/lewodro\/autonomous-agent-economy\/(commit|pull)\/[a-zA-Z0-9]+$/.test(entry.commit))fail(`Bad commit URL on ${entry.source}`);
  if(entry.pr&&!/^https:\/\/github\.com\/lewodro\/autonomous-agent-economy\/pull\/\d+$/.test(entry.pr))fail(`Bad PR URL on ${entry.source}`);
}

const milestones=[];
for(const era of timeline.eras||[]){
  const config=erasConfig.eras.find(candidate=>candidate.id===era.id);
  if(!config)fail(`Era ${era.id} is not in eras.json`);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(era.start))fail(`Bad start date on era ${era.id}`);
  if(era.end!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(era.end))fail(`Bad end date on era ${era.id}`);
  let previous='';
  for(const milestone of era.milestones){
    if(ids.has(milestone.id))fail(`Duplicate milestone id: ${milestone.id}`);
    ids.add(milestone.id);
    milestones.push(milestone);
    if(milestone.date<era.start||(era.end&&milestone.date>era.end))fail(`Milestone ${milestone.id} (${milestone.date}) is outside era ${era.id}`);
    if(previous&&milestone.date<previous)fail(`Milestone ${milestone.id} is out of order in era ${era.id}`);
    previous=milestone.date;
    for(const key of ['date','title','summary','detail','category','status','commit','source'])if(!milestone[key])fail(`Milestone ${milestone.id} is missing ${key}`);
    if(milestone.pr&&!/^https:\/\/github\.com\/lewodro\/autonomous-agent-economy\/pull\/\d+$/.test(milestone.pr))fail(`Bad PR URL on ${milestone.id}`);
  }
  if(era.status==='planned'&&era.milestones.length)fail(`Planned era ${era.id} must not contain shipped milestones`);
}
if(milestones.length!==(devlog.entries||[]).length)fail(`Timeline has ${milestones.length} milestones but devlog has ${devlog.entries.length}`);
if(timeline.eras.at(-1)?.status!=='planned')fail('The last era should be the clearly marked upcoming graphics chapter');

// Local links in the development and devlog documentation.
const linkFiles=[
  'README.md','DEVLOG.md','MEDIA-ARCHIVE.md','UPCOMING-3D-OVERHAUL.md',
].map(name=>path.join(development,name)).concat([path.join(root,'docs/devlog/README.md')]);
for(const file of linkFiles){
  if(!(await exists(file))){fail(`Missing documentation file: ${path.relative(root,file)}`);continue;}
  const text=await readFile(file,'utf8');
  for(const match of text.matchAll(/\]\(([^)\s]+)\)/g)){
    const target=match[1];
    if(/^(https?:|mailto:|#)/.test(target))continue;
    const cleaned=decodeURIComponent(target.split('#')[0]);
    if(!cleaned)continue;
    const resolved=path.resolve(path.dirname(file),cleaned);
    if(!(await exists(resolved)))fail(`Broken local link in ${path.relative(root,file)}: ${target}`);
  }
}

// Media references are external to Git. Validate them only when the archive is present.
const mediaRoot=media.root.replace(/^~/,os.homedir());
if(await exists(mediaRoot)){
  for(const entry of devlog.entries||[]){
    if(!entry.media||!entry.media.startsWith('LastSeat-Media/'))continue;
    const relative=entry.media.slice('LastSeat-Media/'.length).split(' ')[0];
    const target=path.join(mediaRoot,relative);
    if(!(await exists(target)))fail(`Media reference on ${entry.source} does not exist: ${entry.media}`);
  }
}else{
  warn(`Media archive not present at ${mediaRoot}; skipped media path checks`);
}

// Commit references are checked only in a Git checkout.
if(await exists(path.join(root,'.git'))){
  for(const entry of devlog.entries||[]){
    const match=entry.commit.match(/\/(commit|pull)\/([a-zA-Z0-9]+)$/);
    if(!match||match[1]!=='commit')continue;
    try{await run('git',['cat-file','-e',`${match[2]}^{commit}`],{cwd:root});}
    catch{fail(`Commit ${match[2]} from ${entry.source} does not exist in this checkout`);}
  }
}else{
  warn('No .git directory; skipped commit existence checks');
}

for(const message of warnings)console.warn(`warning: ${message}`);
if(errors.length){
  for(const message of errors)console.error(`error: ${message}`);
  process.exit(1);
}
console.log(`Development history OK: ${milestones.length} milestones, ${timeline.eras.length} eras, ${(devlog.entries||[]).filter(entry=>entry.media).length} media references`);
