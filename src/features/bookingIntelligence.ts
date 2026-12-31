// Booking policy is deliberately separate from official PP/RP and full-match dice rules.
import type { CardMatch, CompletedShow, EventCard, Feud, Manager, MatchHistoryEntry, MatchRule, RosterRelations, TagTeamTemplate, TerritoryId, Wrestler } from '../types';
import { alignment, matchupKey, isHouseOrRegularTvEvent } from './bookingLogic';
export type ManagerAssignments=Partial<Record<TerritoryId,Record<string,string>>>;
export type RingsideAttendance={a:string;b:string};
export type InterferenceActor={id:string;name:string;kind:'manager'|'wrestler';reason:string};
export type RecentBout={ids:string[];dirty:boolean;singles:boolean;winnerId?:string;date?:string;text?:string;finishMethod?:string;preMatchPP?:Record<string,number>;rule?:MatchRule;interference?:InterferenceActor;managerA?:string;managerB?:string;teamA?:string[];teamB?:string[]};
export type AdvisorSuggestion={a:string;b:string;title:string;reason:string;kind:'feud'|'ranking'|'relation'|'enhancement'|'rematch'|'story'|'tag';score:number;rule?:MatchRule;managerA?:string;managerB?:string;teamA?:string[];teamB?:string[];teamAPreset?:string;teamBPreset?:string};
export const suggestionParticipants=(s:AdvisorSuggestion)=>s.teamA&&s.teamB?[...s.teamA,...s.teamB]:[s.a,s.b];
export const isStorySuggestion=(s:AdvisorSuggestion)=>['story','rematch','feud','relation'].includes(s.kind);
export const submissionMove=(name:string)=>/clutch|sleeper|crab|nelson|lock|stretch|submission|figure[ -]four|million dollar dream|bear hug|bearhug|sharpshooter|camel clutch|armbar|arm bar|crossface|scorpion deathlock/i.test(name);
export function majorUpset(winnerPP:number,loserPP:number){return loserPP-winnerPP>=250;}
export function storyFinish(method:string|undefined,text:string){
 if(method==='doubleDQ'||/double (?:dq|disqualification)|both (?:wrestlers|competitors|men|teams).{0,35}disqualified/i.test(text))return 'doubleDQ';
 if(method==='doubleCountout'||/double count[ -]?out/i.test(text))return 'doubleCountout';
 if(method==='timeDraw'||/time[ -]limit draw/i.test(text))return 'timeDraw';
 if(method==='dq')return 'dq';
 if(method==='interference'||/after (?:outside )?interference|outside help directly affected|wins by disqualification after .*interferes/i.test(text))return 'interference';
 if(method==='cheating'||/illegal leverage|cheating finish/i.test(text))return 'cheating';
 if(method==='dq'||/by disqualification/i.test(text))return 'dq';
 if(method==='countout'||/by count[ -]?out/i.test(text))return 'countout';
 if(method==='draw')return 'draw';
 return 'clean';
}

const normalized=(s:string)=>s.toLowerCase().replace(/[^a-z0-9 ]/g,'').replace(/^the\s+/,'').trim();
export function managerChoices(managers:Manager[],territory:TerritoryId){
 return managers.filter(m=>m.territory==='both'||m.territory===territory||territory==='combined');
}
export function defaultManager(w:Wrestler,territory:TerritoryId,assignments:ManagerAssignments,managers:Manager[],teams:TagTeamTemplate[]):string{
 const eligible=managerChoices(managers,territory);
 const assigned=assignments[territory]?.[w.id];
 if(assigned && eligible.some(m=>m.id===assigned)) return assigned;
 const names=[normalized(w.name),...teams.filter(t=>t.members.includes(w.id)).map(t=>normalized(t.name))];
 const candidates=eligible.filter(m=>m.id!=='none' && (m.territory===w.territory||m.territory==='both') && m.stable.some(s=>names.includes(normalized(s))));
 // Ambiguous stable entries (e.g. Savage with Elizabeth or Sherri) are a user decision.
 return candidates.length===1?candidates[0].id:'none';
}
export function sideManager(ids:string[],selection:string|undefined,territory:TerritoryId,assignments:ManagerAssignments,managers:Manager[],teams:TagTeamTemplate[],roster:Wrestler[]){
 const eligible=managerChoices(managers,territory);
 if(selection && selection!=='auto' && eligible.some(m=>m.id===selection)) return selection;
 const defaults=new Set(ids.map(id=>roster.find(w=>w.id===id)).filter((w):w is Wrestler=>!!w).map(w=>defaultManager(w,territory,assignments,managers,teams)).filter(id=>id!=='none'));
 return defaults.size===1?[...defaults][0]:'none';
}
export function resolveAttendance(a:string,b:string,selectionA?:string,selectionB?:string):RingsideAttendance{
 if(a===b && a!=='none'){
  if(selectionA===a && selectionB!==b) return {a,b:'none'};
  if(selectionB===b && selectionA!==a) return {a:'none',b};
  return {a:'none',b:'none'}; // one manager cannot attend both opposing corners
 }
 return {a,b};
}
function relationNames(value:string|undefined){return (value||'').split(',').map(normalized).filter(Boolean);}
export function chooseInterferer(beneficiaries:string[],targets:string[],managerId:string,territory:TerritoryId,roster:Wrestler[],managers:Manager[],teams:TagTeamTemplate[],assignments:ManagerAssignments,relations:RosterRelations,feuds:Feud[],roll:()=>number=Math.random):InterferenceActor|undefined{
 const excluded=new Set([...beneficiaries,...targets]);
 const active=roster.filter(w=>!excluded.has(w.id));
 const mgr=managerChoices(managers,territory).find(m=>m.id===managerId&&m.id!=='none'&&!/non-cheating/i.test(m.note||''));
 // If a manager is also an entrant under the same name, they cannot intervene from outside.
 if(mgr&&!roster.some(w=>excluded.has(w.id)&&normalized(w.name)===normalized(mgr.name))) return {id:mgr.id,name:mgr.name,kind:'manager',reason:'assigned ringside manager'};
 const beneficiaryNames=roster.filter(w=>beneficiaries.includes(w.id)).map(w=>normalized(w.name));
 const allies=new Set(beneficiaries.flatMap(id=>relationNames(relations[id]?.allies)));
 const allyPool=active.filter(w=>allies.has(normalized(w.name))||relationNames(relations[w.id]?.allies).some(n=>beneficiaryNames.includes(n)));
 const stableIds=new Set(beneficiaries.map(id=>roster.find(w=>w.id===id)).filter((w):w is Wrestler=>!!w).map(w=>defaultManager(w,territory,assignments,managers,teams)).filter(id=>id!=='none'));
 const stablePool=active.filter(w=>stableIds.has(defaultManager(w,territory,assignments,managers,teams)));
 const targetNames=roster.filter(w=>targets.includes(w.id)).map(w=>normalized(w.name));
 const enemies=new Set(targets.flatMap(id=>relationNames(relations[id]?.enemies)));
 const rivalPool=active.filter(w=>enemies.has(normalized(w.name))||relationNames(relations[w.id]?.enemies).some(n=>targetNames.includes(n))||feuds.some(f=>f.active!==false&&((f.a===w.id&&targets.includes(f.b))||(f.b===w.id&&targets.includes(f.a)))));
 for(const [pool,reason] of [[allyPool,'established ally'],[stablePool,'stablemate'],[rivalPool,'opponent’s rival']] as const){
  if(pool.length){const w=pool[Math.min(pool.length-1,Math.floor(roll()*pool.length))];return {id:w.id,name:w.name,kind:'wrestler',reason};}
 }
 return undefined;
}
export function quickFinish(winner:Wrestler,loser:Wrestler,rule:MatchRule,hasInterferer:boolean,roll:number,enhancement:boolean){
 if(rule==='No DQ'||rule==='WarGames'||rule==='Bunkhouse Rules') return roll<=72?'pinfall':roll<=90?'submission':'countout';
 if(rule==='Steel Cage') return roll<=50?'escape':roll<=84?'pinfall':'submission';
 const heel=alignment(winner.qpr)==='Heel';
 if(rule==='Standard'&&!enhancement&&Math.abs(winner.pp-loser.pp)<=250&&roll===1)return 'doubleDQ';
 if(enhancement){
  if(roll<=2)return 'dq';
  if(roll<=4)return 'countout';
  if(heel&&roll<=9)return 'cheating';
  if(heel&&hasInterferer&&roll<=13)return 'interference';
  return roll<=89?'pinfall':'submission';
 }
 if(heel){
  if(roll<=5)return 'dq';
  if(roll<=10)return 'countout';
  if(roll<=23)return 'cheating';
  if(hasInterferer&&roll<=34)return 'interference';
  return roll<=88?'pinfall':'submission';
 }
 if(roll<=4)return 'dq';
 if(roll<=9)return 'countout';
 if(hasInterferer&&roll<=12)return 'interference';
 return roll<=81?'pinfall':'submission';
}
const controversial=(text:string)=>/outside (?:interference|help)|illegal leverage|cheating finish|disqualification|count[ -]out|\binterference\b/i.test(text);
const validIds=(ids:(string|undefined)[])=>[...new Set(ids.filter((x):x is string=>!!x&&!x.startsWith('__')))];
export function cardParticipants(m:CardMatch){
 return validIds([m.a,m.b,...(m.teamA||[]),...(m.entrants||[]),...(m.teamB||[])]);
}
export function recentBouts(card:EventCard,archives:CompletedShow[],history:MatchHistoryEntry[]):RecentBout[]{
 const territoryShows=archives.filter(s=>s.card.territory===card.territory&&s.id!==card.showId);
 const shows=[...territoryShows].sort((a,b)=>b.card.date.localeCompare(a.card.date)||b.archivedAt.localeCompare(a.archivedAt)).slice(0,6);
 const showIds=new Set(shows.map(s=>s.id));
 const bouts:RecentBout[]=[];
 for(const s of shows) for(const m of [...s.card.matches].reverse()){
  if(!m.result)continue;
  const h=history.find(h=>h.showId===s.id&&h.cardMatchId===m.id);
  const ids=h?.participants||(m.type==='singles'&&m.winnerId&&m.loserId?validIds([m.winnerId,m.loserId]):cardParticipants(m));
  const text=[m.resultLog||'',h?.result||'',...(h?.notables||[])].join(' ');
  if(ids.length>=2)bouts.push({ids,dirty:controversial(text),singles:m.type==='singles'&&ids.length===2,winnerId:h?.winnerId||m.winnerId,date:s.card.date,text,finishMethod:h?.finishMethod||(m.result==='Draw'?'draw':undefined),preMatchPP:h?.preMatchPP,rule:m.rule,interference:h?.interference,managerA:h?.managerA||m.ringside?.a,managerB:h?.managerB||m.ringside?.b,teamA:m.type==='tag'?h?.teamA||(h?ids.slice(0,2):m.teamA):undefined,teamB:m.type==='tag'?h?.teamB||(h?ids.slice(2):m.teamB):undefined});
 }
 for(const h of history.filter(h=>h.territory===card.territory&&h.official===true&&(!h.showId||h.showId!==card.showId)).slice(0,36)){
  if(h.showId&&showIds.has(h.showId))continue;
  if(h.showId&&territoryShows.some(s=>s.id===h.showId))continue;
  const ids=validIds(h.participants),text=[h.result,...(h.notables||[])].join(' ');
  if(ids.length>=2)bouts.push({ids,dirty:controversial(text),singles:h.matchType.startsWith('Singles')&&ids.length===2,winnerId:h.winnerId,date:h.date,text,finishMethod:h.finishMethod,preMatchPP:h.preMatchPP,rule:h.rule,interference:h.interference,managerA:h.managerA,managerB:h.managerB,teamA:h.matchType.startsWith('Tag Team')?(h.teamA||ids.slice(0,2)):undefined,teamB:h.matchType.startsWith('Tag Team')?(h.teamB||ids.slice(2)):undefined});
 }
 return bouts.sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}
// For pre-22D.1 archives, recover the actual pre-match PP from the saved ranking log,
// not today's PP. Missing evidence is left unknown rather than guessed.
function priorPP(bout:RecentBout,w:Wrestler){
 const pp=bout.preMatchPP?.[w.id];
 if(typeof pp==='number'&&Number.isFinite(pp))return pp;
 const escaped=w.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 const m=(bout.text||'').match(new RegExp(escaped+'\\s+(\\d+)\\s*(?:→|&rarr;|->)\\s*\\d+\\s*PP','i'));
 return m?Number(m[1]):undefined;
}
const teamKey=(a:string[],b:string[])=>[a.slice().sort().join('|'),b.slice().sort().join('|')].sort().join(' vs ');
export function storyOpportunities(roster:Wrestler[],bouts:RecentBout[],teams:TagTeamTemplate[]):AdvisorSuggestion[]{
 const byId=new Map(roster.map(w=>[w.id,w]));
 const seen=new Set<string>();
 const result:AdvisorSuggestion[]=[];
 for(const [i,bout] of bouts.entries()){
  const singles=bout.singles&&bout.ids.length===2;
  const tag=!singles&&bout.teamA?.length===2&&bout.teamB?.length===2&&new Set([...bout.teamA,...bout.teamB]).size===4;
  if(!singles&&!tag)continue;
  const aIds=singles?[bout.ids[0]]:bout.teamA!,bIds=singles?[bout.ids[1]]:bout.teamB!;
  if([...aIds,...bIds].some(id=>!byId.has(id)))continue;
  const key=teamKey(aIds,bIds);
  if(seen.has(key))continue;
  seen.add(key); // only the latest encounter can open a new follow-up
  const teamA=teams.find(t=>teamKey(t.members,[])===teamKey(aIds,[]));
  const teamB=teams.find(t=>teamKey(t.members,[])===teamKey(bIds,[]));
  const title=(teamA?.name||aIds.map(id=>byId.get(id)!.name).join(' & '))+' vs '+(teamB?.name||bIds.map(id=>byId.get(id)!.name).join(' & '));
  const make=(reason:string,score:number,rule:MatchRule='Standard'):AdvisorSuggestion=>({a:aIds[0],b:bIds[0],title,reason:reason+(bout.date?' · '+bout.date:''),kind:'story',score:score-i,rule,...(tag?{teamA:aIds,teamB:bIds,teamAPreset:teamA?.name,teamBPreset:teamB?.name}:{})});
  const finish=storyFinish(bout.finishMethod,bout.text||'');
  const chaotic=['doubleDQ','doubleCountout'].includes(finish);
  const repeated=bouts.slice(i+1).some(x=>x.dirty&&(singles?x.singles&&x.ids.includes(aIds[0])&&x.ids.includes(bIds[0]):!!x.teamA&&!!x.teamB&&teamKey(x.teamA,x.teamB)===key));
  // A surprise winner deserves a follow-up even if the finish was disputed.
  // Use actual pre-match PP, never the current ranking, to establish a major upset.
  const winner=singles&&bout.winnerId?byId.get(bout.winnerId):undefined;
  const loser=winner?byId.get(bout.ids.find(id=>id!==winner.id)||''):undefined;
  const wp=winner?priorPP(bout,winner):undefined,lp=loser?priorPP(bout,loser):undefined;
  const upset=wp!==undefined&&lp!==undefined&&majorUpset(wp,lp);
  const lowCardMismatch=singles&&(()=>{
   const a=byId.get(aIds[0])!,b=byId.get(bIds[0])!;
   const ap=priorPP(bout,a)??a.pp,bp=priorPP(bout,b)??b.pp;
   return Math.abs(ap-bp)>350&&Math.min(ap,bp)<=250;
  })();
  if(upset&&winner&&wp!==undefined&&lp!==undefined){
   const disputed=finish!=='clean';
   const rule:MatchRule=disputed&&repeated?(bout.rule==='No DQ'?'Steel Cage':'No DQ'):'Standard';
   result.push(make(winner.name+' upset '+loser!.name+' ('+(lp-wp)+' PP gap) · '+(disputed?'disputed finish · rematch opportunity':'rematch opportunity'),disputed?167:160,rule));
  }else if(chaotic){
   const rule:MatchRule=singles&&(repeated||bout.rule==='No DQ')?'Steel Cage':'No DQ';
   result.push(make((finish==='doubleDQ'?'Double disqualification':'Double count-out')+' brawl · unresolved rivalry · '+rule+' rematch',170,rule));
  }else if(finish==='timeDraw'||finish==='draw'){
   result.push(make(finish==='timeDraw'?'Time-limit draw · neither side won; a rematch is warranted':'No decision · rematch opportunity',150));
  }else if(finish==='interference'||finish==='dq'||bout.interference){
   const actor=bout.interference;
   // A routine DQ win against enhancement talent is not a marquee story by itself.
   // Named interference and repeated disputes remain meaningful leads.
   if(lowCardMismatch&&!actor&&!repeated&&finish==='dq')continue;
   if(actor?.kind==='manager'){
    const s=make(actor.name+' interfered · rematch without that manager at ringside',165);
    // Match history preserves actual A/B ordering. Never guess an absent manager.
    if(bout.managerA===actor.id)s.managerA='none';
    else if(bout.managerB===actor.id)s.managerB='none';
    else s.reason=actor.name+' interfered · rematch opportunity'+(bout.date?' · '+bout.date:'');
    result.push(s);
   }else{
    result.push(make(actor?actor.name+' interfered · unresolved finish':finish==='dq'?'Disqualification · unresolved finish':'Outside interference · unresolved finish',145,singles&&repeated?'Steel Cage':'Standard'));
    if(singles&&actor?.kind==='wrestler'&&byId.has(actor.id)&&!bout.ids.includes(actor.id)&&bout.winnerId){
     const victim=finish==='dq'?bout.winnerId:bout.ids.find(id=>id!==bout.winnerId);
     if(victim&&byId.has(victim)&&!bouts.slice(0,i).some(x=>x.singles&&x.ids.includes(actor.id)&&x.ids.includes(victim))){
      result.push({a:victim,b:actor.id,title:byId.get(victim)!.name+' vs '+actor.name,reason:'Payback opportunity · '+actor.name+' interfered'+(bout.date?' · '+bout.date:''),kind:'story',score:166-i,rule:'Standard'});
     }
    }
   }
  }else if(finish==='cheating'||finish==='countout'){
   if(lowCardMismatch&&!repeated)continue;
   result.push(make(finish==='cheating'?'Illegal leverage · disputed finish':'Count-out · unfinished business',128,singles&&repeated?'No DQ':'Standard'));
  }
 }
 return result;
}
const hash=(s:string)=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;};
export function bookingSuggestions(roster:Wrestler[],card:EventCard,feuds:Feud[],relations:RosterRelations,bouts:RecentBout[],rotation=0,teams:TagTeamTemplate[]=[]):AdvisorSuggestion[]{
 const ranked=[...roster].sort((a,b)=>b.pp-a.pp||a.rank-b.rank);
 const rank=new Map(ranked.map((w,i)=>[w.id,i+1]));
 const ids=new Set(ranked.map(w=>w.id));
 const busy=new Set(card.matches.filter(m=>!m.draft).flatMap(cardParticipants));
 const available=ranked.filter(w=>!busy.has(w.id));
 const main=(w:Wrestler)=>(rank.get(w.id)||999)<=12;
 const prelim=(w:Wrestler)=>w.pp<=180||(/[FG]$/.test(w.qpr.trim())&&(rank.get(w.id)||0)>ranked.length*.5);
 const routine=isHouseOrRegularTvEvent(card.eventType);
 const bigEvent=card.eventType==='Major PPV'||card.eventType==='Biggest PPV';
 const marqueePair=(a:string,b:string)=>bigEvent&&Math.min(rank.get(a)||999,rank.get(b)||999)<=12&&Math.max(rank.get(a)||999,rank.get(b)||999)<=20;
 const pairCount=(a:string,b:string)=>bouts.filter(x=>x.singles&&x.ids.includes(a)&&x.ids.includes(b)).length;
 const useCount=(id:string)=>bouts.filter(x=>x.ids.includes(id)).length;
 const recentUse=(id:string)=>bouts.slice(0,10).filter(x=>x.ids.includes(id)).length;
 const candidates=new Map<string,AdvisorSuggestion>();
 const seed=(card.showId||card.date)+':'+rotation;
 function offer(a:Wrestler,b:Wrestler,kind:AdvisorSuggestion['kind'],reason:string,base:number){
  if(a.id===b.id||!ids.has(a.id)||!ids.has(b.id)||busy.has(a.id)||busy.has(b.id))return;
  if(routine&&main(a)&&main(b))return;
  const count=pairCount(a.id,b.id);
  if(count>=2&&kind!=='feud')return;
  if(count>=3)return;
  const key=matchupKey(a.id,b.id);
  const score=base-24*count-6*(useCount(a.id)+useCount(b.id))-8*(recentUse(a.id)+recentUse(b.id))+(hash(seed+key)%100)/5;
  const s={a:a.id,b:b.id,title:a.name+' vs '+b.name,reason,kind,score};
  if(!candidates.has(key)||candidates.get(key)!.score<score)candidates.set(key,s);
 }
 for(const a of available)for(const b of available){
  if(a.id>=b.id)continue;
  const opposite=alignment(a.qpr)!==alignment(b.qpr)&&(alignment(a.qpr)!=='F/H'&&alignment(b.qpr)!=='F/H');
  const gap=Math.abs((rank.get(a.id)||0)-(rank.get(b.id)||0));
  const ppGap=Math.abs(a.pp-b.pp);
  const competitive=!prelim(a)&&!prelim(b)&&ppGap<=250;
  const feud=feuds.find(f=>f.active!==false&&matchupKey(f.a,f.b)===matchupKey(a.id,b.id));
  if(feud)offer(a,b,'feud','Active feud · heat '+feud.heat,85+feud.heat*4);
  const last=bouts.find(x=>x.singles&&x.ids.includes(a.id)&&x.ids.includes(b.id));
  if(last?.dirty&&competitive&&!last.text)offer(a,b,'rematch','Controversial previous finish · rematch opportunity',routine?89:106);
  if(competitive&&(relationNames(relations[a.id]?.enemies).includes(normalized(b.name))||relationNames(relations[b.id]?.enemies).includes(normalized(a.name))))offer(a,b,'relation','Roster rivalry',92);
  if(routine && opposite && ((main(a)&&prelim(b))||(main(b)&&prelim(a)))){
   const star=main(a)?a:b, jobber=star===a?b:a;
   offer(star,jobber,'enhancement','Enhancement match · fresh opponent for an upper-card wrestler',card.eventType==='TV Show'?83:70);
  }
  if(competitive&&opposite&&gap<=30)offer(a,b,'ranking',marqueePair(a.id,b.id)?'Marquee matchup · high-ranked contenders':'Competitive face/heel matchup · current rankings',65-gap*.8+(!routine&&main(a)&&main(b)?25:0)+(marqueePair(a.id,b.id)?25:0));
 }
 const tagSuggestions:AdvisorSuggestion[]=[];
 const eligible=teams.filter(t=>t.members.every(id=>ids.has(id)&&!busy.has(id)));
 for(const a of eligible)for(const b of eligible){
  if(a.id>=b.id||new Set([...a.members,...b.members]).size!==4)continue;
  const ax=a.members.map(id=>ranked.find(w=>w.id===id)!),bx=b.members.map(id=>ranked.find(w=>w.id===id)!);
  const sideAlignment=(ws:Wrestler[])=>ws.every(w=>alignment(w.qpr)===alignment(ws[0].qpr))?alignment(ws[0].qpr):'F/H';
  const aa=sideAlignment(ax),ba=sideAlignment(bx);
  if(aa===ba&&aa!=='F/H')continue;
  const k=teamKey(a.members,b.members);
  const count=bouts.filter(x=>x.teamA&&x.teamB&&teamKey(x.teamA,x.teamB)===k).length;
  if(count>=2)continue;
  const gap=Math.abs((a.rankingPoints||0)-(b.rankingPoints||0));
  const score=85-Math.min(25,gap/30)-count*38-[...a.members,...b.members].reduce((n,id)=>n+5*useCount(id)+6*recentUse(id),0)+(hash(seed+k)%100)/5;
  tagSuggestions.push({a:a.members[0],b:b.members[0],title:a.name+' vs '+b.name,reason:'Established tag teams · '+(gap<=300?'competitive rankings':'fresh matchup'),kind:'tag',score,teamA:[...a.members],teamB:[...b.members],teamAPreset:a.name,teamBPreset:b.name});
 }
 const stories=storyOpportunities(roster,bouts,eligible).filter(s=>suggestionParticipants(s).every(id=>!busy.has(id)));
 const sorted=[...candidates.values(),...tagSuggestions,...stories].sort((a,b)=>b.score-a.score);
 const result:AdvisorSuggestion[]=[];
 const used=new Set<string>();
 const add=(kind:AdvisorSuggestion['kind']|'storyboard'|'marquee',limit:number)=>{
  let n=0;
  for(const s of sorted){if(n>=limit||result.length>=10)break;
   const participants=suggestionParticipants(s);
   if((kind==='storyboard'?isStorySuggestion(s):kind==='marquee'?s.kind==='ranking'&&marqueePair(s.a,s.b):s.kind===kind)&&participants.every(id=>!used.has(id))){
    result.push(s);participants.forEach(id=>used.add(id));n++;
   }
  }
 };
 add('storyboard',3);
 if(bigEvent)add('marquee',2);
 add('tag',2);
 if(card.eventType==='TV Show'){add('enhancement',4);add('ranking',3);}
 else if(card.eventType==='House Show'){add('ranking',4);add('enhancement',3);}
 else add('ranking',6);
 for(const s of sorted){if(result.length===10)break;const participants=suggestionParticipants(s);if(participants.every(id=>!used.has(id))){result.push(s);participants.forEach(id=>used.add(id));}}

 return result;
}
export function overexposedPairs(card:EventCard,bouts:RecentBout[]){
 const counts=new Map<string,number>();
 for(const b of bouts)if(b.singles&&b.ids.length===2){const k=matchupKey(b.ids[0],b.ids[1]);counts.set(k,(counts.get(k)||0)+1);}
 for(const m of card.matches)if(!m.draft&&m.type==='singles'&&m.a&&m.b&&!m.a.startsWith('__')&&!m.b.startsWith('__')){
  const k=matchupKey(m.a,m.b);counts.set(k,(counts.get(k)||0)+1);
 }
 return [...counts].filter(([,n])=>n>=3).sort((a,b)=>b[1]-a[1]);
}

export function suggestedCardOrder(matches:CardMatch[],roster:Wrestler[],eventType:EventCard['eventType'],feuds:Feud[]){
 const lookup=new Map(roster.map(w=>[w.id,w.pp]));
 function score(m:CardMatch){
  const ps=cardParticipants(m).map(id=>lookup.get(id)||0).sort((a,b)=>b-a);
  if(!ps.length)return 0;
  const best=ps[0],second=ps[1]||0;
  const competitiveBonus=eventType==='TV Show'?0:Math.min(best,second)*.40;
  const feudBonus=feuds.some(f=>f.active!==false&&cardParticipants(m).includes(f.a)&&cardParticipants(m).includes(f.b))?180:0;
  return best+competitiveBonus+feudBonus+(m.rule&&m.rule!=='Standard'?100:0)+(m.type==='tag'?50:0)+(m.type==='warGames'||m.type==='royalRumble'?400:0);
 }
 return [...matches].sort((a,b)=>score(a)-score(b));
}
