import {readdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const source=path.join(root,'docs/devlog');
const files=(await readdir(source)).filter(name=>/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/.test(name)).sort();

// These lists are the shared vocabulary for the public build log and the
// renderer-independent development timeline in docs/development/.
export const CATEGORIES=['foundation','arena','world','agents','social','markets','infrastructure','documentation','uncategorized'];
export const STATUSES=['merged','production-beta','experimental','open-pr','local-verified','planned','closed','uncategorized'];

const entries=[];
for(const name of files){
  const markdown=(await readFile(path.join(source,name),'utf8')).replace(/\r\n/g,'\n');
  const match=markdown.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if(!match)throw new Error(`Missing devlog metadata: ${name}`);
  const fields=Object.fromEntries(match[1].split('\n').map(line=>{const index=line.indexOf(':');if(index<1)throw new Error(`Invalid devlog metadata: ${name}`);return [line.slice(0,index).trim(),line.slice(index+1).trim()];}));
  for(const key of ['date','title','summary','commit'])if(!fields[key])throw new Error(`Missing ${key}: ${name}`);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(fields.date)||!/^https:\/\/github\.com\/lewodro\/autonomous-agent-economy\/(commit|pull)\/[a-zA-Z0-9]+$/.test(fields.commit))throw new Error(`Invalid devlog date or link: ${name}`);
  if(fields.pr&&!/^https:\/\/github\.com\/lewodro\/autonomous-agent-economy\/pull\/\d+$/.test(fields.pr))throw new Error(`Invalid devlog pull request: ${name}`);
  const category=fields.category||'uncategorized';
  const status=fields.status||'uncategorized';
  if(!CATEGORIES.includes(category))throw new Error(`Unknown devlog category "${category}": ${name}`);
  if(!STATUSES.includes(status))throw new Error(`Unknown devlog status "${status}": ${name}`);
  entries.push({date:fields.date,title:fields.title,summary:fields.summary,category,status,commit:fields.commit,pr:fields.pr||null,media:fields.media||null,detail:match[2].trim(),source:name});
}
await writeFile(path.join(root,'post/devlog.json'),JSON.stringify({version:2,categories:CATEGORIES,statuses:STATUSES,entries},null,2)+'\n');
console.log(`Built ${entries.length} devlog milestones from docs/devlog/`);
