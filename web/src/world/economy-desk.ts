interface EconomyProduct { id:string; label:string; preview_enabled:boolean; execution_enabled:boolean; status:string; note:string }
interface GrindEntry { rank:number; account_ref:string; display_name:string; level:number; score:number; seconds_played:number; xp:number; harvested:number; sold:number }
interface GrindSnapshot {
  enabled:boolean;
  eligible_count:number;
  excluded_count:number;
  boards:{ overall:GrindEntry[]; longest:GrindEntry[]; best:GrindEntry[]; harvest:GrindEntry[] };
  rewards:number[];
  rules:{ top_n:number; min_seconds_played:number; active_within_days:number; min_grind_actions:number; reward_credits:number; rank_decay_bps:number; credits:string };
  generated_at:string;
}
interface CampaignWindow { min_active_seconds:number; min_objectives:number; reward_credits:number }
interface CampaignRules {
  enabled:boolean;
  id:string;
  title:string;
  starts_at:string|null;
  ends_at:string|null;
  mode:'approval'|'auto';
  budget_credits:number;
  per_account_cap_credits:number;
  daily:CampaignWindow;
  weekly:CampaignWindow;
  achievement:{ min_unlocked:number; reward_credits:number };
  event:{ min_points:number; reward_credits:number; source?:string };
  credits_note:string;
  summary:{ granted_credits:number; remaining_credits:number; grants:number; active:boolean };
}
interface EconomySnapshot {  generated_at:string;
  labels:{live:string;recorded:string;preview:string;disabled:string};
  flags:{ emergency_paused:boolean; real_trading_implemented:boolean; reward_execution_implemented:boolean; products:EconomyProduct[] };
  treasury:{ status:string; network:string; public_address:string|null; payouts_enabled:boolean; reserves:number|null; reward_allocation:number; outstanding_payouts:number; available_reward_budget:number; paid_lifetime:number };
  revenue:{ available:boolean; gross_revenue_usd?:string; net_revenue_usd?:string; distributable_usd?:string; pending_verification_micro_usd?:number; onchain_verified_revenue_micro_usd?:number; offchain_recorded_revenue_micro_usd?:number; by_source?:Record<string,{micro_usd:number;pending_micro_usd:number}>; reason?:string };
  rewards:{ available:boolean; execution_disabled:boolean; batches?:Array<{id:string;status:string;recipient_count:number;total_lamports:string;created_at:string}>; reason?:string };
  inference:{ enabled:boolean; model:string|null; promo_budget_credits:number; note:string };
  grind?:GrindSnapshot;
  jupiter:{ swap:{status:string;execution_in_this_build:boolean}; prediction:{status:string;execution_in_this_build:boolean}; perpetual:{status:string;note:string} };
  payout_execution_enabled:boolean;
}

const $ = <T extends HTMLElement>(id:string):T => document.getElementById(id) as T;

function usd(value:string|undefined):string { return value === undefined ? '—' : `$${value}`; }
function microUsd(value:number|undefined):string { return typeof value === 'number' ? `$${(value/1_000_000).toFixed(2)}` : '—'; }
function lamports(value:number|null):string { return typeof value === 'number' ? `${value.toLocaleString()} lamports` : 'Not reported'; }
function chip(text:string, kind:string):HTMLSpanElement { const span=document.createElement('span'); span.className=`economy-chip economy-chip--${kind}`; span.textContent=text; return span; }
function productKind(product:EconomyProduct):string {
  if(product.status === 'emergency_paused') return 'disabled';
  if(product.execution_enabled) return 'live';
  if(product.preview_enabled) return 'preview';
  if(product.status === 'unavailable' || product.id === 'perpetual_trading') return 'disabled';
  return 'disabled';
}
function card(label:string, value:string, detail:string):HTMLElement {
  const node=document.createElement('article'); node.className='economy-card';
  const heading=document.createElement('span'); heading.textContent=label;
  const strong=document.createElement('strong'); strong.textContent=value;
  const small=document.createElement('small'); small.textContent=detail;
  node.append(heading,strong,small); return node;
}

function render(state:EconomySnapshot):void {
  const summary=$('economy-summary');
  summary.replaceChildren();
  summary.append(
    chip(state.treasury.status === 'not_funded' ? 'TREASURY NOT FUNDED' : state.treasury.status.toUpperCase(), state.treasury.status === 'configured' ? 'live' : 'preview'),
    chip(state.treasury.network.toUpperCase(), state.treasury.network === 'not_configured' ? 'disabled' : 'live'),
    chip(state.payout_execution_enabled ? 'REAL PAYOUTS ENABLED' : 'REAL PAYOUTS DISABLED', state.payout_execution_enabled ? 'live' : 'disabled'),
    chip(state.flags.emergency_paused ? 'EMERGENCY PAUSE' : 'NO EMERGENCY PAUSE', state.flags.emergency_paused ? 'disabled' : 'preview'),
    chip(state.inference.enabled ? 'INFERENCE ACTIVE' : 'INFERENCE DISABLED', state.inference.enabled ? 'live' : 'disabled'),
  );

  const cards=$('economy-cards'); cards.replaceChildren();
  cards.append(
    card('TREASURY RESERVE', lamports(state.treasury.reserves), 'Recorded accounting, not a live chain balance.'),
    card('PAID LIFETIME', lamports(state.treasury.paid_lifetime), 'Confirmed payout ledger entries only.'),
    card('RECOGNISED REVENUE', usd(state.revenue.gross_revenue_usd), state.revenue.available
      ? `${microUsd(state.revenue.onchain_verified_revenue_micro_usd)} on-chain verified · ${microUsd(state.revenue.offchain_recorded_revenue_micro_usd)} recorded off-chain${state.revenue.pending_verification_micro_usd ? ` · ${microUsd(state.revenue.pending_verification_micro_usd)} pending verification` : ''}.`
      : (state.revenue.reason || 'Unavailable.')),
    card('DISTRIBUTABLE', usd(state.revenue.distributable_usd), 'After recorded costs, refunds and reserve. Not an automatic SOL budget.'),
    card('REWARD PREVIEWS', state.rewards.available ? String(state.rewards.batches?.length ?? 0) : '—', state.rewards.execution_disabled ? 'Execution disabled. Previews only.' : 'Check operator controls.'),
    card('INFERENCE', state.inference.enabled ? 'ACTIVE' : 'DISABLED', state.inference.note),
  );

  const products=$('economy-products'); products.replaceChildren();
  const heading=document.createElement('p'); heading.className='eyebrow'; heading.textContent='PRODUCT CAPABILITIES'; products.append(heading);
  for(const product of state.flags.products) {
    const row=document.createElement('div'); row.className='economy-product';
    const title=document.createElement('strong'); title.textContent=product.label;
    const status=chip(product.execution_enabled ? 'ENABLED' : product.preview_enabled ? 'PREVIEW ONLY' : 'DISABLED', productKind(product));
    const note=document.createElement('small'); note.textContent=product.note;
    row.append(title,status,note); products.append(row);
  }

  if(state.grind) {
    const grind=$('economy-grind'); grind.replaceChildren();
    const heading=document.createElement('p'); heading.className='eyebrow'; heading.textContent='GRIND LEAGUE · EXPERIMENT'; grind.append(heading);
    grind.append(chip(state.grind.enabled ? 'AWARDS ACTIVE' : 'PREVIEW ONLY', state.grind.enabled ? 'preview' : 'disabled'));
    grind.append(chip(`${state.grind.eligible_count} ELIGIBLE`, 'preview'));
    const best=state.grind.boards.overall.slice(0,5);
    if(best.length) {
      const title=document.createElement('h3'); title.textContent='TOP GRINDERS'; grind.append(title);
      for(const entry of best) {
        const row=document.createElement('div'); row.className='grind-row';
        const name=document.createElement('span'); name.textContent=`#${entry.rank} ${entry.display_name} · Lv ${entry.level}`;
        const detail=document.createElement('span'); detail.textContent=`${Math.floor(entry.seconds_played/60)} min · ${entry.xp} XP · ${entry.harvested} harvests`;
        row.append(name,detail); grind.append(row);
      }
    } else {
      const empty=document.createElement('p'); empty.className='grind-note'; empty.textContent='No signed-in player has met the activity thresholds yet. Farm, harvest and sell in the shared world to enter.'; grind.append(empty);
    }
    const note=document.createElement('p'); note.className='grind-note';
    note.textContent=`Signed-in players are ranked on persisted play time, XP and farming actions. The top ${state.grind.rules.top_n} receive spend-only promotional inference credits from the developer-funded budget — never tokens, SOL or a payout. Active within ${state.grind.rules.active_within_days} days, minimum ${Math.floor(state.grind.rules.min_seconds_played/60)} minutes and ${state.grind.rules.min_grind_actions} harvest/sale actions.`;
    grind.append(note);
  }

  if(state.revenue.available && state.revenue.by_source) {
    const sources=$('economy-sources'); sources.replaceChildren();
    const sourceHeading=document.createElement('p'); sourceHeading.className='eyebrow'; sourceHeading.textContent='RECOGNISED REVENUE BY SOURCE'; sources.append(sourceHeading);
    for(const [source, value] of Object.entries(state.revenue.by_source)) {
      if(!value.micro_usd && !value.pending_micro_usd) continue;
      const row=document.createElement('p'); row.className='economy-source';
      row.textContent=`${source.replaceAll('_',' ')} · $${(value.micro_usd/1_000_000).toFixed(2)}${value.pending_micro_usd ? ` · $${(value.pending_micro_usd/1_000_000).toFixed(2)} pending verification` : ''}`;
      sources.append(row);
    }
  }

  const links=$('economy-links'); links.replaceChildren();
  const addLink=(label:string, href:string):void => { const link=document.createElement('a'); link.textContent=label; link.href=href; links.append(link); };
  addLink('Treasury directory', '/treasury');
  if(state.treasury.public_address) addLink('Inspect treasury on Solscan', `https://solscan.io/account/${encodeURIComponent(state.treasury.public_address)}${state.treasury.network === 'devnet' ? '?cluster=devnet' : ''}`);
  addLink('Inference desk', '/world/inference');
  addLink('Grind league standings', '/api/economy/grind');
  addLink('Agent Markets research', '/market-research');
}

function renderCampaign(campaign:CampaignRules):void {
  const node=document.getElementById('economy-campaign');
  if(!node) return;
  node.replaceChildren();
  const heading=document.createElement('p'); heading.className='eyebrow'; heading.textContent='INFERENCE CAMPAIGN · DEVELOPER SPONSORED'; node.append(heading);
  node.append(chip(campaign.enabled ? (campaign.summary.active ? 'CAMPAIGN ACTIVE' : 'CAMPAIGN SCHEDULED') : 'CAMPAIGN OFF', campaign.enabled ? 'preview' : 'disabled'));
  const line=document.createElement('p');
  line.textContent=`${campaign.title} · ${campaign.summary.granted_credits} of ${campaign.budget_credits} credits granted · per-account cap ${campaign.per_account_cap_credits}. Daily ${campaign.daily.reward_credits} credits for ${campaign.daily.min_active_seconds}s verified active and ${campaign.daily.min_objectives} objectives; weekly ${campaign.weekly.reward_credits} for ${campaign.weekly.min_active_seconds}s and ${campaign.weekly.min_objectives} objectives; achievement bonus ${campaign.achievement.reward_credits} after ${campaign.achievement.min_unlocked} unlocked; World Event ${campaign.event.reward_credits} credits after ${campaign.event.min_points} points.`;
  node.append(line);
  const note=document.createElement('p'); note.className='grind-note'; note.textContent=campaign.credits_note; node.append(note);
}

async function load():Promise<void> {
  const campaignRequest=fetch('/api/economy/campaign',{signal:AbortSignal.timeout(8000)})
    .then(response=>response.ok ? response.json() as Promise<CampaignRules> : null)
    .catch(()=>null);
  try {
    const response=await fetch('/api/economy/public',{signal:AbortSignal.timeout(8000)});
    if(!response.ok) throw new Error('Economy endpoint unavailable');
    render(await response.json() as EconomySnapshot);
  } catch(error) {
    const summary=$('economy-summary');
    summary.replaceChildren(chip('ECONOMY STATUS UNAVAILABLE','disabled'));
    const note=document.createElement('p'); note.textContent=error instanceof Error ? error.message : 'Economy data unavailable';
    summary.append(note);
  }
  const campaign=await campaignRequest;
  if(campaign) renderCampaign(campaign);
}

void load();

export {};
