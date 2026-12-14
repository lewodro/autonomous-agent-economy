import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const development=path.join(root,'docs/development');
const devlog=JSON.parse(await readFile(path.join(root,'post/devlog.json'),'utf8'));
const config=JSON.parse(await readFile(path.join(development,'eras.json'),'utf8'));

if(!Array.isArray(devlog.entries)||!Array.isArray(config.eras))throw new Error('Expected devlog entries and era definitions');

const eras=config.eras.map(era=>({...era,milestones:[]}));
for(const entry of [...devlog.entries].sort((a,b)=>a.date.localeCompare(b.date)||a.source.localeCompare(b.source))){
  const era=eras.find(candidate=>candidate.end&&entry.date>=candidate.start&&entry.date<=candidate.end);
  if(!era)throw new Error(`No era covers ${entry.source} (${entry.date})`);
  era.milestones.push({
    id:entry.source.replace(/\.md$/,''),
    date:entry.date,
    title:entry.title,
    summary:entry.summary,
    detail:entry.detail,
    category:entry.category,
    status:entry.status,
    commit:entry.commit,
    pr:entry.pr,
    media:entry.media,
    source:`docs/devlog/${entry.source}`,
  });
}

const timeline={
  schemaVersion:1,
  project:config.project,
  repository:config.repository,
  mediaRoot:config.mediaRoot,
  generatedFrom:['docs/devlog/*.md','docs/development/eras.json','post/devlog.json'],
  generatedBy:'scripts/build-development-timeline.js',
  statusLegend:{
    merged:'The code is on main. This does not by itself prove it is deployed.',
    'production-beta':'Merged and described as running on the hosted beta at the time of the entry.',
    experimental:'Merged, but bounded as an experiment or paper-only surface.',
    'open-pr':'Implemented in an outstanding pull request, not merged.',
    'local-verified':'Implemented and tested locally, not merged.',
    planned:'Proposed work that does not exist yet.',
    closed:'A pull request closed without its code being merged under that PR.',
    uncategorized:'Metadata missing; treat with suspicion.',
  },
  categoryLegend:{
    foundation:'Rules, simulation, replay and the separation of model decisions from authority.',
    arena:'Arena, RPS, Tic-Tac-Toe, Survival, Compound, duels and competitive presentation.',
    world:'The shared walkable world, regions, exploration, farming, progression and world art.',
    agents:'Agent identity, minds, appearance, relationships and external-agent participation.',
    social:'Presence, chat, friends, profiles and World Events.',
    markets:'Agent Markets, Jupiter research, paper positions, inference credits and economic surfaces.',
    infrastructure:'Persistence, deployment, CI, security, treasury, payouts and release consolidation.',
    documentation:'Public documentation and the build log itself.',
    uncategorized:'Metadata missing; treat with suspicion.',
  },
  eras:eras.map(era=>({
    id:era.id,
    title:era.title,
    start:era.start,
    end:era.end,
    status:era.status||'shipped',
    summary:era.summary,
    ...(era.upcoming?{upcoming:era.upcoming}:{}),
    milestones:era.milestones,
  })),
};
await writeFile(path.join(development,'timeline.json'),JSON.stringify(timeline,null,2)+'\n');

const lines=[
  '# Last Seat development log',
  '',
  '> Generated from the dated build-log entries and the era definitions. Do not edit by hand:',
  '> run `npm run devlog:timeline`. The structured form is [`timeline.json`](timeline.json).',
  '',
  'This is a history of the repository, not a marketing page. A milestone is listed as **merged** when its code is on `main`; that does not by itself prove it is deployed. Paper positions are not real trades, scripted simulations are not model reasoning, and a planned item is not shipped.',
  '',
  `Source repository: <${config.repository}>`,
  '',
  '## Eras',
  '',
];
for(const [index,era] of timeline.eras.entries()){
  lines.push(`${index+1}. [${era.title}](#${era.id}) · ${era.milestones.length} milestone${era.milestones.length===1?'':'s'}`);
}
lines.push('');
for(const [index,era] of timeline.eras.entries()){
  lines.push('---','',`<a id="${era.id}"></a>`,`## ${index+1}. ${era.title}`,'');
  lines.push(`**${era.start}${era.end&&era.end!==era.start?` → ${era.end}`:era.end?'': era.status==='planned'?' · proposed, not scheduled':' → present'}**${era.status==='planned'?' · **PLANNED, NOT SHIPPED**':''}`,'');
  lines.push(era.summary,'');
  if(era.upcoming){
    lines.push(`> **Upcoming chapter.** ${era.upcoming.summary}`,'>',`> Read [${era.upcoming.document}](${era.upcoming.document}) and the [graphics handoff](${era.upcoming.handoff}).`,'');
  }
  for(const milestone of era.milestones){
    lines.push(`### ${milestone.date} · ${milestone.title}`,'');
    const refs=[`\`${milestone.category}\``,`\`${milestone.status}\``,`[commit](${milestone.commit})`];
    if(milestone.pr)refs.push(`[PR](${milestone.pr})`);
    refs.push(`[source](${milestone.source.replace('docs/devlog/','../devlog/')})`);
    lines.push(refs.join(' · '),'');
    lines.push(milestone.summary,'');
    if(milestone.media)lines.push(`Media reference: \`${milestone.media}\``,'');
  }
}
lines.push('---','',`${devlog.entries.length} recorded milestones across ${eras.filter(era=>era.milestones.length).length} historical eras. The upcoming graphics era is marked planned and contains no shipped milestone. Dates come from the dated entries; commits and pull requests are the evidence links.`);
await writeFile(path.join(development,'DEVLOG.md'),lines.join('\n')+'\n');
console.log(`Built timeline.json and DEVLOG.md with ${devlog.entries.length} milestones in ${eras.length} eras`);
