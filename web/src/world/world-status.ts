export type WorldConnectionState = 'idle'|'connecting'|'connected'|'reconnecting'|'closed';

export interface WorldConnectionPresentation {text:string;state:'live'|'syncing'|'offline';label:string}

/** Keep transient transport details accessible without making the visible HUD flicker. */
export function worldConnectionPresentation(entered:boolean,joined:boolean,connection:WorldConnectionState,visitors:number):WorldConnectionPresentation {
  const syncing=connection==='connecting'||connection==='reconnecting';
  if(!entered||!joined)return {text:'JOINING WORLD',state:'syncing',label:'Joining the shared world'};
  if(connection==='closed')return {text:'WORLD OFFLINE',state:'offline',label:'Shared world connection is offline'};
  const count=Math.max(1,Math.floor(visitors));
  return {text:`WORLD LIVE · ${count} HERE`,state:syncing?'syncing':'live',label:syncing?`Shared world live with ${count} visitors; connection is resynchronizing`:`Shared world live with ${count} visitors`};
}
