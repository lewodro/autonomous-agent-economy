const root=document.getElementById('devlog');
function element(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
async function load(){
  const response=await fetch('/post/devlog.json');
  if(!response.ok)throw new Error('Build log unavailable');
  const data=await response.json();
  if(![1,2].includes(data.version)||!Array.isArray(data.entries))throw new Error('Build log format unavailable');
  const count=document.getElementById('release-count');
  if(count)count.textContent=`${String(data.entries.length).padStart(2,'0')} VERIFIED MILESTONES`;
  root.replaceChildren();
  const newestFirst=[...data.entries].reverse();
  for(const [index,item] of newestFirst.entries()){
    const milestone=data.entries.length-index;
    const article=element('article','entry');
    article.dataset.entry=String(milestone);
    if(index===0)article.classList.add('entry--latest');
    article.append(element('div','entry-index',String(milestone).padStart(2,'0')));
    const body=element('div','entry-body');
    body.append(element('p','entry-meta',`${item.date} · ${index===0?'LATEST SHIPMENT':'SHIPPED'}`));
    if(item.category||item.status){
      const badges=element('p','entry-badges');
      if(item.category)badges.append(element('span','entry-badge entry-badge--category',`CATEGORY · ${item.category}`));
      if(item.status)badges.append(element('span',`entry-badge entry-badge--status entry-badge--${item.status}`,`STATUS · ${item.status.replaceAll('-',' ')}`));
      body.append(badges);
    }
    body.append(element('h2','',item.title),element('p','entry-summary',item.summary));
    const details=element('details','entry-details');details.append(element('summary','', 'Technical notes'));
    for(const paragraph of item.detail.split(/\n\s*\n/))details.append(element('p','',paragraph.replace(/^##\s+/gm,'')));
    body.append(details);
    if(item.media){
      const media=element('p','entry-media','Media reference: ');
      if(/^https?:\/\//.test(item.media)){const link=element('a','commit-link','Open media \u2197\uFE0E');link.href=item.media;link.rel='noreferrer';media.append(link);}
      else media.append(element('span','entry-media-path',item.media));
      body.append(media);
    }
    const commit=element('a','commit-link','Source commit \u2197\uFE0E');commit.href=item.commit;commit.rel='noreferrer';body.append(commit);
    if(item.pr){const pr=element('a','commit-link secondary','Pull request \u2197\uFE0E');pr.href=item.pr;pr.rel='noreferrer';body.append(pr);}
    article.append(body);root.append(article);
  }
  setupEntryGlow();
  document.dispatchEvent(new Event('motion:scan'));
}
function setupEntryGlow(){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  for(const entry of root.querySelectorAll('.entry')){
    entry.addEventListener('pointermove',event=>{
      const rect=entry.getBoundingClientRect();
      entry.style.setProperty('--pointer-x',`${event.clientX-rect.left}px`);
      entry.style.setProperty('--pointer-y',`${event.clientY-rect.top}px`);
    });
  }
}
load().catch(error=>{root.replaceChildren(element('p','',error.message));});
