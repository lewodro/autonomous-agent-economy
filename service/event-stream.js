/** Read-only SSE transport. It never schedules turns or waits for viewers. */
export class MatchEventStream {
 constructor(){this.viewers=new Map();this.count=0;this.heartbeat=null;}
 connect(session,replay,res,economy=null){
  if(res.destroyed||res.writableEnded)return;
  const group=this.viewers.get(session)||new Set();
  if(this.count>=16||group.size>=4)throw Object.assign(new Error('Live viewer limit reached'),{status:429});
  this.viewers.set(session,group);group.add(res);this.count++;
  let cleaned=false;
  const cleanup=()=>{if(cleaned)return;cleaned=true;group.delete(res);this.count--;if(!group.size)this.viewers.delete(session);};
  this.ensureHeartbeat();
  res.on('close',cleanup);res.on('error',cleanup);
  try {
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
   res.write(`event: snapshot\ndata: ${JSON.stringify({replay,...(economy?{economy}:{})})}\n\n`);
  }catch{res.destroy();cleanup();}
 }
 /* One keepalive timer for every live viewer instead of one timer per connection. */
 ensureHeartbeat(){
  if(this.heartbeat)return;
  this.heartbeat=setInterval(()=>{
   for(const group of this.viewers.values())for(const res of group){
    if(res.writableLength>2_000_000){res.destroy();continue;}
    try{res.write(': keepalive\n\n');}catch{res.destroy();}
   }
  },15000);this.heartbeat.unref();
 }
 publish(session,result){
  const group=this.viewers.get(session);if(!group)return;
  const replay=result.replay;
  const payload=`event: transition\nid: ${replay.events.length}\ndata: ${JSON.stringify({events:result.events,match_id:replay.match_id,final_state:replay.final_state,winner:replay.winner,statistics:replay.statistics})}\n\n`;
  for(const res of group){if(res.destroyed||res.writableLength>2_000_000){res.destroy();continue;}try{res.write(payload);}catch{res.destroy();}}
 }
 publishEconomy(session,economy){
  if(!economy)return;const payload=`event: economy\ndata: ${JSON.stringify({economy})}\n\n`;
  for(const res of this.viewers.get(session)||[]){if(res.destroyed||res.writableLength>2_000_000){res.destroy();continue;}try{res.write(payload);}catch{res.destroy();}}
 }
 close(){if(this.heartbeat)clearInterval(this.heartbeat);this.heartbeat=null;for(const group of this.viewers.values())for(const res of group)res.destroy();}
}
