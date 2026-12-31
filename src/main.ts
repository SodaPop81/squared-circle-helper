
import './style.css';
import type { TerritoryId, MatchType, MatchRule, SimMode, MoveLetter, PinMode, Move, Wrestler, Log, NotableEvent, SideState, TeamState, Match, CardMatch, EventType, EventCard, CompletedShow, RosterRelations, Feud, MatchHistoryEntry, StoredPoints, TagTeamTemplate, Manager } from './types';
import { venueCatalog, territories, pinCharts, allWrestlers, officialTagTeams, managers } from './data';
import { loadJson, d, pct, cap, stars, moveLimitFromMinutes, fmtTime } from './utils';
import { qprValue, alignment, matchupKey, isHouseOrRegularTvEvent, isMajorEvent } from './features/bookingLogic';
import { cardTeamSize, isCardTeamType, isCardBattleType, validateUniqueCardParticipants, cardTypeName } from './features/cardBuilder';
import { createDefaultEventCard, venueOptionsForTerritory } from './features/federation';

import { isCompletedCard, newShowId, ensureShowId, snapshotCompletedShow, showsForTerritory, ratingSummary, validShowDate, suggestedNextShowDate, parseCompletedShows } from './features/showHistory';

import { bookingSuggestions, recentBouts, overexposedPairs, defaultManager, sideManager, resolveAttendance, chooseInterferer, quickFinish, cardParticipants, submissionMove, majorUpset, storyFinish, suggestionParticipants, isStorySuggestion, suggestedCardOrder, storyOpportunities } from './features/bookingIntelligence';
import type { ManagerAssignments, RingsideAttendance, AdvisorSuggestion } from './features/bookingIntelligence';

const BUILD_LABEL='Build 22D.4';
let managerAssignments:ManagerAssignments={};
let advisorRotation=0;
let displayedSuggestions:AdvisorSuggestion[]=[];
let pickerEvents:AbortController|undefined;
const REL_KEY='scRosterRelations_v20';
const HISTORY_KEY='scMatchHistory_v32';
const FEUD_KEY='scFeuds_v20';
const MATCHUP_KEY='scRecentMatchups_v20';
let rosterRelations:RosterRelations = loadJson<RosterRelations>(REL_KEY,{});
let feuds:Feud[] = loadJson<Feud[]>(FEUD_KEY,[]);
let recentMatchups:string[] = loadJson<string[]>(MATCHUP_KEY,[]);
let matchHistory:MatchHistoryEntry[] = loadJson<MatchHistoryEntry[]>(HISTORY_KEY,[]);
function persistMatchHistory(){ localStorage.setItem(HISTORY_KEY, JSON.stringify(matchHistory.slice(0,500))); }
function cleanText(html:string){ return (html||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim(); }
function historyForWrestler(id:string){ return matchHistory.filter(h=>h.territory===currentTerritory&&h.participants.includes(id)).slice(0,12); }
function saveMatchHistory(entry:Omit<MatchHistoryEntry,'id'|'date'|'territory'|'eventName'|'eventType'|'venue'> & Partial<Pick<MatchHistoryEntry,'date'|'territory'|'eventName'|'eventType'|'venue'>>){
 const full:MatchHistoryEntry={id:`hist-${Date.now()}-${Math.random().toString(36).slice(2,7)}`, date:entry.date||eventCard.date||'', territory:entry.territory||currentTerritory, eventName:entry.eventName||eventCard.name||'Exhibition', eventType:entry.eventType||eventCard.eventType, venue:entry.venue||eventCard.venue, matchType:entry.matchType, result:entry.result, participants:entry.participants, winnerId:entry.winnerId, rating:entry.rating, notables:entry.notables, eliminations:entry.eliminations, entryOrder:entry.entryOrder, official:entry.official, showId:entry.showId, cardMatchId:entry.cardMatchId, finishMethod:entry.finishMethod, managerA:entry.managerA, managerB:entry.managerB, interference:entry.interference,preMatchPP:entry.preMatchPP,rule:entry.rule,teamA:entry.teamA,teamB:entry.teamB};
 matchHistory.unshift(full); matchHistory=matchHistory.slice(0,500); persistMatchHistory(); saveUniverseState();
}
function matchParticipants(m:Match){
 if(m.participants) return m.participants;
 if(m.kind==='tag' && m.tag) return [...m.tag.teamA.members, ...m.tag.teamB.members].map(s=>s.wrestler.id);
 return [m.a.wrestler.id, m.b.wrestler.id];
}
function winnerIdFromMatch(m:Match){
 if(m.tag && m.winner===m.tag.teamA.name)return m.tag.teamA.members[0].wrestler.id;
 if(m.tag && m.winner===m.tag.teamB.name)return m.tag.teamB.members[0].wrestler.id;
 return m.winner ? matchParticipants(m).find(id=>m.winner===wrestlerName(id) || m.winner?.includes(wrestlerName(id))) : undefined;
}
function saveMatchHistoryFromMatch(m:Match, resultText:string){
 if(m.historySaved)return;
 m.historySaved=true;
 saveMatchHistory({matchType:`${m.kind==='tag'?'Tag Team':'Singles'}${m.rule&&m.rule!=='Standard'?` · ${m.rule}`:''}`, result:cleanText(resultText), participants:matchParticipants(m), winnerId:winnerIdFromMatch(m), rating:m.rating, notables:(m.notables||[]).map(n=>`${n.category}: ${n.text}`), official:!!m.showId||m.officialMatch, showId:m.showId, cardMatchId:m.cardMatchId, finishMethod:m.finishMethod||m.result||undefined, managerA:m.managerA, managerB:m.managerB, interference:m.interference,preMatchPP:Object.fromEntries((m.tag?[...m.tag.teamA.members,...m.tag.teamB.members]:[m.a,m.b]).map(x=>[x.wrestler.id,x.startPP])),rule:m.rule,teamA:m.tag?.teamA.members.map(x=>x.wrestler.id),teamB:m.tag?.teamB.members.map(x=>x.wrestler.id)});
}
function persistRelations(){ localStorage.setItem(REL_KEY, JSON.stringify(rosterRelations)); }
function persistFeuds(){ localStorage.setItem(FEUD_KEY, JSON.stringify(feuds)); }
function persistMatchups(){ localStorage.setItem(MATCHUP_KEY, JSON.stringify(recentMatchups.slice(0,80))); }
function relationFor(id:string){ return rosterRelations[id] || {allies:'', enemies:''}; }
function setRelation(id:string, field:'allies'|'enemies', value:string){ rosterRelations[id]={...relationFor(id), [field]:value}; persistRelations(); saveUniverseState(); }
function recordMatchup(a:string,b:string){ recentMatchups.unshift(matchupKey(a,b)); recentMatchups=recentMatchups.slice(0,80); persistMatchups(); }
function isHouseOrRegularTv(){ return isHouseOrRegularTvEvent(eventCard.eventType); }
function isMajorCard(){ return isMajorEvent(eventCard.eventType); }
function feudInUniverse(f:Feud){
 const ids=new Set(roster().map(w=>w.id));
 return ids.has(f.a)&&ids.has(f.b)&&(!f.territory||f.territory===currentTerritory);
}
function activeFeuds(){ return feuds.filter(f=>f.active!==false&&feudInUniverse(f)); }
function addFeudFromForm(){
 const a=(document.getElementById('feudA') as HTMLSelectElement|null)?.value;
 const b=(document.getElementById('feudB') as HTMLSelectElement|null)?.value;
 const heat=Number((document.getElementById('feudHeat') as HTMLInputElement|null)?.value || 5);
 const note=(document.getElementById('feudNote') as HTMLInputElement|null)?.value || '';
 if(!a || !b || a===b) return;
 const existing=feuds.find(f=>feudInUniverse(f)&&matchupKey(f.a,f.b)===matchupKey(a,b));
 if(existing){ existing.heat=cap(heat,1,10);existing.note=note;existing.active=true; }
 else feuds.unshift({id:`feud-${Date.now()}`,a,b,heat:cap(heat,1,10),note,active:true,territory:currentTerritory});
 persistFeuds(); saveUniverseState(); render();
}
function updateFeud(id:string, field:'heat'|'note'|'active', value:string|boolean){
 feuds=feuds.map(f=>f.id===id?{...f,[field]:field==='heat'?cap(Number(value),1,10):value}:f); persistFeuds(); saveUniverseState(); render();
}
function wrestlerName(id:string){ return byId(id)?.name || id; }
function makeSuggestedMatches(){
 return bookingSuggestions(roster(),eventCard,activeFeuds(),rosterRelations,recentBouts(eventCard,completedShows,matchHistory),advisorRotation,eligibleTagTeams());
}
function overexposureWarnings(){
 return overexposedPairs(eventCard,recentBouts(eventCard,completedShows,matchHistory)).map(([k,n])=>`${k.split(' vs ').map(wrestlerName).join(' vs ')} has appeared ${n} times in recent shows/current card.${isMajorCard()?' Consider protecting the marquee matchup for the big card.':' Repeats are fine when intentionally booking a tour or rivalry.'}`);
}
function normalizeWrestlerId(value?:string){
 if(!value) return value;
 if(isConditionalRef(value)) return value;
 if(byId(value)) return value;
 const match=roster().find(w=>w.name.toLowerCase()===value.toLowerCase());
 return match?.id || value;
}

function syncCardMatchParticipants(m:CardMatch){
 if(m.type==='singles'){
  m.a=normalizeWrestlerId(m.a);
  m.b=normalizeWrestlerId(m.b);
  if(m.teamA?.[0]) m.teamA[0]=normalizeWrestlerId(m.teamA[0]) || m.teamA[0];
  if(m.teamB?.[0]) m.teamB[0]=normalizeWrestlerId(m.teamB[0]) || m.teamB[0];
  if(m.a) m.teamA=[m.a];
  else if(m.teamA?.[0]) m.a=m.teamA[0];
  if(m.b) m.teamB=[m.b];
  else if(m.teamB?.[0]) m.b=m.teamB[0];
  if(m.teamA) m.teamA=m.teamA.slice(0,1);
  if(m.teamB) m.teamB=m.teamB.slice(0,1);
 }
}

function clearCardMatchResult(m:CardMatch){
 m.result=undefined;
 m.rating=undefined;
 m.winnerId=undefined;
 m.loserId=undefined;
 m.resultLog=undefined;
 m.ringside=undefined;
}

function plainText(html:string){
 return html.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
}

function slotPositionLabel(index:number){
 if(index===0) return 'Opening Match';
 if(index===eventCard.matches.length-1) return 'Main Event';
 if(index===eventCard.matches.length-2 && eventCard.matches.length>3) return 'Semi-Main Event';
 return `Match ${index+1}`;
}

function generatedMatchLabel(m:CardMatch){
 syncCardMatchParticipants(m);
 if(isCardBattleType(m.type)){
  const count=m.entrantMode==='selected' ? (m.entrants||[]).length : (m.entrantCount||20);
  if(m.type==='royalRumble') return `${count}-Man Royal Rumble`;
  if(m.type==='tagBattleRoyal') return 'Tag Team Battle Royal';
  if(m.type==='bunkhouseBattleRoyal') return 'Bunkhouse Battle Royal';
  return `${count}-Man Battle Royal`;
 }
 const a=plainText(cardSideSummary(m,'A')) || 'TBD';
 const b=plainText(cardSideSummary(m,'B')) || 'TBD';
 const base=`${a} vs. ${b}`;
 if(m.rule && m.rule!=='Standard' && !['Survivor Series Elimination','WarGames'].includes(m.rule)) return `${m.rule}: ${base}`;
 if(m.type==='warGames') return `WarGames: ${base}`;
 if(m.type==='survivorSeries4' || m.type==='survivorSeries' || m.type==='survivorSeries5') return `Survivor Series Elimination: ${base}`;
 return base;
}

function shouldAutoLabel(m:CardMatch){
 if(m.labelMode==='custom') return false;
 if(m.labelMode==='auto') return true;
 return !m.label || /^Match \d+$/i.test(m.label) || /^(Opening Match|Semi-Main Event|Main Event)$/i.test(m.label);
}

function updateAutoLabel(m:CardMatch){
 if(shouldAutoLabel(m)){
  m.labelMode='auto';
  m.label=generatedMatchLabel(m);
 }
}

function displayMatchLabel(m:CardMatch, index:number){
 updateAutoLabel(m);
 return (m.label || '').trim() || slotPositionLabel(index);
}

function escapeHtml(text:string){
 return String(text || '').replace(/[&<>"]/g, ch=>({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch] || ch));
}

function cardResultRows(card:EventCard, frozen=false){
 const legacy=[...card.history].reverse();
 const rows=card.matches.filter(m=>m.result).map(m=>{
  const label=frozen?(m.label||`Match ${m.id}`):displayMatchLabel(m,m.id-1);
  const idx=legacy.findIndex(h=>String(h).startsWith(m.label+':') || String(h).startsWith(label+':') || (isCardBattleType(m.type) && m.winnerId && String(h).startsWith(wrestlerName(m.winnerId)+' wins ')));
  const old=idx>=0?legacy.splice(idx,1)[0]:'';
  const text=m.resultLog ? formatSavedNotables(m.resultLog) : readableLog(old) || m.result || '';
  const headline=(m.resultLog||'').split('\n')[0].replace(/^(QUICK MATCH RESULT|QUICK TAG RESULT|FULL MATCH RESULT|RESULT):?\s*/i,'').trim();
  const summary=headline||m.result||'Result recorded';
  return {m,label,text,summary};
 });
 return {rows,legacy};
}
function renderSavedResults(card:EventCard=eventCard, frozen=false){
 const data=cardResultRows(card,frozen);
 const rows=data.rows.map(({m,label,text,summary})=>`<article class="savedResultCard"><div class="savedResultNumber">${m.id}</div><div class="savedResultBody"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(summary)}${typeof m.rating==='number'?` · ${m.rating.toFixed(2)}★`:''}</span><details class="resultDetails"><summary>Match details</summary><p class="resultLogText">${escapeHtml(text)}</p>${text?`<button class="secondary" data-copycardlog="${m.id}">Copy Match Log</button>`:''}</details></div></article>`);
 const extra=data.legacy.map(h=>`<article class="savedResultCard legacyResult"><div class="savedResultBody"><p class="resultLogText">${escapeHtml(readableLog(h))}</p></div></article>`);
 return rows.length||extra.length?`<div class="savedResultCards">${rows.join('')}${extra.length?`<details class="resultDetails"><summary>Other saved results (${extra.length})</summary>${extra.join('')}</details>`:''}</div>`:'<div class="tiny">No results yet.</div>';
}

function isShowComplete(){ return isCompletedCard(eventCard); }

function renderShowOverview(card:EventCard, archived=false){
 const universeName=territories.find(x=>x.id===card.territory)?.name || card.territory;
 const ratings=ratingSummary(card);
 const motnLabel=ratings.best.length>1?'Match of the Night (tie)':'Match of the Night';
 const motnDetails=ratings.best.length?ratings.best.map(m=>`<strong>${escapeHtml(archived?(m.label||`Match ${m.id}`):displayMatchLabel(m,card.matches.indexOf(m)))} · ${ratings.bestRating.toFixed(2)}★</strong>`).join(''):'<strong>Not rated</strong>';
 return `<div class="showCompleteKicker">✓ ${archived?'Archived Show':'Show Complete'}</div><h2>${escapeHtml(card.name || 'Untitled Card')}</h2><div class="showCompleteMeta">${escapeHtml(universeName)} · ${escapeHtml(card.eventType)} · ${escapeHtml(card.venue || 'Venue TBD')} · ${escapeHtml(card.date || 'Date TBD')}</div><div class="showCompleteStats"><div><strong>${card.matches.length}/${card.matches.length}</strong><span>Matches completed</span></div><div><strong>${ratings.average}</strong><span>Average Rating</span></div></div><div class="showCompleteHighlights"><div><label>${motnLabel}</label>${motnDetails}</div></div>`;
}
function renderShowCompletePanel(){
 const archived=isCardArchived(eventCard);
 const nextDate=suggestedNextShowDate(eventCard.date);
 const minDate=validShowDate(eventCard.date)?` min="${eventCard.date}"`:'';
 return `<section class="showCompletePanel">${renderShowOverview(eventCard)}<div class="archiveStatus ${archived?'':'archiveWarning'}">${archived?'✓ Saved in Completed Shows':'Archive not saved. Export a backup or free up storage, then retry before starting the next show.'}</div><div class="nextShowDateRow"><div><label for="nextShowDate">Next show date</label><input id="nextShowDate" type="date" value="${escapeHtml(nextDate)}"${minDate}></div><span class="tiny">Suggested one week later. Change the date to suit your schedule.</span></div><div class="cardBuilderActions showCompleteActions"><button id="startNextShow">Start Next Show</button>${archived?'':'<button id="retryShowArchive" class="secondary">Retry Archive</button>'}<button id="viewCompletedShows" class="secondary">Completed Shows</button><button id="returnFederation" class="secondary backToFederation">← Return to Federation</button></div></section>`;
}
function renderCompletedShows(){
 const shows=showsForTerritory(completedShows,currentTerritory);
 const selected=shows.find(show=>show.id===selectedArchiveId);
 if(selected){
  return `<div class="card bookingSheetPage archivePage"><div class="bookingPageTop"><button id="backToShowHistory" class="secondary">← Completed Shows</button></div><section class="showCompletePanel">${renderShowOverview(selected.card,true)}<div class="cardBuilderActions showCompleteActions"><button id="copyArchivedShow" class="secondary">Copy Show Results</button><button id="backToCurrentCard" class="secondary">Return to Current Card</button></div></section><h3>Show Results</h3>${renderSavedResults(selected.card,true)}</div>`;
 }
 const rows=shows.map(show=>{
  const c=show.card, rating=ratingSummary(c).average;
  return `<button class="secondary archiveShowRow" data-openshow="${escapeHtml(show.id)}"><span class="archiveShowDate">${escapeHtml(c.date||'Date TBD')}</span><span class="archiveShowName"><strong>${escapeHtml(c.name||'Untitled Card')}</strong><small>${escapeHtml(c.eventType)} · ${escapeHtml(c.venue||'Venue TBD')}</small></span><span class="archiveShowStats"><strong>${c.matches.length} ${c.matches.length===1?'match':'matches'}</strong><small>${rating==='—'?'Not rated':rating+'★ avg'}</small></span><span class="archiveShowArrow" aria-hidden="true">›</span></button>`;
 }).join('');
 return `<div class="card bookingSheetPage archivePage"><section class="bookingHero"><div><span class="eyebrow">${escapeHtml(territories.find(t=>t.id===currentTerritory)?.name||currentTerritory)}</span><h2>Completed Shows</h2><div class="bookingHeroMeta">View results and match logs from previous cards.</div></div><div class="bookingHeroCount"><strong>${shows.length}</strong><span>shows</span></div></section>${archiveLoadFailed?'<div class="archiveStatus archiveWarning">The archive could not be read. Export or restore a backup before continuing.</div>':''}<div class="archiveToolbar"><button id="backToCurrentCard" class="secondary">← Current Card</button>${shows.length?'<input id="searchCompletedShows" type="search" placeholder="Search shows, dates or venues…" aria-label="Search completed shows">':''}</div><div class="archiveShowList">${rows||'<div class="archiveEmpty">No completed shows yet. Finish a booked card and it will appear here automatically.</div>'}<div id="noMatchingShows" class="archiveEmpty" hidden>No matching shows.</div></div></div>`;
}
function openCompletedShows(id?:string){
 selectedArchiveId=id||null;
 currentView='completedShows';
 localStorage.setItem('scCurrentView',currentView);
 render();
}
function returnToCurrentCard(){
 selectedArchiveId=null;
 currentView='cardBuilder';
 localStorage.setItem('scCurrentView',currentView);
 render();
}
function archivedShowText(show:CompletedShow){
 const c=show.card;
 const header=`${c.name} — ${c.date} • ${c.eventType} • ${c.venue}\n${c.matches.length} matches · Average rating: ${ratingSummary(c).average}`;
 const data=cardResultRows(c,true);
 const entries=data.rows.map(({m,label,text})=>`${m.id}. ${label}\n${text}`);
 return [header,...entries,...data.legacy.map(readableLog)].join('\n\n');
}

function isSuggestedMatchBooked(a:string,b:string){
 return eventCard.matches.some(m=>!m.draft && m.type==='singles' && m.a && m.b && matchupKey(m.a,m.b)===matchupKey(a,b));
}

function isActiveRosterWrestler(id?:string){
 return !!id && roster().some(w=>w.id===id);
}

function addAdvisorSuggestion(s:AdvisorSuggestion){
 if(isCardBooked()) return;
 const ids=suggestionParticipants(s);
 if(ids.some(id=>!isActiveRosterWrestler(id))||new Set(ids).size!==ids.length||eventCard.matches.filter(m=>!m.draft).some(m=>cardParticipants(m).some(id=>ids.includes(id))))return;
 saveCardFromForm();
 const slot=newCardSlot(false);
 slot.rule=s.rule||'Standard';slot.managerA=s.managerA;slot.managerB=s.managerB;
 if(s.teamA&&s.teamB){
  slot.type='tag';slot.teamA=[...s.teamA];slot.teamB=[...s.teamB];
  slot.teamAPreset=s.teamAPreset||'manual';slot.teamBPreset=s.teamBPreset||'manual';
 }else{slot.a=s.a;slot.b=s.b;slot.teamA=[s.a];slot.teamB=[s.b];}
 if(matchBookingError(slot)){alert('This suggestion is no longer eligible. Refresh the advisor.');return;}
 updateAutoLabel(slot);
 eventCard.matches.push(slot);
 openCardMatchId=null;
 saveUniverseState();
 render();
}
function applySuggestion(a:string,b:string){
 addAdvisorSuggestion({a,b,title:'',reason:'',kind:'ranking',score:0});
}
function canSuggestOrder(){
 return !isCardBooked()&&eventCard.matches.length>1&&eventCard.matches.every(m=>!m.draft&&!m.result&&!([m.a,m.b,...(m.teamA||[]),...(m.teamB||[])].some(id=>id&&isConditionalRef(id))));
}
function applySuggestedOrder(){
 if(!canSuggestOrder())return;
 saveCardFromForm();
 const sorted=suggestedCardOrder(eventCard.matches,roster(),eventCard.eventType,activeFeuds());
 if(!validCardOrder(sorted))return;
 eventCard.matches=sorted;openCardMatchId=null;resequenceCardMatches();saveUniverseState();render();
}


function venueOptions(){
 return venueOptionsForTerritory(venueCatalog, currentTerritory, eventCard.venue);
}


const STORAGE_KEY = 'squaredCircleTerritoryPointsV8';
const storedPoints:StoredPoints = (()=>{ try { return JSON.parse(localStorage.getItem(STORAGE_KEY)||'{"wrestlers":{},"teams":{}}'); } catch { return {wrestlers:{},teams:{}}; } })();
allWrestlers.forEach(w=>{ if(typeof storedPoints.wrestlers[w.id]==='number') w.pp=storedPoints.wrestlers[w.id]; });
function persistPoints(){ try { localStorage.setItem(STORAGE_KEY, JSON.stringify(storedPoints)); } catch {} }
function setWrestlerPP(w:Wrestler, pp:number){ w.pp=Math.max(0, Math.round(pp)); storedPoints.wrestlers[w.id]=w.pp; persistPoints(); saveUniverseState(); }


officialTagTeams.forEach(t=>{ if(typeof storedPoints.teams[t.id]==='number') t.rankingPoints=storedPoints.teams[t.id]; });
function setTeamRP(t:TagTeamTemplate, rp:number){ t.rankingPoints=Math.max(0, Math.round(rp)); storedPoints.teams[t.id]=t.rankingPoints; persistPoints(); }

function eligibleManagers(){ const list=managers.filter(m => m.territory==='both' || m.territory===currentTerritory || currentTerritory==='combined'); return [...list.filter(m=>m.id==='none'), ...list.filter(m=>m.id!=='none').sort((a,b)=>a.name.localeCompare(b.name))]; }
function managerName(id:string){return managers.find(m=>m.id===id)?.name||'No manager';}
function setRosterManager(id:string,selection:string){
 if(!isActiveRosterWrestler(id)||!(selection==='auto'||eligibleManagers().some(m=>m.id===selection)))return;
 const map=managerAssignments[currentTerritory]||={};
 if(selection==='auto')delete map[id];else map[id]=selection;
 saveUniverseState();
}
function managerOptions(ids:string[],selection='auto',rosterDefault=false){
 const auto=rosterDefault?'Stable default': 'Roster default';
 const automatic=rosterDefault?(ids[0]&&byId(ids[0])?defaultManager(byId(ids[0]),currentTerritory,{},managers,officialTagTeams):'none'):effectiveManager(ids,'auto');
 return `<option value="auto" ${selection==='auto'?'selected':''}>${auto} — ${escapeHtml(managerName(automatic))}</option>`+eligibleManagers().map(m=>`<option value="${m.id}" ${selection===m.id?'selected':''}>${escapeHtml(m.name)}</option>`).join('');
}
function effectiveManager(ids:string[],selection?:string){
 return sideManager(ids,selection,currentTerritory,managerAssignments,managers,officialTagTeams,roster());
}
function attendanceFor(a:string[],b:string[],selectionA?:string,selectionB?:string):RingsideAttendance{
 return resolveAttendance(effectiveManager(a,selectionA),effectiveManager(b,selectionB),selectionA,selectionB);
}
function cardAttendance(m:CardMatch,a?:string[],b?:string[]){
 if(m.result)return m.ringside||{a:'none',b:'none'};
 return attendanceFor(a||(m.teamA||[m.a||'']),b||(m.teamB||[m.b||'']),m.managerA,m.managerB);
}
function attendanceText(att:RingsideAttendance,a='Side A',b='Side B'){
 return [att.a!=='none'?`${a} accompanied by ${managerName(att.a)}`:'',att.b!=='none'?`${b} accompanied by ${managerName(att.b)}`:''].filter(Boolean).join(' · ');
}
function matchAttendanceText(m:Match){
 return attendanceText({a:m.managerA||'none',b:m.managerB||'none'},m.tag?.teamA.name||m.a.wrestler.name,m.tag?.teamB.name||m.b.wrestler.name);
}
function cardAttendanceText(m:CardMatch){
 return attendanceText(cardAttendance(m),plainText(cardSideSummary(m,'A')),plainText(cardSideSummary(m,'B')));
}
type MatchContext=Pick<Match,'managerA'|'managerB'|'showId'|'cardMatchId'>;
function contextFor(att:RingsideAttendance,cm?:CardMatch):MatchContext{
 return {managerA:att.a,managerB:att.b,showId:cm?eventCard.showId:undefined,cardMatchId:cm?.id};
}
function formAttendance(a:string[],b:string[],prefix=''){
 const selection=(side:string)=>(document.getElementById(prefix+'manager'+side) as HTMLSelectElement|null)?.value||
  (document.getElementById(prefix+'Manager'+side) as HTMLSelectElement|null)?.value||'auto';
 return attendanceFor(a,b,selection('A'),selection('B'));
}
function updateStandaloneManagerLabels(){
 const value=(id:string)=>(document.getElementById(id) as HTMLSelectElement|null)?.value||'';
 const groups=[{id:'managerA',ids:[value('wrestlerA')]},{id:'managerB',ids:[value('wrestlerB')]},
 {id:'tagManagerA',ids:[value('tagA1'),value('tagA2')]},{id:'tagManagerB',ids:[value('tagB1'),value('tagB2')]},
 {id:'multiManagerA',ids:Array.from({length:5},(_,i)=>value('multiA'+(i+1)))},{id:'multiManagerB',ids:Array.from({length:5},(_,i)=>value('multiB'+(i+1)))}];
 for(const group of groups){
  const sel=document.getElementById(group.id) as HTMLSelectElement|null;
  const auto=sel?.querySelector<HTMLOptionElement>('option[value="auto"]');
  if(auto)auto.textContent='Roster default — '+managerName(effectiveManager(group.ids,'auto'));
 }
}
function installManagerUpdates(){
 const selector='#wrestlerA,#wrestlerB,#tagA1,#tagA2,#tagB1,#tagB2,select[id^="multiA"],select[id^="multiB"]';
 document.querySelectorAll(selector).forEach(el=>{
  el.addEventListener('change',updateStandaloneManagerLabels);
  el.addEventListener('sch-picker-sync',updateStandaloneManagerLabels);
 });
 updateStandaloneManagerLabels();
}
function matchInterferer(m:Match,beneficiaries:string[],targets:string[],side:'A'|'B'){
 return chooseInterferer(beneficiaries,targets,(side==='A'?m.managerA:m.managerB)||'none',m.territory,roster(),managers,officialTagTeams,managerAssignments,rosterRelations,activeFeuds());
}
function recordRingside(m:Match){
 const description=matchAttendanceText(m);
 if(description)addNotable(m,'Ringside managers',escapeHtml(description));
}
function storylineAfterMatch(m:Match){
 if(!m.officialMatch||!m.result)return;
 const finish=storyFinish(m.finishMethod||m.result,'');
 const unresolved=finish!=='clean'||!!m.interference;
 if(m.kind==='singles'){
  const a=m.a.wrestler,b=m.b.wrestler;
  const winner=m.winner===a.name?m.a:m.winner===b.name?m.b:undefined;
  const loser=winner===m.a?m.b:m.a;
  if(winner&&majorUpset(winner.startPP,loser.startPP)){
   addNotable(m,'Major upset',`${winner.wrestler.name} defeated a wrestler who began the match ${loser.startPP-winner.startPP} PP higher.`);
  }
  const feud=activeFeuds().find(f=>matchupKey(f.a,f.b)===matchupKey(a.id,b.id));
  if(unresolved&&feud){feud.heat=cap(feud.heat+1,1,10);persistFeuds();addNotable(m,'Storyline',`Active feud heat is now ${feud.heat}/10.`);}
  else if(unresolved)addNotable(m,'Storyline','Unresolved finish — a rematch may be recommended.');
 }
}

function tagTeamAvailable(t:TagTeamTemplate){ return t.territory==='both' || t.territory===currentTerritory || currentTerritory==='combined'; }
function playableTeams(territory:TerritoryId){
 const availableIds=new Set(allWrestlers.filter(w=>territory==='combined'||w.territory===territory).map(w=>w.id));
 return officialTagTeams.filter(t=>(territory==='combined'||t.territory===territory||t.territory==='both')&&t.members.every(id=>availableIds.has(id)));
}
function eligibleTagTeams(){
 return playableTeams(currentTerritory)
  .sort((a,b)=>a.name.localeCompare(b.name));
}
function officialTeamFor(ids:string[]){
 const sorted=[...ids].sort().join('|');
 return officialTagTeams.find(t => tagTeamAvailable(t) && [...t.members].sort().join('|')===sorted) || null;
}
function sideState(w:Wrestler,lvl:number):SideState{ return {wrestler:w,currentPP:levelPP(w,lvl),startPP:w.pp,startLevel:lvl,finishers:0,nearfalls:0,blood:false,controlPenalty:0}; }
function makeTeam(ids:[string,string], lvls:[number,number]):TeamState{
 const tpl=officialTeamFor(ids); const members:[SideState,SideState]=[sideState(byId(ids[0]),lvls[0]), sideState(byId(ids[1]),lvls[1])];
 const rating=tpl?.rating || 'D';
 const breakups = tpl ? (rating==='A'?3:rating==='B'?2:rating==='C'?2:1) : 1;
 const miscueRisk = tpl ? (rating==='A'?3:rating==='B'?5:rating==='C'?7:10) : 12;
 return {name:tpl?.name || `${members[0].wrestler.name} & ${members[1].wrestler.name}`, official:!!tpl, finisher:tpl?.finisher || 'Improvised Double-Team Finish', members, active:0, breakups, hotTagUsed:false, miscueRisk};
}
function syncActive(m:Match){ if(!m.tag) return; m.a=m.tag.teamA.members[m.tag.teamA.active]; m.b=m.tag.teamB.members[m.tag.teamB.active]; }
function teamOf(m:Match, s:SideState){ if(!m.tag) return null; return m.tag.teamA.members.includes(s)?m.tag.teamA:m.tag.teamB.members.includes(s)?m.tag.teamB:null; }
function partnerOf(team:TeamState){ return team.members[team.active===0?1:0]; }
function teamTemplateByName(name:string){ return officialTagTeams.find(t=>t.name===name); }
function tagLabel(team:TeamState){ const tpl=teamTemplateByName(team.name); return `${team.name}${team.official?` · official ${tpl?.rating||''}-rated team`: ' · ad hoc team'}`; }
function maybeTag(m:Match, team:TeamState, reason:string){
 if(!m.tag || m.result) return false;
 const active=team.members[team.active], partner=partnerOf(team);
 const hurt=active.currentPP < active.startPP*.42;
 const partnerFresher=partner.currentPP > active.currentPP + 35;
 const hot=!team.hotTagUsed && hurt && partnerFresher && pct() <= (team.official?42:30);
 const normal=pct() <= (team.official?15:9);
 if(hot || normal){
  if(hot){ team.hotTagUsed=true; partner.controlPenalty+=2; m.drama+=2; addNotable(m,'Hot tag',`${active.wrestler.name} made a dramatic hot tag to ${partner.wrestler.name}.`); addLog(m, `<strong>HOT TAG!</strong> ${active.wrestler.name} dives to the corner and tags ${partner.wrestler.name}. ${partner.wrestler.name} gets +2 control momentum.`, 'tag'); }
  else addLog(m, `<strong>Tag:</strong> ${active.wrestler.name} tags ${partner.wrestler.name} after ${reason}.`, 'tag');
  team.active=team.active===0?1:0; syncActive(m); return true;
 }
 return false;
}
function teamBreakup(m:Match, defender:SideState, count:number){
 const team=teamOf(m, defender); if(!team || count!==3 || team.breakups<=0) return false;
 const chance=team.official?45:28;
 if(pct()<=chance){ team.breakups--; m.drama+=3; const partner=partnerOf(team); addNotable(m,'Pin breakup',`${partner.wrestler.name} saved ${defender.wrestler.name} from a three-count for ${team.name}.`); addLog(m, `<strong>Pin breakup!</strong> ${partner.wrestler.name} storms in to save ${defender.wrestler.name}. Breakups left for ${team.name}: ${team.breakups}.`, 'tag'); return true; }
 return false;
}
function tagFinisherMove(team:TeamState):Move{ return {from:1,to:100,name:team.finisher,bonus:team.official?58:44,letter:team.official?'A':'B',pin:'auto'}; }

function territoryRankedWrestlers(t:TerritoryId){
 return allWrestlers.filter(w=>t==='combined'||w.territory===t).sort((a,b)=>b.pp-a.pp || a.rank-b.rank);
}
function wrestlerRank(w:Wrestler, territory:TerritoryId){ return territoryRankedWrestlers(territory).findIndex(x=>x.id===w.id)+1; }
function territoryRankedTeams(t:TerritoryId){
 return officialTagTeams.filter(tm=>(t==='combined'||tm.territory===t||tm.territory==='both') && typeof tm.rankingPoints==='number').sort((a,b)=>(b.rankingPoints||0)-(a.rankingPoints||0));
}
function teamRank(teamName:string, territory:TerritoryId){ const tm=teamTemplateByName(teamName); if(!tm) return 0; return territoryRankedTeams(territory).findIndex(x=>x.id===tm.id)+1; }
function pointDeltaForWin(territory:TerritoryId, kind:'singles'|'tag', winnerRank:number, loserRank:number, result:string|null){
 if(!winnerRank || !loserRank || winnerRank===loserRank) return {win:0, loss:0, reason:'same or unranked'};
 if(result==='dq' || result==='countout') return {win:10, loss:-10, reason:'count-out/DQ flat rule'};
 if(result!=='pinfall' && result!=='submission') return {win:0, loss:0, reason:'draw/no-decision'};
 const spotsAbove = winnerRank - loserRank;
 const spotsBelow = loserRank - winnerRank;
 if(kind==='tag'){
  if(territory==='wwf1985_90'){
   const win = spotsAbove>=14?15:spotsAbove>=7?10:spotsAbove>=1?5:0;
   const loss = spotsBelow>=21?-25:spotsBelow>=13?-10:spotsBelow>=1?-5:0;
   return {win, loss, reason:'WWF tag RP ranking rule'};
  }
  const win = spotsAbove>=10?15:spotsAbove>=5?10:spotsAbove>=1?5:0;
  const loss = spotsBelow>=15?-25:spotsBelow>=9?-10:spotsBelow>=1?-5:0;
  return {win, loss, reason:'Crockett tag RP ranking rule'};
 }
 if(territory==='wwf1985_90'){
  const win = spotsAbove>=30?25:spotsAbove>=20?20:spotsAbove>=9?15:spotsAbove>=1?10:0;
  const loss = spotsBelow>=30?-20:spotsBelow>=20?-15:spotsBelow>=9?-10:spotsBelow>=1?-5:0;
  return {win, loss, reason:'WWF singles PP ranking rule'};
 }
 const win = spotsAbove>=15?25:spotsAbove>=10?20:spotsAbove>=5?15:spotsAbove>=1?10:0;
 const loss = spotsBelow>=15?-20:spotsBelow>=10?-15:spotsBelow>=5?-10:spotsBelow>=1?-5:0;
 return {win, loss, reason:'Crockett singles PP ranking rule'};
}
function applyOfficialRankingChange(m:Match){
 if(!m.officialMatch || m.pointsApplied || !m.result || m.result==='draw') return '';
 m.pointsApplied=true;
 if(!m.winner) return '';
 if(m.kind==='tag' && m.tag){
  const winTeam = m.winner===m.tag.teamA.name?m.tag.teamA:m.winner===m.tag.teamB.name?m.tag.teamB:null;
  const loseTeam = winTeam ? (winTeam===m.tag.teamA?m.tag.teamB:m.tag.teamA) : null;
  const winTpl = winTeam ? teamTemplateByName(winTeam.name) : null;
  const loseTpl = loseTeam ? teamTemplateByName(loseTeam.name) : null;
  if(!winTpl || !loseTpl || typeof winTpl.rankingPoints!=='number' || typeof loseTpl.rankingPoints!=='number') return 'Official match: no RP change because one or both teams are unranked/ad hoc.';
  const wr=teamRank(winTeam!.name,m.territory), lr=teamRank(loseTeam!.name,m.territory);
  const delta=pointDeltaForWin(m.territory,'tag',wr,lr,m.result);
  if(delta.win===0 && delta.loss===0) return 'Official match: no RP change under the ranking rules.';
  const beforeW=winTpl.rankingPoints||0, beforeL=loseTpl.rankingPoints||0;
  setTeamRP(winTpl,beforeW+delta.win); setTeamRP(loseTpl,beforeL+delta.loss);
  return `Official ranking update: ${winTpl.name} ${beforeW}→${winTpl.rankingPoints} RP (${delta.win>=0?'+':''}${delta.win}); ${loseTpl.name} ${beforeL}→${loseTpl.rankingPoints} RP (${delta.loss}).`;
 }
 const winner = m.winner===m.a.wrestler.name?m.a.wrestler:m.winner===m.b.wrestler.name?m.b.wrestler:null;
 const loser = winner ? (winner.id===m.a.wrestler.id?m.b.wrestler:m.a.wrestler) : null;
 if(!winner || !loser) return '';
 const wr=wrestlerRank(winner,m.territory), lr=wrestlerRank(loser,m.territory);
 const delta=pointDeltaForWin(m.territory,'singles',wr,lr,m.result);
 if(delta.win===0 && delta.loss===0) return 'Official match: no PP change under the ranking rules.';
 const beforeW=winner.pp, beforeL=loser.pp;
 setWrestlerPP(winner,beforeW+delta.win); setWrestlerPP(loser,beforeL+delta.loss);
 return `Official ranking update: ${winner.name} ${beforeW}→${winner.pp} PP (${delta.win>=0?'+':''}${delta.win}); ${loser.name} ${beforeL}→${loser.pp} PP (${delta.loss}).`;
}
function resetStoredPoints(){ localStorage.removeItem(STORAGE_KEY); location.reload(); }

let currentTerritory:TerritoryId = (localStorage.getItem('scSelectedTerritory') as TerritoryId) || 'wwf1985_90';
let currentScreen:'home'|'engine' = (localStorage.getItem('scCurrentScreen') as 'home'|'engine') || 'home';
type AppView = 'dashboard'|'newMatch'|'cardBuilder'|'bookingAdvisor'|'rosterView'|'rankings'|'feuds'|'completedShows';
type SetupType = 'none'|'singles'|'tag'|'sixManTag'|'eightManTag'|'battleRoyal'|'royalRumble'|'survivorSeries'|'survivorSeries4'|'survivorSeries5'|'tagBattleRoyal'|'bunkhouseBattleRoyal'|'warGames';
let currentView:AppView = (localStorage.getItem('scCurrentView') as AppView) || 'dashboard';
let setupType:SetupType = 'none';
let currentMatch:Match|null = null;
let eventCard:EventCard = createDefaultEventCard('wwf1985_90');
let openCardMatchId:number|null = null;

const UNIVERSE_SAVE_KEY = 'scPersistentUniverse_v1';
const EVENT_CARD_KEY = 'scEventCard_v1';
const EVENT_CARDS_KEY = 'scEventCardsByTerritory_v1';
const COMPLETED_SHOWS_KEY = 'scCompletedShows_v1';
let completedShows:CompletedShow[]=[];
let archiveLoadFailed=false;
let selectedArchiveId:string|null=null;

function loadCompletedShows(){
 try {
  completedShows=parseCompletedShows(JSON.parse(localStorage.getItem(COMPLETED_SHOWS_KEY)||'[]'));
  archiveLoadFailed=false;
 } catch(err){
  archiveLoadFailed=true;
  console.warn('Could not read completed shows archive',err);
 }
}
function isCardArchived(card:EventCard){
 return !!card.showId && completedShows.some(show=>show.id===card.showId&&show.card.territory===card.territory);
}
function archiveCompletedCard(card:EventCard){
 if(!isCompletedCard(card)) return false;
 ensureShowId(card);
 if(archiveLoadFailed) return false;
 if(isCardArchived(card)) return true;
 const show=snapshotCompletedShow(card);
 if(!show) return false;
 const next=[show,...completedShows];
 try {
  // Do not report success or discard the current card until its full snapshot was written.
  localStorage.setItem(COMPLETED_SHOWS_KEY,JSON.stringify(next));
  completedShows=next;
  return true;
 } catch(err){
  console.warn('Could not save completed show',err);
  return false;
 }
}
function restoreCompletedShows(shows:CompletedShow[]){
 localStorage.setItem(COMPLETED_SHOWS_KEY,JSON.stringify(shows));
 completedShows=shows;
 archiveLoadFailed=false;
 selectedArchiveId=null;
}
loadCompletedShows();

type TerritoryCardMap = Partial<Record<TerritoryId, EventCard>>;

type UniverseBackup = {
 version: number;
 savedAt: string;
 currentTerritory: TerritoryId;
 currentScreen: 'home'|'engine';
 currentView: AppView;
 eventCard: EventCard;
 eventCards?: TerritoryCardMap;
 completedShows?:CompletedShow[];
 rosterRelations: RosterRelations;
 managerAssignments?:ManagerAssignments;
 feuds: Feud[];
 recentMatchups: string[];
 matchHistory: MatchHistoryEntry[];
 storedPoints: typeof storedPoints;
};

function normalizeEventCardForTerritory(card: EventCard | undefined, territory: TerritoryId): EventCard {
 const fallback = createDefaultEventCard(territory);
 const normalized = card ? { ...fallback, ...card } : fallback;
 normalized.territory = territory;
 normalized.matches = Array.isArray(normalized.matches) ? normalized.matches : [];
 normalized.history = Array.isArray(normalized.history) ? normalized.history : [];
 const activeRoster=allWrestlers.filter(w=>territory==='combined'||w.territory===territory);
 const activeIds=new Set(activeRoster.map(w=>w.id));
 normalized.matches=normalized.matches.map(m=>{
  if(m.result) return {...m,draft:false};
  const copy={...m};
  // Older singles saves sometimes stored display names instead of roster IDs.
  if(copy.type==='singles'){
   const normalize=(v?:string)=>!v||isConditionalRef(v)||activeIds.has(v)?v:activeRoster.find(w=>w.name.toLowerCase()===v.toLowerCase())?.id||v;
   copy.a=normalize(copy.a||copy.teamA?.[0]); copy.b=normalize(copy.b||copy.teamB?.[0]);
   copy.teamA=copy.a?[copy.a]:[]; copy.teamB=copy.b?[copy.b]:[];
  }
  return copy;
 });
 // Repeat until dependent placeholders are also drafts, even for unusual old card orders.
 let changed=true;
 while(changed){
  changed=false;
  for(const m of normalized.matches){
   if(!m.result && !m.draft && cardMatchBookingError(m,normalized.matches,activeIds)){
    m.draft=true; changed=true;
   }
  }
 }
 if(normalized.matches.some(m=>m.draft && !m.result) && (normalized.status==='booked'||normalized.status==='complete')) normalized.status='building';
 ensureShowId(normalized);
 return normalized;
}

function readTerritoryCards(): TerritoryCardMap {
 try {
  return JSON.parse(localStorage.getItem(EVENT_CARDS_KEY) || '{}') as TerritoryCardMap;
 } catch {
  return {};
 }
}

function writeTerritoryCards(cards: TerritoryCardMap){
 try { localStorage.setItem(EVENT_CARDS_KEY, JSON.stringify(cards)); } catch {}
}

function saveEventCardForTerritory(territory: TerritoryId = currentTerritory, card: EventCard = eventCard){
 const cards = readTerritoryCards();
 ensureShowId(card);
 cards[territory] = normalizeEventCardForTerritory(card, territory);
 writeTerritoryCards(cards);
}

function loadEventCardForTerritory(territory: TerritoryId): EventCard {
 const cards = readTerritoryCards();
 return normalizeEventCardForTerritory(cards[territory], territory);
}

function ensureActiveEventCard(){
 if(eventCard.territory !== currentTerritory){
  eventCard = loadEventCardForTerritory(currentTerritory);
 }
}

function saveEventCard(){
 try {
  eventCard.territory = currentTerritory;
  saveEventCardForTerritory(currentTerritory, eventCard);
  localStorage.setItem(EVENT_CARD_KEY, JSON.stringify(eventCard));
 } catch {}
}

function hydrateSavedUniverse(){
 try {
  const savedCard = localStorage.getItem(EVENT_CARD_KEY);
  if(savedCard){
   const legacyCard = JSON.parse(savedCard) as EventCard;
   const legacyTerritory = legacyCard.territory || currentTerritory;
   const cards = readTerritoryCards();
   if(!cards[legacyTerritory]){
    cards[legacyTerritory] = normalizeEventCardForTerritory(legacyCard, legacyTerritory);
    writeTerritoryCards(cards);
   }
  }

  const raw = localStorage.getItem(UNIVERSE_SAVE_KEY);
  if(!raw){ eventCard = loadEventCardForTerritory(currentTerritory); return; }
  const data = JSON.parse(raw) as Partial<UniverseBackup>;

  if(data.currentTerritory) currentTerritory = data.currentTerritory;
  if(data.currentScreen) currentScreen = data.currentScreen;
  if(data.currentView) currentView = data.currentView;
  if(data.eventCards) writeTerritoryCards({...data.eventCards,...readTerritoryCards()});
  if(data.eventCard){
   const cardTerritory = data.eventCard.territory || currentTerritory;
   const cards = readTerritoryCards();
   if(!cards[cardTerritory]){
    cards[cardTerritory] = normalizeEventCardForTerritory(data.eventCard, cardTerritory);
    writeTerritoryCards(cards);
   }
  }
  eventCard = loadEventCardForTerritory(currentTerritory);
  if(data.rosterRelations) rosterRelations = data.rosterRelations;
  if(data.managerAssignments) managerAssignments=data.managerAssignments;
  if(data.feuds) feuds = data.feuds;
  if(data.recentMatchups) recentMatchups = data.recentMatchups;
  if(data.matchHistory) matchHistory = data.matchHistory;
  if(data.storedPoints?.wrestlers) {
    storedPoints.wrestlers = data.storedPoints.wrestlers || {};
    storedPoints.teams = data.storedPoints.teams || {};
    allWrestlers.forEach(w=>{ if(typeof storedPoints.wrestlers[w.id]==='number') w.pp=storedPoints.wrestlers[w.id]; });
  }
 } catch(err) {
  console.warn('Could not hydrate saved universe', err);
 }
}

function universeSnapshot(includeArchives=false): UniverseBackup {
 return {
  version: 1,
  savedAt: new Date().toISOString(),
  currentTerritory,
  currentScreen,
  currentView,
  eventCard,
  eventCards: readTerritoryCards(),
  ...(includeArchives?{completedShows}:{}),
  rosterRelations,
  managerAssignments,
  feuds,
  recentMatchups,
  matchHistory,
  storedPoints
 };
}

function saveUniverseState(){
 try {
  saveEventCard();
  if(isCompletedCard(eventCard)) archiveCompletedCard(eventCard);
  localStorage.setItem(UNIVERSE_SAVE_KEY, JSON.stringify(universeSnapshot()));
  localStorage.setItem('scSelectedTerritory', currentTerritory);
  localStorage.setItem('scCurrentScreen', currentScreen);
  localStorage.setItem('scCurrentView', currentView);
  persistMatchHistory();
  persistRelations();
  persistFeuds();
  persistMatchups();
  persistPoints();
 } catch(err) {
  console.warn('Could not save universe state', err);
 }
}

function exportUniverseBackup(){
 saveUniverseState();
 if(archiveLoadFailed){ alert('The completed shows archive could not be read. Exporting current universe data without archived shows.'); }
 const data = JSON.stringify(universeSnapshot(!archiveLoadFailed), null, 2);
 const blob = new Blob([data], {type:'application/json'});
 const url = URL.createObjectURL(blob);
 const a = document.createElement('a');
 a.href = url;
 const stamp = new Date().toISOString().slice(0,10);
 a.download = `squared-circle-universe-${stamp}.json`;
 document.body.appendChild(a);
 a.click();
 a.remove();
 URL.revokeObjectURL(url);
}

function importUniverseBackup(file: File){
 const reader = new FileReader();
 reader.onload = () => {
  try {
   const data = JSON.parse(String(reader.result)) as Partial<UniverseBackup>;
   const importedArchive=data.completedShows===undefined?undefined:parseCompletedShows(data.completedShows);
   if(importedArchive!==undefined){
    if((completedShows.length||archiveLoadFailed) && !confirm('Restore the completed-show archive from this backup? This replaces the current archive. Export your current backup first if you want to keep it.')) return;
    restoreCompletedShows(importedArchive);
   }
   selectedArchiveId=null;
   if(data.currentTerritory) currentTerritory = data.currentTerritory;
   if(data.currentScreen) currentScreen = data.currentScreen;
   if(data.currentView) currentView = data.currentView;
   if(data.eventCards) writeTerritoryCards(data.eventCards);
   if(data.eventCard){
    const cardTerritory = data.eventCard.territory || currentTerritory;
    saveEventCardForTerritory(cardTerritory, data.eventCard);
   }
   eventCard = loadEventCardForTerritory(currentTerritory);
   if(data.rosterRelations) rosterRelations = data.rosterRelations;
   if(data.managerAssignments) managerAssignments=data.managerAssignments;
   if(data.feuds) feuds = data.feuds;
   if(data.recentMatchups) recentMatchups = data.recentMatchups;
   if(data.matchHistory) matchHistory = data.matchHistory;
   if(data.storedPoints?.wrestlers) {
    storedPoints.wrestlers = data.storedPoints.wrestlers || {};
    storedPoints.teams = data.storedPoints.teams || {};
    allWrestlers.forEach(w=>{ if(typeof storedPoints.wrestlers[w.id]==='number') w.pp=storedPoints.wrestlers[w.id]; });
   }
   saveUniverseState();
   alert(importedArchive===undefined?'Squared Circle universe backup imported. Existing completed-show history was kept.':'Squared Circle universe backup and completed shows imported.');
   render();
  } catch(err) {
   alert('Could not import this backup file.');
   console.error(err);
  }
 };
 reader.readAsText(file);
}

function resetUniverseSave(){
 const ok = confirm('Reset all saved Squared Circle universe data on this device? This cannot be undone unless you exported a backup.');
 if(!ok) return;
 [UNIVERSE_SAVE_KEY, EVENT_CARD_KEY, EVENT_CARDS_KEY, COMPLETED_SHOWS_KEY, REL_KEY, HISTORY_KEY, FEUD_KEY, MATCHUP_KEY, STORAGE_KEY, 'scSelectedTerritory', 'scCurrentScreen', 'scCurrentView'].forEach(k=>localStorage.removeItem(k));
 location.reload();
}

function renderSavePanel(){
 const savedRaw = localStorage.getItem(UNIVERSE_SAVE_KEY);
 let savedText = 'No universe autosave yet.';
 try {
  if(savedRaw) {
   const data = JSON.parse(savedRaw) as Partial<UniverseBackup>;
   savedText = data.savedAt ? `Last autosave: ${new Date(data.savedAt).toLocaleString()}` : 'Universe autosave found.';
  }
 } catch {}
 return `<div class="card savePanel"><h2>Offline Save / Backup</h2><p>Your universe is saved locally on this iPad/browser using local storage. Use Export Backup before big changes or before clearing Safari data.</p><div class="saveActions"><button class="primary" id="manualSaveUniverse">Save Now</button><button id="exportUniverse">Export Backup</button><label class="importLabel">Import Backup<input id="importUniverseFile" type="file" accept="application/json" hidden></label><button class="danger" id="resetUniverseSave">Reset Saved Data</button></div><p class="tiny">${savedText}</p></div>`;
}

hydrateSavedUniverse();
// Always begin a fresh session at the universe selector, after restoring saved data.
currentScreen='home';
currentView='dashboard';
// Recover any still-present completed card from an earlier release, in each territory.
for(const [territory,saved] of Object.entries(readTerritoryCards())){
 if(saved && isCompletedCard(saved)){
  const normalized=normalizeEventCardForTerritory(saved,territory as TerritoryId);
  archiveCompletedCard(normalized);
  saveEventCardForTerritory(territory as TerritoryId,normalized);
  if(eventCard.territory===normalized.territory && isCompletedCard(eventCard)) eventCard=normalized;
 }
}
if(isCompletedCard(eventCard)) archiveCompletedCard(eventCard);
window.addEventListener('beforeunload', saveUniverseState);
setInterval(saveUniverseState, 15000);


function roster(){ return allWrestlers.filter(w => currentTerritory==='combined' || w.territory===currentTerritory); }
function byId(id:string){ return allWrestlers.find(w=>w.id===id)!; }
function levelPP(w:Wrestler, lvl:number){ const mult = [1,.8,.6,.4,.2,0][lvl] ?? 1; return Math.round(w.pp*mult); }
function defensiveLevel(s:SideState){ if(s.currentPP<=-100) return '-100'; if(s.currentPP<=-50) return '-50'; if(s.currentPP<=0) return '5'; const pct=s.currentPP/s.startPP; if(pct<=.2)return '4'; if(pct<=.4)return '3'; if(pct<=.6)return '2'; if(pct<=.8)return '1'; return '0'; }
function getMove(w:Wrestler){ const r=pct(); return w.moves.find(m=>r>=m.from&&r<=m.to) || w.moves[w.moves.length-1]; }
function addLog(m:Match, html:string, cls=''){ m.logs.unshift({html,cls}); }
function addNotable(m:Match, category:string, text:string){
 if(!m.notables) m.notables=[];
 if(!m.notables.some(n=>n.category===category && n.text===text)) m.notables.push({category,text});
}
function renderNotableEvents(m:Match){
 if(!m.notables || !m.notables.length) return `<div class="notableEvents quiet"><strong>NOTABLE EVENTS:</strong><br>No major chaos or unusual incidents were logged.</div>`;
 const items=m.notables.map(n=>`<li><span>${n.category}:</span> ${n.text}</li>`).join('');
 return `<div class="notableEvents"><strong>NOTABLE EVENTS:</strong><ul>${items}</ul></div>`;
}

const matchRules:MatchRule[] = ['Standard','No DQ','Steel Cage','Two out of Three Falls','Survivor Series Elimination','WarGames','Bunkhouse Rules'];
function ruleOptions(selected:MatchRule='Standard'){
 return matchRules.map(r=>`<option value="${r}" ${selected===r?'selected':''}>${r}</option>`).join('');
}
function selectedMatchRule(){
 return ((document.getElementById('matchRule') as HTMLSelectElement | null)?.value as MatchRule) || 'Standard';
}
function selectedSimMode(){
 return ((document.getElementById('simMode') as HTMLSelectElement | null)?.value as SimMode) || 'full';
}

function pickRandomUniqueWrestlers(count:number){
 const pool=[...roster()];
 for(let i=pool.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [pool[i],pool[j]]=[pool[j],pool[i]]; }
 return pool.slice(0,count);
}
function setSelectValue(id:string, value:string){
 const el=document.getElementById(id) as HTMLSelectElement | null;
 if(el){
  el.value=value;
  el.dispatchEvent(new Event('sch-picker-sync'));
 }
}
function setExhibitionStatus(){ setSelectValue('matchStatus','exhibition'); }
function randomizeSinglesExhibition(){
 const picks=pickRandomUniqueWrestlers(2);
 if(picks.length<2) return;
 setSelectValue('wrestlerA',picks[0].id);
 setSelectValue('wrestlerB',picks[1].id);
 setSelectValue('managerA','auto');
 setSelectValue('managerB','auto');
 setExhibitionStatus();
}
function randomizeTagExhibition(){
 const picks=pickRandomUniqueWrestlers(4);
 if(picks.length<4) return;
 setSelectValue('tagTeamA','manual');
 setSelectValue('tagTeamB','manual');
 setSelectValue('tagA1',picks[0].id);
 setSelectValue('tagA2',picks[1].id);
 setSelectValue('tagB1',picks[2].id);
 setSelectValue('tagB2',picks[3].id);
 setSelectValue('tagManagerA','auto');
 setSelectValue('tagManagerB','auto');
 setExhibitionStatus();
}
function randomizeMultiManExhibition(){
 let count = 3;

 if(
  setupType==='eightManTag' ||
  setupType==='warGames' ||
  setupType==='survivorSeries4' ||
  setupType==='survivorSeries'
 ) count = 4;

 if(setupType==='survivorSeries5') count = 5;
 const picks=pickRandomUniqueWrestlers(count*2);
 if(picks.length<count*2) return;
 for(let i=0;i<count;i++) setSelectValue(`multiA${i+1}`,picks[i].id);
 for(let i=0;i<count;i++) setSelectValue(`multiB${i+1}`,picks[count+i].id);
 setExhibitionStatus();
}
function resultMethodFor(winner:Wrestler, loser:Wrestler, rule:MatchRule, kind:'singles'|'tag',hasInterferer=false){
 const enhancement=winner.pp-loser.pp>=350&&loser.pp<=250;
 let method=quickFinish(winner,loser,rule,hasInterferer,pct(),enhancement);
 const preferred=winner.moves.slice().reverse().find(m=>m.pin==='auto'||m.letter==='A'||m.letter==='B');
 if(method==='pinfall'&&preferred&&submissionMove(preferred.name))method='submission';
 return method==='submission'&&!winner.moves.some(m=>submissionMove(m.name))?'pinfall':method;
}

function finishingMoveFor(w:Wrestler, method:string){
 if(method==='submission'){
  const sub = w.moves.slice().reverse().find(m=>submissionMove(m.name));
  if(sub) return sub.name;
 }
 const candidates=w.moves.filter(m=>!submissionMove(m.name));
 const fin = candidates.slice().reverse().find(m=>m.pin==='auto' || m.letter==='A' || m.letter==='B');
 return fin?.name || candidates[candidates.length-1]?.name || 'a finishing move';
}

function quickResultNarrative(winner:string, loser:string, method:string, rule:MatchRule, finishMove?:string, actor?:Match["interference"]){
 if(method==='doubleDQ') return `${winner} and ${loser} fought to a double disqualification after an uncontrolled brawl`;
 if(method==='escape') return `${winner} defeated ${loser} by escaping the cage`;
 if(method==='cheating') return `${winner} defeated ${loser} by pinfall after using illegal leverage`;
 if(method==='interference') return `${winner} defeated ${loser} after interference by ${actor?.name||'an unidentified outsider'}`;
 if(method==='dq') return `${winner} defeated ${loser} by disqualification`;
 if(method==='countout') return `${winner} defeated ${loser} by count-out`;
 if(method==='submission') return `${winner} defeated ${loser} by submission${finishMove?` with ${finishMove}`:''}`;
 return `${winner} defeated ${loser} by pinfall${finishMove?` with ${finishMove}`:''}`;
}
function generateQuickNotables(m:Match, winnerName:string, loserName:string, method:string, rule:MatchRule){
 if(method==='doubleDQ')addNotable(m,'Chaotic finish','Both sides were disqualified after a brawl. Neither side won.');
 if(method==='interference'&&m.interference) addNotable(m,'Interference',`${m.interference.name} (${m.interference.reason}) distracted the referee, helping ${winnerName} defeat ${loserName}.`);
 if(method==='cheating') addNotable(m,'Cheating finish',`${winnerName} stole the fall with illegal leverage while the referee was out of position.`);
 if(method==='dq') addNotable(m,'Disqualification',`The match ended on a referee decision instead of a clean finish.`);
 if(method==='countout') addNotable(m,'Ringside chaos',`${loserName} could not beat the referee's count after the action spilled outside.`);
 if(rule==='No DQ' || rule==='WarGames' || rule==='Bunkhouse Rules') addNotable(m,'No DQ chaos',`The ${rule} rules allowed extra brawling and weapon-style chaos.`);
 if(rule==='Steel Cage') addNotable(m,'Cage drama',`The cage changed the pacing and created a more dramatic finish path.`);
 if(pct()<=18) addNotable(m,'Near fall',`${loserName} survived one major scare before the final finish.`);

}
function quickMatchRating(a:Wrestler,b:Wrestler, upset:boolean, rule:MatchRule, method:string){
 let rating=1.5 + Math.min(1.25, Math.abs(qprValue(a.qpr)-qprValue(b.qpr))*0.15) + (upset?0.55:0);
 if(['Steel Cage','Two out of Three Falls','Survivor Series Elimination','WarGames','Bunkhouse Rules'].includes(rule)) rating+=0.45;
 if(method==='interference'||method==='cheating') rating+=0.2;
 return Math.round(cap(rating,.75,4.75)*4)/4;
}
function runQuickSinglesFromSelections(){
 const a=byId((document.getElementById('wrestlerA') as HTMLSelectElement).value), b=byId((document.getElementById('wrestlerB') as HTMLSelectElement).value);
 const rule=selectedMatchRule(), official=selectedMatchStatus();
 if(a.id===b.id){alert('Choose two different wrestlers.');return;}
 currentMatch = buildQuickSinglesMatch(a,b,rule,official,contextFor(formAttendance([a.id],[b.id])));
 render();
}
function buildQuickSinglesMatch(a:Wrestler,b:Wrestler,rule:MatchRule,official:boolean,context:MatchContext=contextFor(attendanceFor([a.id],[b.id]))){
 const av=qprValue(a.qpr)+(a.pp/250), bv=qprValue(b.qpr)+(b.pp/250);
 const chanceA=cap(50 + (av-bv)*7, 8, 92);
 const aWins=pct()<=chanceA;
 const winner=aWins?a:b, loser=aWins?b:a;
 const upset=(winner.pp<loser.pp && Math.abs(winner.pp-loser.pp)>80);
 const actor=chooseInterferer([winner.id],[loser.id],(aWins?context.managerA:context.managerB)||'none',currentTerritory,roster(),managers,officialTagTeams,managerAssignments,rosterRelations,activeFeuds());
 const method=resultMethodFor(winner,loser,rule,'singles',!!actor);
 const finishMove=finishingMoveFor(winner, method);
 const resultType = method==='doubleDQ'?'draw':method==='dq'?'dq':method==='countout'?'countout':method==='submission'?'submission':'pinfall';
 const moves=cap(Math.round((d(10)+d(10)+6) * (rule==='Two out of Three Falls'?1.8:rule==='Steel Cage'?1.35:1)), 6, 90);
 const m:Match={...context,kind:'singles',simMode:'quick',rule,territory:currentTerritory,officialMatch:official,pinMode:'standard',timeLimit:30,moveLimit:moveLimitFromMinutes(30),movesUsed:moves,result:resultType,winner:resultType==='draw'?undefined:winner.name,logs:[],notables:[],controlSwings:d(8),drama:upset?4:2,goat:false,a:sideState(a,0),b:sideState(b,0)};
 m.rating=quickMatchRating(a,b,upset,rule,method);
 m.lastFinishMove=finishMove; m.finishMethod=method;
 if(method==='interference')m.interference=actor;
 generateQuickNotables(m,winner.name,loser.name,method,rule);
 recordRingside(m);storylineAfterMatch(m);
 recordMatchup(a.id,b.id);
 const rankingUpdate=applyOfficialRankingChange(m);
 const narrative=quickResultNarrative(winner.name,loser.name,method,rule,finishMove,m.interference);
 saveMatchHistoryFromMatch(m,`${narrative}. Time ${fmtTime(moves)}.`);
 addLog(m, `<strong>QUICK MATCH RESULT:</strong> ${narrative}. Time ${fmtTime(moves)}.<br><span class="rating">${stars(m.rating)} ${m.rating.toFixed(2)}★</span>${rankingUpdate?`<br><span class="rankingUpdate">${rankingUpdate}</span>`:''}<br>${renderNotableEvents(m)}`, 'result');
 return m;
}
function runQuickTagFromSelections(){
 const ids:[string,string,string,string]=[
  (document.getElementById('tagA1') as HTMLSelectElement).value, (document.getElementById('tagA2') as HTMLSelectElement).value,
  (document.getElementById('tagB1') as HTMLSelectElement).value, (document.getElementById('tagB2') as HTMLSelectElement).value
 ];
 if(new Set(ids).size<4){ alert('Please choose four different wrestlers for a tag match.'); return; }
 currentMatch = buildQuickTagMatch(ids, selectedMatchRule(), selectedMatchStatus(),contextFor(formAttendance(ids.slice(0,2),ids.slice(2),'tag')));
 render();
}
function buildQuickTagMatch(ids:[string,string,string,string], rule:MatchRule, official:boolean,context:MatchContext=contextFor(attendanceFor(ids.slice(0,2),ids.slice(2)))){
 const teamA=makeTeam([ids[0],ids[1]],[0,0]); const teamB=makeTeam([ids[2],ids[3]],[0,0]);
 const scoreA=teamA.members.reduce((s,x)=>s+qprValue(x.wrestler.qpr)+x.wrestler.pp/300,0)+(teamA.official?1.2:0);
 const scoreB=teamB.members.reduce((s,x)=>s+qprValue(x.wrestler.qpr)+x.wrestler.pp/300,0)+(teamB.official?1.2:0);
 const chanceA=cap(50+(scoreA-scoreB)*5,10,90); const aWins=pct()<=chanceA;
 const winTeam=aWins?teamA:teamB, loseTeam=aWins?teamB:teamA;
 const winner=winTeam.name, loser=loseTeam.name;
 const legalWinner=winTeam.members[d(2)-1].wrestler, legalLoser=loseTeam.members[d(2)-1].wrestler;
 const actor=chooseInterferer(winTeam.members.map(s=>s.wrestler.id),loseTeam.members.map(s=>s.wrestler.id),(aWins?context.managerA:context.managerB)||'none',currentTerritory,roster(),managers,officialTagTeams,managerAssignments,rosterRelations,activeFeuds());
 let method=resultMethodFor(legalWinner,legalLoser,rule,'tag',!!actor);
 if(method==='pinfall'&&winTeam.official&&submissionMove(winTeam.finisher))method='submission';
 const finishMove=winTeam.official&&(method==='pinfall'||(method==='submission'&&submissionMove(winTeam.finisher))) ? winTeam.finisher : finishingMoveFor(legalWinner, method);
 const resultType = method==='doubleDQ'?'draw':method==='dq'?'dq':method==='countout'?'countout':method==='submission'?'submission':'pinfall';
 const moves=cap(Math.round((d(10)+d(10)+9) * (rule==='Two out of Three Falls'?1.8:rule==='Steel Cage'?1.35:1)), 8, 95);
 const m:Match={...context,kind:'tag',simMode:'quick',rule,territory:currentTerritory,officialMatch:official,pinMode:'standard',timeLimit:30,moveLimit:moveLimitFromMinutes(30),movesUsed:moves,result:resultType,winner:resultType==='draw'?undefined:winner,logs:[],notables:[],controlSwings:d(10),drama:3,goat:false,a:teamA.members[0],b:teamB.members[0],tag:{teamA,teamB}};
 m.rating=quickMatchRating(legalWinner,legalLoser,false,rule,method)+(winTeam.official?0.25:0);
 m.lastFinishMove=finishMove;m.finishMethod=method;
 if(method==='interference')m.interference=actor;
 generateQuickNotables(m,winner,loser,method,rule);
 recordRingside(m);
 if(resultType!=='draw'&&winTeam.official && pct()<=45) addNotable(m,'Teamwork',`${winner} used established-team chemistry to control the key stretch.`);
 if(resultType!=='draw'&&!winTeam.official && pct()<=22) addNotable(m,'Ad hoc chemistry',`${winner} survived a shaky-team moment during the match.`);
 recordMatchup(teamA.name,teamB.name);
 const rankingUpdate=applyOfficialRankingChange(m);
 const narrative=quickResultNarrative(winner,loser,method,rule,finishMove,m.interference)+(resultType==='draw'?'':` when ${legalWinner.name} beat ${legalLoser.name}`);
 saveMatchHistoryFromMatch(m,`${narrative}. Time ${fmtTime(moves)}.`);
 addLog(m, `<strong>QUICK TAG RESULT:</strong> ${narrative}. Time ${fmtTime(moves)}.<br><span class="rating">${stars(m.rating||2)} ${(m.rating||2).toFixed(2)}★</span>${rankingUpdate?`<br><span class="rankingUpdate">${rankingUpdate}</span>`:''}<br>${renderNotableEvents(m)}`, 'result');
 return m;
}
function rollPin(m:Match, attacker:SideState, defender:SideState, move:Move, reason:string){
 const letter = move.letter || 'D'; const lev = defensiveLevel(defender); const need = pinCharts[m.pinMode][letter][lev]; const rolls:[number,number,number]=[pct(),pct(),pct()];
 let count = rolls[0]>=need[0] ? 1 : 0; if(count&&rolls[1]>=need[1]) count=2; if(count===2 && rolls[2]>=need[2]) count=3;
 const near = count===2 || (count===1 && rolls[1] > Math.max(1,need[1]-10)); if(near){ attacker.nearfalls++; m.drama+=2; }
 m.movesUsed++;
 addLog(m, `<strong>Pin/submission attempt</strong> after ${reason}: ${attacker.wrestler.name} used <em>${move.name}</em> (${letter}, defensive level ${lev}). Needs ${need.join('/')}, rolls ${rolls.join('/')}. ${count===3?(submissionMove(move.name)?'SUBMISSION!':'THREE COUNT!'):count===2?'Near fall!':'No finish.'}`, 'pin');
 if(count===3){
  if(teamBreakup(m, defender, count)){ render(); return; }
  const atkTeam=teamOf(m, attacker);
  m.result=submissionMove(move.name)?'submission':'pinfall'; m.winner=atkTeam?atkTeam.name:attacker.wrestler.name;
  m.lastFinishMove = move.name;
  finalizeMatch(m, `${m.winner} wins by ${m.result} when ${attacker.wrestler.name} defeats ${defender.wrestler.name} with ${move.name}.`);
 }
}
function raffle(m:Match){
 const roll=pct(); m.movesUsed++;
 if(roll<=2){
  if(m.rule==='Steel Cage'){
   addNotable(m,'Cage drama','The match broke down into a brawl inside the cage, but neither wrestler can be counted out.');
   addLog(m,'<strong>Wrestling Raffle:</strong> A brawl erupts inside the cage; the match continues.','raffle');
   m.drama+=2;return;
  }
  addNotable(m,'Chaotic finish','The match broke down into a double count-out brawl.'); m.result='draw'; m.finishMethod='doubleCountout'; finalizeMatch(m,'Double count-out after the match breaks down.'); return; }
 if(roll<=6){ const target = m.a.currentPP<m.b.currentPP?m.a:m.b; const dmg=d(6)+35; target.currentPP-=dmg; target.blood=true; target.controlPenalty-=1; m.drama+=3; addNotable(m,'Blood',`${target.wrestler.name} was busted open on the ring post.`); addLog(m, `<strong>Wrestling Raffle:</strong> ${target.wrestler.name} is busted open on the post. Damage ${dmg}. Control penalty now ${target.controlPenalty}.`, 'raffle'); return; }
 if(roll<=12){ addLog(m, `<strong>Wrestling Raffle:</strong> furious flurry — next exchange gets extra violence. Roll ${roll}.`, 'raffle'); m.drama++; return; }
 if(roll===13){ const leader=m.a.currentPP>=m.b.currentPP?m.a:m.b, other=leader===m.a?m.b:m.a; const move=leader.wrestler.moves.find(x=>x.pin==='auto') || leader.wrestler.moves[leader.wrestler.moves.length-1]; const dmg=d(6)+move.bonus; other.currentPP-=dmg; leader.finishers++; m.drama+=4; addNotable(m,'Lucky 13 gamble',`${leader.wrestler.name} took the risky Lucky 13 finish opportunity and hit ${move.name}.`); addLog(m, `<strong>Lucky 13!</strong> ${leader.wrestler.name} risks it and hits ${move.name}. Damage ${dmg}.`, 'raffle'); rollPin(m,leader,other,move,'Lucky 13 raffle'); return; }
 if(roll<=18){
  const heel=m.a.wrestler.qpr.includes('Heel')?m.a:m.b.wrestler.qpr.includes('Heel')?m.b:null;
  const face=heel?(heel===m.a?m.b:m.a):null;
  if(heel&&face){
   const side=heel===m.a?'A':'B';
   const heelTeam=teamOf(m,heel),faceTeam=teamOf(m,face);
   const beneficiaries=heelTeam?heelTeam.members.map(x=>x.wrestler.id):[heel.wrestler.id];
   const targets=faceTeam?faceTeam.members.map(x=>x.wrestler.id):[face.wrestler.id];
   const actor=matchInterferer(m,beneficiaries,targets,side);
   if(m.rule==='No DQ'||m.rule==='Bunkhouse Rules'||m.rule==='WarGames'||m.rule==='Steel Cage'){
    // The raffle can still introduce illegal tactics, but these stipulations cannot end by DQ.
    const description=actor?`${actor.name} (${actor.reason}) intervened for ${heel.wrestler.name}.`:`${heel.wrestler.name} used normally illegal tactics.`;
    if(actor)m.interference=actor;
    addNotable(m,actor?'Outside help':'No DQ chaos',description+` The ${m.rule} match continues.`);
    addLog(m,`<strong>Wrestling Raffle:</strong> ${escapeHtml(description)} No disqualification under ${escapeHtml(m.rule)} rules; the match continues.`,'raffle');
    m.drama+=2; return;
   }
   if(actor){m.interference=actor;addNotable(m,'Outside help',`${actor.name} (${actor.reason}) intervened for ${heel.wrestler.name}; the referee saw it.`);}
   else addNotable(m,'Disqualification',`The referee caught ${heel.wrestler.name} using illegal tactics.`);
   m.result='dq';m.finishMethod='dq';m.winner=faceTeam?faceTeam.name:face.wrestler.name;
   finalizeMatch(m, `${m.winner} wins by disqualification after ${actor?actor.name+' interferes for '+heel.wrestler.name:heel.wrestler.name+' is caught using illegal tactics'}.`);
  }else addLog(m, `<strong>Wrestling Raffle:</strong> outside confusion, but no heel/face trigger applies.`, 'raffle');
  return;
 }
 if(roll<=21){ addNotable(m,'Ref bump',`The referee was knocked out of position during the match.`); addLog(m, `<strong>Ref bump!</strong> No finishes for the next sequence. Roll ${roll}.`, 'raffle'); m.drama+=2; return; }
 if(roll>=83) addNotable(m,'Wild swing',`A Wrestling Raffle roll (${roll}) created a sudden chaotic momentum shift.`); addLog(m, `<strong>Wrestling Raffle:</strong> roll ${roll}. The match momentum shifts in a chaotic exchange.`, 'raffle');
}
function oneMove(m:Match){
 if(m.result) return;
 if(m.movesUsed>=m.moveLimit){ m.result='draw'; m.finishMethod='timeDraw'; finalizeMatch(m, 'Time-limit draw.'); render(); return; }
 const ar=d(10)+m.a.controlPenalty, br=d(10)+m.b.controlPenalty;
 if(ar===br){ addLog(m, `<strong>Control:</strong> ${m.a.wrestler.name} ${ar} vs ${m.b.wrestler.name} ${br}. Tie — Wrestling Raffle.`, ''); raffle(m); render(); return; }
 const atk = ar>br?m.a:m.b, def=atk===m.a?m.b:m.a;
 if(m.lastControl && m.lastControl!==atk.wrestler.id) m.controlSwings++;
 m.lastControl = atk.wrestler.id;
 if(atk.pending){ const move=atk.pending; atk.pending=null; rollPin(m,atk,def,move,'retained control after setup'); render(); return; }
 def.pending=null;
 const atkTeam=teamOf(m, atk), defTeam=teamOf(m, def);
 if(atkTeam && pct()<=atkTeam.miscueRisk){ m.movesUsed++; m.drama++; addNotable(m,'Tag miscue',`${atkTeam.name} had an apron miscue that cost ${atk.wrestler.name} control.`); addLog(m, `<strong>Tag confusion:</strong> ${atkTeam.name} has a miscue on the apron. ${atk.wrestler.name} loses the exchange.`, 'tag'); maybeTag(m, defTeam!, 'the opponent’s miscue'); render(); return; }
 const canTeamFinish=atkTeam && atkTeam.official && def.currentPP<=def.startPP*.28 && pct()<=18;
 const move=canTeamFinish?tagFinisherMove(atkTeam!):getMove(atk.wrestler); const dmg=d(6)+move.bonus+(atkTeam?.official && !canTeamFinish?3:0); def.currentPP-=dmg; m.movesUsed++;
 addLog(m, `<strong>Control:</strong> ${m.a.wrestler.name} ${ar} vs ${m.b.wrestler.name} ${br}.<br>${atk.wrestler.name}${canTeamFinish&&atkTeam?` calls in ${partnerOf(atkTeam).wrestler.name}`:''} hits <strong>${move.name}${move.pin==='setup'?'*':move.pin==='auto'?'**':''}</strong>. Damage ${dmg}. ${def.wrestler.name} now ${def.currentPP} PP.`, canTeamFinish?'tag':'move');
 if(move.pin==='auto'){ atk.finishers++; m.drama+=3; rollPin(m,atk,def,move,'automatic finisher'); }
 else if(move.pin==='setup'){ atk.pending=move; addLog(m, `<strong>Setup:</strong> ${move.name} created a pin/submission opening. ${atk.wrestler.name} must win the next control roll to try it.`, 'pin'); }
 if(!m.result && defTeam) maybeTag(m, defTeam, 'taking damage');
 if(!m.result && atkTeam && pct()<=10) maybeTag(m, atkTeam, 'controlling the ring');
 if(!m.result && def.currentPP<=-50 && !move.pin && Math.random()<.12){ rollPin(m,atk,def,{...move,letter:'A'},'desperation exhaustion cover'); }
 if(!m.result && m.movesUsed>=m.moveLimit){ m.result='draw'; m.finishMethod='timeDraw'; finalizeMatch(m, 'Time-limit draw.'); }
 render();
}
function finalizeMatch(m:Match, resultText:string){
 if(m.historySaved) return;
 let rating = 1.0;
 const mins=m.movesUsed/3;
 rating += Math.min(1.1, mins/30);
 rating += Math.min(0.8, (m.a.nearfalls+m.b.nearfalls)*0.18);
 rating += Math.min(0.45, (m.a.finishers+m.b.finishers)*0.12);
 rating += Math.min(0.5, m.controlSwings*0.025);
 if(m.a.blood||m.b.blood) rating+=0.2;
 if(m.result==='dq'||m.result==='countout') rating=Math.min(rating-.45,3.0);
 if(m.result==='draw') rating=Math.min(rating+.15,4.25);
 if(mins<5) rating=Math.min(rating,2.0); else if(mins<10) rating=Math.min(rating,2.75); else if(mins<15) rating=Math.min(rating,3.35);
 if(rating>4.6 && mins>25 && (m.a.nearfalls+m.b.nearfalls)>=3 && m.result==='pinfall') rating += 0.25;
 m.goat = rating>5.0;
 m.rating = Math.round(cap(rating,.5,6.25)*4)/4;
 if(m.kind==='tag' && m.tag) recordMatchup(m.tag.teamA.name, m.tag.teamB.name);
 else recordMatchup(m.a.wrestler.id, m.b.wrestler.id);
 recordRingside(m);storylineAfterMatch(m);
 const rankingUpdate = applyOfficialRankingChange(m);
 const notableBlock = renderNotableEvents(m);
 saveMatchHistoryFromMatch(m, `${resultText} Time ${fmtTime(m.movesUsed)} (${m.movesUsed} move boxes).`);
 addLog(m, `<strong>RESULT:</strong> ${resultText} Time ${fmtTime(m.movesUsed)} (${m.movesUsed} move boxes).<br><span class="rating">${stars(m.rating)} ${m.rating.toFixed(2)}★</span>${m.goat?' <span class="goat">GOAT contender!</span>':''}${rankingUpdate?`<br><span class="rankingUpdate">${rankingUpdate}</span>`:''}<br>${notableBlock}`, 'result');
 completeBookedFullMatch(m);
}
function applyTagPreset(teamSelectId:string, wrestlerOneId:string, wrestlerTwoId:string){
 const teamId=(document.getElementById(teamSelectId) as HTMLSelectElement | null)?.value;
 if(!teamId || teamId==='manual') return;
 const team=officialTagTeams.find(t=>t.id===teamId);
 if(!team) return;
 setSelectValue(wrestlerOneId,team.members[0]);
 setSelectValue(wrestlerTwoId,team.members[1]);
}


function selectedMatchStatus(){
 const el=document.getElementById('matchStatus') as HTMLSelectElement | null;
 return el?.value === 'official';
}

function startSingles(){
 if(selectedSimMode()==='quick'){ runQuickSinglesFromSelections(); return; }
 const a=byId((document.getElementById('wrestlerA') as HTMLSelectElement).value), b=byId((document.getElementById('wrestlerB') as HTMLSelectElement).value);
 const la=Number((document.getElementById('levelA') as HTMLSelectElement).value), lb=Number((document.getElementById('levelB') as HTMLSelectElement).value);
 const time=Number((document.getElementById('timeLimit') as HTMLSelectElement).value);
 if(a.id===b.id){alert('Choose two different wrestlers.');return;}
 currentMatch={...contextFor(formAttendance([a.id],[b.id])),kind:'singles',simMode:'full',rule:selectedMatchRule(),territory:currentTerritory,officialMatch:selectedMatchStatus(),pinMode:(document.getElementById('pinMode') as HTMLSelectElement).value as PinMode,timeLimit:time,moveLimit:moveLimitFromMinutes(time),movesUsed:0,result:null,logs:[],notables:[],controlSwings:0,drama:0,goat:false,
  a:sideState(a,la),
  b:sideState(b,lb)}
 addLog(currentMatch, `<strong>Opening bell:</strong> ${a.name} starts at Level ${la} (${levelPP(a,la)} PP). ${b.name} starts at Level ${lb} (${levelPP(b,lb)} PP). Time limit: ${time<0?'No Limit':time+' minutes'}. Rules: ${currentMatch.rule}. Status: ${currentMatch.officialMatch?'Official — rankings update after result':'Exhibition — no rankings change'}.`, '');
 render();
}
function startTag(){
 if(selectedSimMode()==='quick'){ runQuickTagFromSelections(); return; }
 const ids:[string,string,string,string]=[
  (document.getElementById('tagA1') as HTMLSelectElement).value, (document.getElementById('tagA2') as HTMLSelectElement).value,
  (document.getElementById('tagB1') as HTMLSelectElement).value, (document.getElementById('tagB2') as HTMLSelectElement).value
 ];
 const unique=new Set(ids); if(unique.size<4){ alert('Please choose four different wrestlers for a tag match.'); return; }
 const lvl=Number((document.getElementById('tagLevel') as HTMLSelectElement).value); const time=Number((document.getElementById('timeLimit') as HTMLSelectElement).value);
 const teamA=makeTeam([ids[0],ids[1]],[lvl,lvl]); const teamB=makeTeam([ids[2],ids[3]],[lvl,lvl]);
 currentMatch={...contextFor(formAttendance(ids.slice(0,2),ids.slice(2),'tag')),kind:'tag',simMode:'full',rule:selectedMatchRule(),territory:currentTerritory,officialMatch:selectedMatchStatus(),pinMode:(document.getElementById('pinMode') as HTMLSelectElement).value as PinMode,timeLimit:time,moveLimit:moveLimitFromMinutes(time),movesUsed:0,result:null,logs:[],notables:[],controlSwings:0,drama:0,goat:false,a:teamA.members[0],b:teamB.members[0],tag:{teamA,teamB}};
 addLog(currentMatch, `<strong>Opening bell:</strong> ${tagLabel(teamA)} vs ${tagLabel(teamB)}. Legal starters: ${teamA.members[0].wrestler.name} and ${teamB.members[0].wrestler.name}. Time limit: ${time<0?'No Limit':time+' minutes'}. Rules: ${currentMatch.rule}.`, 'tag'); render();
}

function idsFrom(prefix:string, count:number){
 const out:string[]=[];
 for(let i=1;i<=count;i++) out.push((document.getElementById(`${prefix}${i}`) as HTMLSelectElement).value);
 return out;
}
function teamLabelFromIds(ids:string[]){ return ids.map(id=>byId(id)?.name || id).join(' / '); }
function averageTeamScore(ids:string[]){ return ids.map(id=>byId(id)).reduce((sum,w)=>sum + (w.pp + qprValue(w.qpr)*35 + w.brAdj*4),0) / Math.max(1,ids.length); }
function warGamesEntranceOrder(teamAIds:string[], teamBIds:string[]){
 const advantageTeam = averageTeamScore(teamAIds)+d(100) >= averageTeamScore(teamBIds)+d(100) ? 'A' : 'B';
 const teamA=[...teamAIds], teamB=[...teamBIds];
 const order:{round:number; wrestlerId:string; team:'A'|'B'; note:string}[] = [];
 const firstA = teamA.shift()!, firstB = teamB.shift()!;
 order.push({round:1,wrestlerId:firstA,team:'A',note:'Starts match'});
 order.push({round:1,wrestlerId:firstB,team:'B',note:'Starts match'});
 let round=2;
 while(teamA.length || teamB.length){
  const nextTeam = round%2===0 ? advantageTeam : (advantageTeam==='A'?'B':'A');
  const list = nextTeam==='A' ? teamA : teamB;
  const backup = nextTeam==='A' ? teamB : teamA;
  const actualTeam = list.length ? nextTeam : (nextTeam==='A'?'B':'A');
  const id = list.length ? list.shift()! : backup.shift()!;
  order.push({round,wrestlerId:id,team:actualTeam as 'A'|'B',note:round===2?'WarGames advantage entry':'Alternating entry'});
  round++;
 }
 return {advantageTeam, order};
}

function survivorEliminationSummary(teamAIds:string[], teamBIds:string[]){
 let aliveA=[...teamAIds], aliveB=[...teamBIds];
 const eliminations:{by:string; eliminated:string; method:string; teamRemaining:string}[] = [];
 const methods=['pinfall','submission','count-out','disqualification','roll-up','finisher pinfall'];
 let guard=0;
 while(aliveA.length && aliveB.length && guard++<20){
  const scoreA = aliveA.reduce((n,id)=>n+byId(id).pp,0)/aliveA.length + d(100);
  const scoreB = aliveB.reduce((n,id)=>n+byId(id).pp,0)/aliveB.length + d(100);
  const winningSide = scoreA>=scoreB ? 'A' : 'B';
  const winners = winningSide==='A' ? aliveA : aliveB;
  const losers = winningSide==='A' ? aliveB : aliveA;
  const by = winners[Math.floor(Math.random()*winners.length)];
  const eliminated = losers.sort((x,y)=>byId(x).pp-byId(y).pp)[0];
  const method = methods[Math.floor(Math.random()*methods.length)];
  if(winningSide==='A') aliveB=aliveB.filter(id=>id!==eliminated);
  else aliveA=aliveA.filter(id=>id!==eliminated);
  eliminations.push({by, eliminated, method, teamRemaining:`Team A ${aliveA.length}, Team B ${aliveB.length}`});
 }
 return {eliminations, survivors: aliveA.length ? aliveA : aliveB, winningTeam: aliveA.length ? 'A' : 'B'};
}

function buildQuickMultiManMatch(teamAIds:string[], teamBIds:string[], label:string, rule:MatchRule, official:boolean,context:MatchContext=contextFor(attendanceFor(teamAIds,teamBIds))){
 const firstA=byId(teamAIds[0]), firstB=byId(teamBIds[0]);
 const m:Match={...context,participants:[...teamAIds,...teamBIds],kind:'tag',simMode:'quick',rule,territory:currentTerritory,officialMatch:false,pinMode:'standard',timeLimit:30,moveLimit:90,movesUsed:cap(d(10)+d(10)+teamAIds.length*5+teamBIds.length*5,10,120),result:null,logs:[],notables:[],controlSwings:d(8),drama:d(6),goat:false,a:sideState(firstA,0),b:sideState(firstB,0)};
 const aScore=averageTeamScore(teamAIds)+d(100);
 const bScore=averageTeamScore(teamBIds)+d(100);
 const aLabel=teamLabelFromIds(teamAIds), bLabel=teamLabelFromIds(teamBIds);

 if(rule==='WarGames'){
  const wg=warGamesEntranceOrder(teamAIds,teamBIds);
  const orderText=wg.order.map(o=>`Round ${o.round}: ${wrestlerName(o.wrestlerId)} (${o.team==='A'?'Team A':'Team B'}) — ${o.note}`).join('<br>');
  addNotable(m,'WarGames entrance order',`Advantage: Team ${wg.advantageTeam}.<br>${orderText}`);
  addLog(m, `<strong>WarGames Entrance Order:</strong><br>${orderText}`, 'raffle');
 }

 if(rule==='Survivor Series Elimination'){
  const surv=survivorEliminationSummary(teamAIds,teamBIds);
  const winningIds = surv.winningTeam==='A' ? teamAIds : teamBIds;
  const losingIds = surv.winningTeam==='A' ? teamBIds : teamAIds;
  const elimText=surv.eliminations.map((e,i)=>`${i+1}. ${wrestlerName(e.by)} eliminated ${wrestlerName(e.eliminated)} by ${e.method} (${e.teamRemaining})`).join('<br>');
  const survivorsText=surv.survivors.map(wrestlerName).join(', ');
  m.result='survivorSeries';
  m.winner=teamLabelFromIds(winningIds);
  addNotable(m,'Survivor Series eliminations',`${elimText}<br><br>Survivor(s): ${survivorsText}`);
  addLog(m, `<strong>Survivor Series Elimination Order:</strong><br>${elimText}<br><br><strong>Survivor(s):</strong> ${survivorsText}`, 'result');
  finalizeMatch(m, `${teamLabelFromIds(winningIds)} defeated ${teamLabelFromIds(losingIds)}. Survivor(s): ${survivorsText}.`);
  return m;
 }

 const winnerLabel=aScore>=bScore?aLabel:bLabel;
 const loserLabel=aScore>=bScore?bLabel:aLabel;
 const finish = rule==='Steel Cage' ? 'escape' : (pct()<=72 ? 'pinfall' : pct()<=88 ? 'submission' : 'countout');
 m.result=finish;
 m.winner=winnerLabel;
 if(rule==='WarGames') addNotable(m,'WarGames chaos',`The cage-team format created extra chaos and heavy feud energy.`);
 if(rule==='Bunkhouse Rules') addNotable(m,'Bunkhouse rules',`The match had a roughhouse, anything-can-happen feel.`);
 if(pct()<=34) addNotable(m,'Multi-man chaos',`Several partners hit the ring at once before order was restored.`);
 if(pct()<=24){
  const aWins=aScore>=bScore;
  const actor=matchInterferer(m,aWins?teamAIds:teamBIds,aWins?teamBIds:teamAIds,aWins?'A':'B');
  if(actor){m.interference=actor;addNotable(m,'Outside help',`${actor.name} (${actor.reason}) disrupted the action in favor of ${winnerLabel}; the match result was resolved normally.`);}
 }
 m.lastFinishMove = finish;
 finalizeMatch(m, `${winnerLabel} defeated ${loserLabel} by ${finish}.`);
 return m;
}
function startMultiMan(kind:'sixManTag'|'eightManTag'|'survivorSeries'|'survivorSeries4'|'survivorSeries5'|'warGames'){
 let count = 3;

 if(
  kind==='eightManTag' ||
  kind==='warGames' ||
  kind==='survivorSeries4' ||
  kind==='survivorSeries'
 ) count = 4;

 if(kind==='survivorSeries5') count = 5;

 const teamA=idsFrom('multiA',count), teamB=idsFrom('multiB',count);
 const unique=new Set([...teamA,...teamB]);

 if(unique.size < count*2){
  alert(`Please choose ${count*2} different wrestlers.`);
  return;
 }

 const rule =
  kind==='survivorSeries' ||
  kind==='survivorSeries4' ||
  kind==='survivorSeries5'
   ? 'Survivor Series Elimination'
   : kind==='warGames'
    ? 'WarGames'
    : selectedMatchRule();

 const label =
  kind==='sixManTag' ? '6-Man Tag' :
  kind==='eightManTag' ? '8-Man Tag' :
  kind==='survivorSeries5' ? 'Survivor Series 5 vs 5 Elimination Match' :
  (kind==='survivorSeries4' || kind==='survivorSeries')
   ? 'Survivor Series 4 vs 4 Elimination Match'
   : 'WarGames';

 currentMatch=buildQuickMultiManMatch(teamA,teamB,label,rule,selectedMatchStatus(),contextFor(formAttendance(teamA,teamB,'multi')));

 addLog(currentMatch, `<strong>${label}:</strong> ${teamLabelFromIds(teamA)} vs ${teamLabelFromIds(teamB)}. Multi-man matches are resolved with the quick match engine while preserving book-accurate match-type selection.`, 'tag');

 render();
}

function runAuto(){ let guard=0; while(currentMatch && !currentMatch.result && guard++<500){ oneMove(currentMatch); } render(); }

function createCard(){
 if(isCardBooked()) return;
 if(eventCard.matches.length && !confirm('Clear this card and its saved results?')) return;
 eventCard={ showId:newShowId(), name:(document.getElementById('cardName') as HTMLInputElement).value || 'Tonight’s Card', date:(document.getElementById('cardDate') as HTMLInputElement).value || '', venue:(document.getElementById('cardVenue') as HTMLSelectElement).value || '', eventType:((document.getElementById('cardEventType') as HTMLSelectElement)?.value as EventType) || eventCard.eventType || 'TV Show', territory:currentTerritory, matches:[], history:[], status:'building' };
 currentMatch=null; openCardMatchId=null;advisorRotation=0;
 saveUniverseState();
 render();
}

function matchReferenceIds(m:CardMatch){
 return [m.a,m.b,...(m.teamA||[]),...(m.teamB||[])].filter((v):v is string=>!!v && isConditionalRef(v)).map(v=>Number(v.replace(/^__\w+_/,'')));
}
function validCardOrder(matches:CardMatch[]){
 const ids=matches.map(m=>m.id);
 return matches.every((m,i)=>matchReferenceIds(m).every(id=>ids.indexOf(id)>=0 && ids.indexOf(id)<i));
}
function resequenceCardMatches(){
 const map=new Map(eventCard.matches.map((m,i)=>[m.id,i+1]));
 const remap=(value:string|undefined)=>value && isConditionalRef(value) ? value.replace(/\d+$/, n=>String(map.get(Number(n))??n)) : value;
 eventCard.matches.forEach((m,i)=>{
  m.id=i+1; m.a=remap(m.a); m.b=remap(m.b);
  if(m.teamA) m.teamA=m.teamA.map(v=>remap(v)||'');
  if(m.teamB) m.teamB=m.teamB.map(v=>remap(v)||'');
  updateAutoLabel(m);
 });
}

function saveCardFromForm(){
 const name=document.getElementById('cardName') as HTMLInputElement|null;
 const date=document.getElementById('cardDate') as HTMLInputElement|null;
 const venue=document.getElementById('cardVenue') as HTMLSelectElement|null;
 const eventType=document.getElementById('cardEventType') as HTMLSelectElement|null;
 if(name) eventCard.name=name.value || 'Tonight’s Card';
 if(date) eventCard.date=date.value || '';
 if(venue) eventCard.venue=venue.value || '';
 if(eventType) eventCard.eventType=eventType.value as EventType;
 eventCard.territory=currentTerritory;
 saveUniverseState();
}
function saveCardAndStay(){ saveCardFromForm(); alert('Card saved.'); render(); }
function newCardSlot(draft:boolean):CardMatch{
 const id=eventCard.matches.length+1;
 return {id,type:'singles',label:`Match ${id}`,labelMode:'auto',draft,entrants:[],entrantMode:'random',entrantCount:20,mode:'quick',rule:'Standard'};
}
function cardMatchBookingError(m:CardMatch, matches:CardMatch[], activeIds:Set<string>):string{
 if(isCardBattleType(m.type)){
  const count=m.entrantCount||20;
  if(m.entrantMode==='selected'){
   const ids=m.entrants||[];
   if(ids.length<2 || ids.length>count || new Set(ids).size!==ids.length || ids.some(id=>!activeIds.has(id))) return `Select between 2 and ${count} different entrants.`;
  } else if(!Number.isInteger(count) || count<2 || count>activeIds.size) return 'Choose an entrant count within the current roster.';
  return '';
 }
 const size=cardTeamSize(m.type);
 const ids=m.type==='singles' ? [m.a||m.teamA?.[0]||'',m.b||m.teamB?.[0]||''] : [...(m.teamA||[]),...(m.teamB||[])];
 if((m.type!=='singles' && ((m.teamA||[]).length!==size || (m.teamB||[]).length!==size)) || ids.length!==size*2 || ids.some(id=>!id)) return `Select all ${size*2} participants.`;
 if(new Set(ids).size!==ids.length) return 'Select different wrestlers for every position.';
 for(const id of ids){
  if(isConditionalRef(id)){
   const prior=matches.find(x=>x.id===Number(id.replace(/^__\w+_/,'')));
   if(!prior || prior.id>=m.id || (prior.draft && !prior.result)) return 'Choose a confirmed earlier match for each result placeholder.';
   if(id.startsWith('__loser_') && isCardBattleType(prior.type)) return 'A battle royal has no single loser.';
  } else if(!activeIds.has(id)) return 'Select participants from the current universe.';
 }
 return '';
}
function matchBookingError(m:CardMatch):string{
 return cardMatchBookingError(m,eventCard.matches,new Set(roster().map(w=>w.id)));
}
function confirmCardMatch(id:number){
 if(isCardBooked()) return;
 const m=eventCard.matches.find(x=>x.id===id);
 if(!m || m.result) return;
 const error=matchBookingError(m);
 if(error){ alert(error); return; }
 updateAutoLabel(m); m.draft=false;
 openCardMatchId=null;
 saveUniverseState(); render();
}
function isCardBooked(){ return eventCard.status==='booked' || eventCard.status==='complete'; }
function bookCard(){
 if(isCardBooked()) return;
 saveCardFromForm();
 if(!eventCard.matches.length){ alert('Add at least one match before booking the card.'); return; }
 if(!validShowDate(eventCard.date)){ alert('Choose a valid show date before booking the card.'); return; }
 const draft=eventCard.matches.find(m=>m.draft);
 if(draft){ alert('Confirm or delete each draft match before booking the card.'); return; }
 const invalid=eventCard.matches.find(m=>!m.result && matchBookingError(m));
 if(invalid){ alert(`Match ${invalid.id}: ${matchBookingError(invalid)}`); return; }
 if(!confirm('Once booked, the match order will be locked until you unlock the card. Continue?')) return;
 eventCard.status='booked';
 openCardMatchId=null;
 saveUniverseState();
 render();
}
function unlockCard(){
 if(eventCard.matches.some(m=>m.result)){ alert('This show has started. Finish the remaining matches before resetting the card.'); return; }
 eventCard.status='building';
 saveUniverseState();
 render();
}
function returnToFederation(){ saveCardFromForm(); currentView='dashboard'; localStorage.setItem('scCurrentView',currentView); render(); }
function addCardMatch(){
 if(isCardBooked()){ alert('Unlock the booked card before adding matches.'); return; }
 saveCardFromForm();
 const slot=newCardSlot(true);
 eventCard.matches.push(slot);
 openCardMatchId=slot.id;
 saveUniverseState(); render();
 requestAnimationFrame(()=>document.getElementById(`card-match-${slot.id}`)?.scrollIntoView({behavior:'smooth',block:'nearest'}));
}
function startNextShow(){
 if(!isShowComplete()) return;
 const previous=eventCard;
 const dateInput=document.getElementById('nextShowDate') as HTMLInputElement|null;
 const date=dateInput?dateInput.value:suggestedNextShowDate(previous.date);
 if(!validShowDate(date) || (validShowDate(previous.date) && date<previous.date)){
  alert('Choose a valid next show date on or after the completed show date.'); return;
 }
 if(!archiveCompletedCard(previous)){
  alert('This show could not be archived. Its card and results have been kept. Export a backup or free storage and retry.'); return;
 }
 eventCard=createDefaultEventCard(currentTerritory);
 eventCard.showId=newShowId();
 advisorRotation=0;
 eventCard.eventType=previous.eventType || eventCard.eventType;
 eventCard.venue=previous.venue || eventCard.venue;
 eventCard.date=date;
 eventCard.name='Next Card';
 eventCard.history=[];
 eventCard.matches=[];
 eventCard.status='building';
 currentMatch=null;
 openCardMatchId=null;
 selectedArchiveId=null;
 saveUniverseState();
 render();
}
function deleteCardMatch(id:number){
 if(isCardBooked()){ alert('Unlock the booked card before deleting matches.'); return; }
 if(eventCard.matches.find(m=>m.id===id)?.result) return;
 const remaining=eventCard.matches.filter(m=>m.id!==id);
 if(!validCardOrder(remaining)){ alert('Remove dependent winner/loser placeholders before deleting this match.'); return; }
 eventCard.matches=remaining;
 openCardMatchId=null;
 resequenceCardMatches(); saveUniverseState(); render();
}
function moveCardMatch(id:number, dir:-1|1){
 if(isCardBooked()){ alert('Unlock the booked card before reordering matches.'); return; }
 const idx=eventCard.matches.findIndex(m=>m.id===id); const next=idx+dir;
 if(idx<0 || next<0 || next>=eventCard.matches.length || eventCard.matches[idx].result || eventCard.matches[next].result) return;
 const copy=[...eventCard.matches]; [copy[idx],copy[next]]=[copy[next],copy[idx]]; if(!validCardOrder(copy)){ alert('A match cannot precede the match whose result it uses.'); return; } eventCard.matches=copy; openCardMatchId=id+dir; resequenceCardMatches(); saveUniverseState(); render();
}
function ensureCardTeams(m:CardMatch){
 const size=cardTeamSize(m.type);
 if(!m.teamA) m.teamA=[];
 if(!m.teamB) m.teamB=[];
 if(m.type==='singles'){
  if(m.a) m.teamA=[m.a];
  if(m.b) m.teamB=[m.b];
 }
 while(m.teamA.length<size) m.teamA.push('');
 while(m.teamB.length<size) m.teamB.push('');
 m.teamA=m.teamA.slice(0,size);
 m.teamB=m.teamB.slice(0,size);
 if(size===1){ m.a=m.a || m.teamA[0]; m.b=m.b || m.teamB[0]; syncCardMatchParticipants(m); }
}
function cardTeamPresetOptions(selected?:string){
 const teams=eligibleTagTeams().map(t=>`<option value="${t.name}" ${selected===t.name?'selected':''}>${t.name} — ${t.members.map(wrestlerName).join(' & ')}</option>`).join('');
 return `<option value="manual" ${!selected||selected==='manual'?'selected':''}>Manual / ad hoc team</option>${teams}`;
}
function applyCardTeamPreset(m:CardMatch, side:'A'|'B', preset:string){
 if(side==='A') m.teamAPreset=preset; else m.teamBPreset=preset;
 if(preset==='manual') return;
 const tpl=teamTemplateByName(preset);
 if(!tpl) return;
 if(side==='A') m.teamA=[...tpl.members]; else m.teamB=[...tpl.members];
}
function setCardTeamMember(m:CardMatch, side:'A'|'B', idx:number, value:string){
 ensureCardTeams(m);
 const team=side==='A' ? m.teamA! : m.teamB!;
 team[idx]=value;
 if(side==='A') m.teamAPreset='manual'; else m.teamBPreset='manual';
 if(cardTeamSize(m.type)===1){ m.a=m.teamA?.[0]; m.b=m.teamB?.[0]; }
}
function resolveCardTeamValues(values:string[]|undefined, currentId:number){
 const resolved=(values||[]).map(v=>resolveCardParticipant(v));
 if((values||[]).some((v,i)=>v && !resolved[i])) return null;
 return resolved.filter(Boolean) as string[];
}
function updateCardMatch(id:number, field:string, val:string){
 if(isCardBooked()){ alert('Unlock the booked card before editing matches.'); return; }
 openCardMatchId=id;
 const m=eventCard.matches.find(x=>x.id===id);
 if(!m || m.result) return;
 m.draft=true;
 if(field==='type'){
  if(val==='singles' && m.type!=='singles'){ m.a=m.teamA?.[0]; m.b=m.teamB?.[0]; }
  m.type=val as MatchType;
  if(isCardBattleType(m.type)){ m.entrantMode=m.entrantMode||'random'; m.entrantCount=m.entrantCount||20; m.a=undefined; m.b=undefined; m.teamA=[]; m.teamB=[]; }
  else { ensureCardTeams(m); if(isCardTeamType(m.type)){ m.a=undefined; m.b=undefined; } if(isCardTeamType(m.type) && m.type!=='tag'){ m.teamAPreset='manual'; m.teamBPreset='manual'; } }
 }
 if(field==='type'){m.managerA=undefined;m.managerB=undefined;if(!supportsFullCardMatch(m))m.mode='quick';}
 if(field==='managerA'||field==='managerB')m[field]=val;
 if(field==='mode') m.mode=val==='full'&&supportsFullCardMatch(m)?'full':'quick';
 if(field==='rule') m.rule=val as MatchRule;
 if(field==='a'){ m.a=val; m.teamA=[val]; }
 if(field==='b'){ m.b=val; m.teamB=[val]; }
 if(field==='label'){ m.label=val; m.labelMode=val.trim() ? 'custom' : 'auto'; }
 if(field==='entrantMode') m.entrantMode=val as 'random'|'selected';
 if(field==='entrantCount') m.entrantCount=Number(val)||20;
 if(field==='teamAPreset') applyCardTeamPreset(m,'A',val);
 if(field==='teamBPreset') applyCardTeamPreset(m,'B',val);
 if(/^teamA\d+$/.test(field)) setCardTeamMember(m,'A',Number(field.replace('teamA','')),val);
 if(/^teamB\d+$/.test(field)) setCardTeamMember(m,'B',Number(field.replace('teamB','')),val);
 syncCardMatchParticipants(m);
 if(field!=='label') updateAutoLabel(m);
 if(['type','a','b','rule','entrantMode','entrantCount','teamAPreset','teamBPreset'].includes(field) || /^teamA\d+$/.test(field) || /^teamB\d+$/.test(field)){ clearCardMatchResult(m); }
 saveUniverseState();
 render();
}
function toggleCardEntrant(id:number, wrestlerId:string, checked:boolean){
 if(isCardBooked()){ alert('Unlock the booked card before editing entrants.'); return; }
 const m=eventCard.matches.find(x=>x.id===id); if(!m || m.result) return;
 openCardMatchId=id; m.draft=true;
 const set=new Set(m.entrants||[]);
 checked ? set.add(wrestlerId) : set.delete(wrestlerId);
 m.entrants=Array.from(set);
 m.result=undefined; m.winnerId=undefined; m.loserId=undefined;
 saveUniverseState();
 render();
}
function randomizeCardEntrants(id:number){
 if(isCardBooked()){ alert('Unlock the booked card before editing entrants.'); return; }
 const m=eventCard.matches.find(x=>x.id===id); if(!m || m.result) return;
 openCardMatchId=id; m.draft=true;
 const count=m.entrantCount||20;
 m.entrantMode='selected';
 m.entrants=shuffleIds(roster().map(w=>w.id)).slice(0, Math.min(count, roster().length));
 m.result=undefined; m.winnerId=undefined; m.loserId=undefined;
 saveUniverseState(); render();
}
function clearCardEntrants(id:number){
 if(isCardBooked()){ alert('Unlock the booked card before editing entrants.'); return; }
 const m=eventCard.matches.find(x=>x.id===id); if(!m || m.result) return;
 openCardMatchId=id; m.draft=true;
 m.entrants=[]; m.result=undefined; m.winnerId=undefined; m.loserId=undefined;
 saveUniverseState(); render();
}
function cardBattleIds(cm:CardMatch):string[]{
 const count=cap(cm.entrantCount||20,2,roster().length);
 if(cm.entrantMode==='selected') return (cm.entrants||[]).slice(0,count);
 return shuffleIds(roster().map(w=>w.id)).slice(0,count);
}

function logCurrentToCard(){
 if(!currentMatch || !currentMatch.result || isCardBooked()) return;
 const text = `${currentMatch.winner || 'No winner'} — ${currentMatch.logs[0]?.html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()}`;
 eventCard.history.unshift(text);
 saveUniverseState();
 render();
}

function simulateBattleRoyal(ids:string[], rumble=false, cm?:CardMatch):string|undefined{
 let entrants=ids.map((id,idx)=>({w:byId(id), out:false, elimBy:'', elims:0, eliminated:[] as string[], order:idx+1, rounds:0, save:false, lastNat20:false}));
 if(!rumble){ entrants = entrants.filter(e=>!!e.w); }
 const logs:string[]=[]; let active = rumble ? entrants.slice(0,2) : [...entrants]; let nextIndex=rumble?2:entrants.length; let round=0;
 const currentAdj=(e:any)=> e.w.brAdj - (rumble ? Math.floor(e.rounds/10)*2 : 0);
 while(active.filter(e=>!e.out).length>1 && round<500){
  round++;
  if(rumble && nextIndex<entrants.length){ const incoming=entrants[nextIndex++]; active.push(incoming); logs.unshift(`<strong>#${incoming.order} ${incoming.w.name}</strong> enters the Royal Rumble.`); }
  const alive=active.filter(e=>!e.out);
  const rolls=alive.map(e=>{ const raw=d(20); e.rounds++; if(raw===20 && e.lastNat20){ e.save=true; logs.unshift(`<strong>${e.w.name}</strong> earns a Rumble save with consecutive natural 20s!`); } e.lastNat20=raw===20; return {e,raw,total:raw+currentAdj(e)}; });
  let min=Math.min(...rolls.map(r=>r.total)), max=Math.max(...rolls.map(r=>r.total));
  let lows=rolls.filter(r=>r.total===min), highs=rolls.filter(r=>r.total===max);
  if(rumble && round<10){ lows=rolls.filter(r=>r.raw===1); if(!lows.length){ logs.unshift(`Round ${round}: no automatic elimination before round 10. ${rolls.map(r=>`${r.e.w.name} ${r.raw}+${currentAdj(r.e)}=${r.total}`).join(', ')}`); continue; } }
  lows = lows.filter(r=> r.total<20);
  if(!lows.length){ logs.unshift(`Round ${round}: everyone in danger saved themselves with adjusted scores of 20+.`); continue; }
  for(const low of lows){
   if(low.e.save){ low.e.save=false; const nextLow=rolls.filter(r=>r.e!==low.e && !r.e.out && r.total<20).sort((a,b)=>a.total-b.total)[0]; if(nextLow){ nextLow.e.out=true; nextLow.e.elimBy=low.e.w.name; low.e.elims++; low.e.eliminated.push(nextLow.e.w.name); logs.unshift(`Round ${round}: ${low.e.w.name} uses a Rumble save! ${nextLow.e.w.name} is eliminated instead.`); } else logs.unshift(`Round ${round}: ${low.e.w.name} uses a Rumble save. No one is eliminated.`); continue; }
   low.e.out=true; low.e.elimBy=highs.map(h=>h.e.w.name).join(' & '); highs.forEach(h=>{ h.e.elims++; h.e.eliminated.push(low.e.w.name); }); logs.unshift(`Round ${round}: ${low.e.elimBy} eliminate${highs.length>1?'':'s'} ${low.e.w.name}. (${rolls.map(r=>`${r.e.w.name} ${r.raw}+${currentAdj(r.e)}=${r.total}`).join(', ')})`);
  }
  const left=active.filter(e=>!e.out).length; if(left===4) logs.unshift('<strong>FINAL FOUR!</strong>'); if(left===2) logs.unshift('<strong>FINAL TWO!</strong>');
 }
 const winner=active.find(e=>!e.out);
 const eliminationSummary = entrants
  .filter(e=>e.w)
  .sort((a,b)=>b.elims-a.elims || a.order-b.order)
  .map(e=>`<li><strong>${e.w.name}</strong>: ${e.elims} elimination${e.elims===1?'':'s'}${e.eliminated.length?` — ${e.eliminated.join(', ')}`:' — none'}</li>`)
  .join('');
 const entrySummary = rumble ? entrants
  .filter(e=>e.w)
  .sort((a,b)=>a.order-b.order)
  .map(e=>`<li>#${e.order} ${e.w.name}</li>`)
  .join('') : '';
 if(rumble) logs.unshift(`<strong>ORDER OF ENTRY</strong><ol class="summaryList">${entrySummary}</ol>`);
 logs.unshift(`<strong>ELIMINATION SUMMARY</strong><ul class="summaryList">${eliminationSummary}</ul>`);
 logs.unshift(`<strong>RESULT:</strong> ${winner?.w.name || 'No winner'} wins the ${rumble?'Royal Rumble':'Battle Royal'}!`);
 eventCard.history.unshift(`${winner?.w.name || 'No winner'} wins ${rumble?'Royal Rumble':'Battle Royal'}.`);
 saveMatchHistory({matchType:rumble?'Royal Rumble':'Battle Royal', result:`${winner?.w.name || 'No winner'} wins the ${rumble?'Royal Rumble':'Battle Royal'}.`, participants:entrants.filter(e=>e.w).map(e=>e.w.id), winnerId:winner?.w.id, eliminations:Object.fromEntries(entrants.filter(e=>e.w).map(e=>[e.w.id,e.eliminated])), entryOrder:rumble?entrants.filter(e=>e.w).sort((a,b)=>a.order-b.order).map(e=>e.w.id):undefined,official:!!cm,showId:cm?eventCard.showId:undefined,cardMatchId:cm?.id});
 showSpecialResult(logs);
 return winner?.w.id;
}


function isConditionalRef(value?:string){ return !!value && (value.startsWith('__winner_') || value.startsWith('__loser_')); }
function conditionalLabel(value:string){
 const id=Number(value.replace('__winner_','').replace('__loser_',''));
 return `${value.startsWith('__winner_')?'Winner':'Loser'} of Match ${id}`;
}
function resolveCardParticipant(value?:string):string|undefined{
 if(!value) return value;
 if(value.startsWith('__winner_')){
  const id=Number(value.replace('__winner_',''));
  return eventCard.matches.find(m=>m.id===id)?.winnerId;
 }
 if(value.startsWith('__loser_')){
  const id=Number(value.replace('__loser_',''));
  return eventCard.matches.find(m=>m.id===id)?.loserId;
 }
 return value;
}
function cardParticipantOptions(selected?:string, currentId=1){
 const activeRoster=roster().sort((a,b)=>a.name.localeCompare(b.name));
 const selectedIsActive=!selected || isConditionalRef(selected) || activeRoster.some(w=>w.id===selected);
 const invalidSelected = selected && !selectedIsActive ? `<option value="${selected}" selected disabled>${wrestlerName(selected)} — not in selected roster</option>` : '';
 const base=invalidSelected + activeRoster.map(w=>`<option value="${w.id}" ${selected===w.id?'selected':''}>${w.name} — ${w.pp} PP / ${w.qpr}</option>`).join('');
 const refs=eventCard.matches.filter(m=>m.id<currentId && !m.draft).flatMap(m=>[
  `<option value="__winner_${m.id}" ${selected===`__winner_${m.id}`?'selected':''}>Winner of Match ${m.id}${m.winnerId?` — ${wrestlerName(m.winnerId)}`:''}</option>`,
  `<option value="__loser_${m.id}" ${selected===`__loser_${m.id}`?'selected':''} ${isCardBattleType(m.type)?'disabled':''}>Loser of Match ${m.id}${m.loserId?` — ${wrestlerName(m.loserId)}`:''}</option>`
 ]).join('');
 const blank=`<option value="" ${!selected?'selected':''}>Select wrestler…</option>`;
 return blank+(refs ? `<optgroup label="Card Results">${refs}</optgroup><optgroup label="Roster">${base}</optgroup>` : base);
}
function participantDisplay(value?:string){
 if(!value) return '';
 if(isConditionalRef(value)){
  const resolved=resolveCardParticipant(value);
  return resolved ? `${conditionalLabel(value)} (${wrestlerName(resolved)})` : conditionalLabel(value);
 }
 return wrestlerName(value);
}
function matchResultIdsForCurrent(aId?:string,bId?:string){
 const winnerName=currentMatch?.winner || '';
 let winnerId = roster().find(w=>w.name===winnerName)?.id;
 if(!winnerId && aId && winnerName.includes(wrestlerName(aId))) winnerId=aId;
 if(!winnerId && bId && winnerName.includes(wrestlerName(bId))) winnerId=bId;
 const loserId = winnerId===aId ? bId : winnerId===bId ? aId : undefined;
 return {winnerId, loserId};
}
function supportsFullCardMatch(m:CardMatch){return m.type==='singles'||m.type==='tag';}
function bookedFullMatch(){
 const m=currentMatch;
 return m&&m.simMode==='full'&&m.showId&&m.showId===eventCard.showId&&m.territory===currentTerritory&&eventCard.matches.some(cm=>cm.id===m.cardMatchId)?m:null;
}
function startBookedFullMatch(cm:CardMatch,aIds:string[],bIds:string[]){
 // Same full engine as New Match, with the confirmed card's roster and ringside selections.
 const time=30, context=contextFor(cm.ringside||cardAttendance(cm,aIds,bIds),cm);
 const base={...context,simMode:'full' as const,rule:cm.rule||'Standard',territory:currentTerritory,officialMatch:true,
  pinMode:'standard' as const,timeLimit:time,moveLimit:moveLimitFromMinutes(time),movesUsed:0,result:null,logs:[],notables:[],controlSwings:0,drama:0,goat:false};
 if(cm.type==='tag'){
  const teamA=makeTeam([aIds[0],aIds[1]],[0,0]),teamB=makeTeam([bIds[0],bIds[1]],[0,0]);
  currentMatch={...base,kind:'tag',a:teamA.members[0],b:teamB.members[0],tag:{teamA,teamB}};
  addLog(currentMatch,`<strong>Opening bell:</strong> ${teamA.name} vs. ${teamB.name}. Legal starters: ${teamA.members[0].wrestler.name} and ${teamB.members[0].wrestler.name}. Time limit: ${time} minutes. Rules: ${currentMatch.rule}.`,'tag');
 }else{
  const a=byId(aIds[0]),b=byId(bIds[0]);
  currentMatch={...base,kind:'singles',a:sideState(a,0),b:sideState(b,0)};
  addLog(currentMatch,`<strong>Opening bell:</strong> ${a.name} vs. ${b.name}. Both start at Level 0. Time limit: ${time} minutes. Rules: ${currentMatch.rule}.`);
 }
 currentView='cardBuilder';setupType='none';render();
 requestAnimationFrame(()=>document.getElementById('bookedFullMatch')?.scrollIntoView({block:'start'}));
}
function completeBookedFullMatch(m:Match){
 if(m!==bookedFullMatch()||!m.result)return;
 const cm=eventCard.matches.find(x=>x.id===m.cardMatchId);
 if(!cm||cm.result)return;
 if(m.tag){
  const winner=m.winner===m.tag.teamA.name?m.tag.teamA:m.winner===m.tag.teamB.name?m.tag.teamB:null;
  cm.winnerId=winner?.members[0].wrestler.id;
  cm.loserId=winner?(winner===m.tag.teamA?m.tag.teamB:m.tag.teamA).members[0].wrestler.id:undefined;
 }else{
  const winner=m.winner===m.a.wrestler.name?m.a:m.winner===m.b.wrestler.name?m.b:null;
  cm.winnerId=winner?.wrestler.id;
  cm.loserId=winner?(winner===m.a?m.b:m.a).wrestler.id:undefined;
 }
 cm.result=m.winner||'Draw';cm.rating=m.rating;
 cm.resultLog=m.logs.map(l=>readableLog(l.html)).join('\n\n');
 cm.ringside={a:m.managerA||'none',b:m.managerB||'none'};
 eventCard.history.unshift(`${cm.label}: ${cleanText(m.logs[0]?.html||'')}`);
 if(eventCard.matches.every(x=>x.result))eventCard.status='complete';
 saveUniverseState();
}
function returnFromBookedFullMatch(){
 if(!bookedFullMatch()?.result)return;
 currentMatch=null;render();
}
function runCardQuickMatch(id:number){
 const live=bookedFullMatch();
 if(live&&!live.result){currentView='cardBuilder';render();return;}
 saveCardFromForm();
 if(!isCardBooked()){ alert('Book the card before running matches.'); return; }
 const next=eventCard.matches.find(m=>!m.result);
 if(!next) return;
 if(next.id!==id){ alert(`Run ${slotPositionLabel(eventCard.matches.findIndex(m=>m.id===next.id))} next.`); return; }
 const cm=eventCard.matches.find(x=>x.id===id); if(!cm || cm.result || cm.draft) return;
 const error=matchBookingError(cm); if(error){ alert(error); return; }
 if(cm.mode==='full'&&!supportsFullCardMatch(cm)){
  if(!confirm('Move-by-move play is available for singles and regular tag matches. Run this special match in Quick Match mode instead?'))return;
  cm.mode='quick';
 }
 syncCardMatchParticipants(cm);
 if(cm.type==='singles'){
  ensureCardTeams(cm);
  const resolvedA=resolveCardParticipant(cm.a || cm.teamA?.[0]);
  const resolvedB=resolveCardParticipant(cm.b || cm.teamB?.[0]);
  if(((cm.a||cm.teamA?.[0]) && !resolvedA) || ((cm.b||cm.teamB?.[0]) && !resolvedB)){
   alert('This match references a previous result that has not been completed yet. Run that earlier match first.'); return;
  }
  if(!resolvedA || !resolvedB || !isActiveRosterWrestler(resolvedA) || !isActiveRosterWrestler(resolvedB) || resolvedA===resolvedB){ alert('Choose two different wrestlers for this singles match.'); return; }
  const a=byId(resolvedA), b=byId(resolvedB);
  cm.ringside=cardAttendance(cm,[a.id],[b.id]);
  if(cm.mode==='full'){startBookedFullMatch(cm,[a.id],[b.id]);return;}
  currentMatch=buildQuickSinglesMatch(a,b,cm.rule||'Standard',true,contextFor(cm.ringside,cm));
  const ids=matchResultIdsForCurrent(a.id,b.id); cm.winnerId=ids.winnerId; cm.loserId=ids.loserId;
 } else if(isCardTeamType(cm.type)){
  ensureCardTeams(cm);
  const size=cardTeamSize(cm.type);
  const teamA=resolveCardTeamValues(cm.teamA, cm.id);
  const teamB=resolveCardTeamValues(cm.teamB, cm.id);
  if(!teamA || !teamB){ alert('This match references a previous result that has not been completed yet. Run that earlier match first.'); return; }
  const all=[...teamA,...teamB];
  if(all.some(id=>!isActiveRosterWrestler(id)) || !validateUniqueCardParticipants(all,size*2)){ alert(`Choose ${size*2} different wrestlers for this ${cardTypeName(cm.type)}.`); return; }
  cm.ringside=cardAttendance(cm,teamA,teamB);
  if(cm.mode==='full'&&cm.type==='tag'){startBookedFullMatch(cm,teamA,teamB);return;}
  if(cm.type==='tag'){
   currentMatch=buildQuickTagMatch([teamA[0],teamA[1],teamB[0],teamB[1]] as [string,string,string,string], cm.rule||'Standard', true,contextFor(cm.ringside,cm));
   const winnerName=currentMatch.winner || '';
   const teamAWins=winnerName===currentMatch.tag?.teamA.name;
   cm.winnerId = winnerName?(teamAWins ? teamA[0] : teamB[0]):undefined;
   cm.loserId = winnerName?(teamAWins ? teamB[0] : teamA[0]):undefined;
  } else {
   const rule = cm.type==='survivorSeries' || cm.type==='survivorSeries4' || cm.type==='survivorSeries5'
    ? 'Survivor Series Elimination'
    : cm.type==='warGames' ? 'WarGames' : (cm.rule||'Standard');
   currentMatch=buildQuickMultiManMatch(teamA, teamB, cm.label || cardTypeName(cm.type), rule, true,contextFor(cm.ringside,cm));
   const winnerName=currentMatch.winner || '';
   const teamAWins=teamA.some(id=>winnerName.includes(wrestlerName(id))) || winnerName.includes('Team A');
   cm.winnerId = teamAWins ? teamA[0] : teamB[0];
   cm.loserId = teamAWins ? teamB[0] : teamA[0];
  }
 } else if(isCardBattleType(cm.type)){
  const ids=cardBattleIds(cm);
  if(ids.length<2){ alert('Choose at least two entrants, or switch this Battle Royal/Royal Rumble slot to Random.'); return; }
  const winner=simulateBattleRoyal(cm.type==='royalRumble' ? shuffleIds(ids) : ids, cm.type==='royalRumble',cm);
  cm.winnerId=winner;
  cm.result=winner ? wrestlerName(winner) : 'No winner';
  cm.resultLog=lastSpecialLog;
  if(eventCard.matches.length && eventCard.matches.every(m=>m.result)) eventCard.status='complete';
  saveUniverseState(); render();
  return;
 } else {
  const ids=shuffleIds(roster().map(w=>w.id)).slice(0,20);
  const winner=simulateBattleRoyal(ids, false); cm.winnerId=winner; cm.result=winner ? wrestlerName(winner) : 'No winner'; saveUniverseState(); return;
 }
 cm.result=currentMatch.winner || 'Draw'; cm.rating=currentMatch.rating;
 cm.resultLog=currentMatch.logs.map(l=>readableLog(l.html)).join('\n\n');
 if(eventCard.matches.length && eventCard.matches.every(m=>m.result)) eventCard.status='complete';
 eventCard.history.unshift(`${cm.label}: ${currentMatch.logs[0]?.html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()}`);
 saveUniverseState();
 currentView='cardBuilder'; setupType='none'; render();
}

let lastSpecialLog='';
function readableLog(html:string){
 const temp=document.createElement('div');
 temp.innerHTML=html
  .replace(/(<li>\s*<span>)([^<]*?)(<\/span>)[ \t]*/gi,(_match,open:string,category:string,close:string)=>open+category.replace(/:?\s*$/,':')+close+' ')
  .replace(/<br\s*\/?\s*>/gi,'\n')
  .replace(/<(?:ul|ol)(?:\s[^>]*)?>/gi,'\n')
  .replace(/<li(?:\s[^>]*)?>/gi,'- ')
  .replace(/<\/(li|p|div|ul|ol)>/gi,'\n');
 return (temp.textContent||'').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
// Repair the missing separators in plain-text logs saved by 22B; do not modify the stored result.
const oldNotableCategories=['Hot tag','Pin breakup','Interference','Cheating finish','Disqualification','Ringside chaos','No DQ chaos','Cage drama','Near fall','Post-match tension','Teamwork','Ad hoc chemistry','Chaotic finish','Blood','Lucky 13 gamble','Outside help','Ref bump','Wild swing','Tag miscue','WarGames entrance order','Survivor Series eliminations','WarGames chaos','Bunkhouse rules','Multi-man chaos'];
function formatSavedNotables(log:string){
 const heading='NOTABLE EVENTS:';
 const offset=log.indexOf(heading);
 if(offset<0) return log;
 const before=log.slice(0,offset+heading.length);
 const after=log.slice(offset+heading.length);
 const lines=after.replace(/^\s*\n?/,'').split('\n');
 let inNotables=true;
 const formatted=lines.map(line=>{
  if(!line.trim()){ inNotables=false; return line; }
  if(!inNotables) return line;
  const category=oldNotableCategories.find(c=>line.startsWith(c) && /^[A-Z0-9]/.test(line.slice(c.length)));
  return category?`- ${category}: ${line.slice(category.length)}`:line;
 });
 return before+'\n'+formatted.join('\n');
}
async function copyMatchLog(text:string,button:HTMLButtonElement){
 if(!text) return;
 try{
  if(navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
  else {
   const el=document.createElement('textarea'); el.value=text; el.style.position='fixed'; el.style.opacity='0';
   document.body.appendChild(el); el.select();
   try{ if(!document.execCommand('copy')) throw new Error('Copy unavailable'); } finally{ el.remove(); }
  }
  const original=button.textContent; button.textContent='Copied ✓'; setTimeout(()=>{button.textContent=original;},1400);
 } catch { alert('Clipboard unavailable. Select the log text and copy it manually.'); }
}
function showSpecialResult(logs:string[]){
 lastSpecialLog=logs.map(readableLog).join('\n\n');
 const el=document.getElementById('specialResult');
 if(!el) return;
 el.innerHTML = `<button id="copySpecialLog" class="secondary">Copy Match Log</button><div class="log">${logs.map(x=>`<div class="entry raffle">${x}</div>`).join('')}</div>`;
 el.querySelector<HTMLButtonElement>('#copySpecialLog')?.addEventListener('click',e=>void copyMatchLog(lastSpecialLog,e.currentTarget as HTMLButtonElement));
}

function selectUniverse(id:TerritoryId){
 saveEventCardForTerritory(currentTerritory, eventCard);
 currentTerritory=id;
 advisorRotation=0;
 selectedArchiveId=null;
 currentScreen='engine';
 localStorage.setItem('scSelectedTerritory', id);
 localStorage.setItem('scCurrentScreen', 'engine');
 eventCard = loadEventCardForTerritory(currentTerritory);
 openCardMatchId = null;
 currentMatch=null;
 saveUniverseState();
 render();
}
function renderHome(){
 const choiceCopy:Record<TerritoryId,{era:string; title:string; description:string}>={
  crockett1986:{era:'1986',title:'Crockett Mid-Atlantic',description:'Studio wrestling, regional rivalries and championship chases.'},
  wwf1985_90:{era:'1985–90',title:'WWF / New York',description:'The big-arena era, larger-than-life stars and blockbuster cards.'},
  combined:{era:'Cross-territory',title:'Combined Universe',description:'Bring both rosters together for dream matches and new rivalries.'}
 };
 const universeCards=territories.map(t=>{
  const wrestlerCount = allWrestlers.filter(w=>t.id==='combined'||w.territory===t.id).length;
  const teamCount = playableTeams(t.id).length;
  const managerCount = managers.filter(m=>m.id!=='none' && (m.territory==='both'||m.territory===t.id||t.id==='combined')).length;
  const copy=choiceCopy[t.id];
  return `<button type="button" class="territoryChoice territoryChoice--${t.id}" data-universe="${t.id}">
   <span class="territoryChoiceEra">${copy.era}</span>
   <span class="territoryChoiceTitle">${copy.title}</span>
   <span class="territoryChoiceDescription">${copy.description}</span>
   <span class="territoryChoiceStats"><span><b>${wrestlerCount}</b> Wrestlers</span><span><b>${teamCount}</b> Teams</span><span><b>${managerCount}</b> Managers</span></span>
   <span class="territoryChoiceAction">Enter universe <span aria-hidden="true">→</span></span>
  </button>`;
 }).join('');
 document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
 <main class="app universeLanding">
  <header class="arenaBanner">
   <span class="arenaBuild">${BUILD_LABEL}</span>
   <h1 class="arenaWordmark" aria-label="Squared Circle Helper"><span class="arenaWordmarkMain" aria-hidden="true">SQUARED<span>CIRCLE</span></span><span class="arenaWordmarkHelper" aria-hidden="true">HELPER</span></h1>
  </header>
  <section class="territorySelector" aria-labelledby="territorySelectorHeading">
   <h2 id="territorySelectorHeading">Choose your universe</h2>
   <div class="territoryChoices">${universeCards}</div>
  </section>
 </main>`;
 document.querySelectorAll('[data-universe]').forEach(b=>b.addEventListener('click',()=>selectUniverse((b as HTMLElement).dataset.universe as TerritoryId)));
}

function render(){
 const keepAdvisorOpen=currentView==='cardBuilder'&&!!document.querySelector<HTMLDetailsElement>('.bookingAdvisorCollapsed')?.open;
 pickerEvents?.abort();
 if(currentScreen==='home'){ renderHome(); return; }
 ensureActiveEventCard();
 const r=roster().sort((a,b)=>a.name.localeCompare(b.name));
 const opts=r.map(w=>`<option value="${w.id}">${w.name} — ${w.pp} PP / ${w.qpr}</option>`).join('');
 const teamOpts='<option value="manual">Manual / ad hoc team</option>'+eligibleTagTeams().map(tm=>`<option value="${tm.id}">${tm.name}${tm.rating?` (${tm.rating})`:''}</option>`).join('');
 const managerOpts=managerOptions([]);
 const t=territories.find(x=>x.id===currentTerritory)!;
 const cardPlayback=currentView==='cardBuilder'&&!!bookedFullMatch();
 const nav = currentView==='dashboard'||cardPlayback ? '' : `<nav class="heroNavBar deskNav" aria-label="Territory tools">${deskTools.map(({view,label})=>`<button type="button" class="tab ${currentView===view?'active':''}" data-view="${view}" ${currentView===view?'aria-current="page"':''}>${deskIcon(view)}<span>${label}</span></button>`).join('')}</nav>`;

 let body = '';
 if(currentView==='newMatch') body = renderNewMatchScreen(opts, teamOpts, managerOpts);
 else if(currentView==='cardBuilder'){ eventCard=normalizeEventCardForTerritory(eventCard,currentTerritory); body = `<div class="singlePane">${renderCardBuilder(opts)}</div>`; }
 else if(currentView==='bookingAdvisor'){ eventCard=normalizeEventCardForTerritory(eventCard,currentTerritory); body = `<div class="singlePane">${renderBookingAdvisor(true)}</div>`; }
 else if(currentView==='completedShows') body = `<div class="singlePane">${renderCompletedShows()}</div>`;
 else if(currentView==='rosterView') body = `<div class="singlePane">${renderRosterView()}</div>`;
 else if(currentView==='rankings') body = `<div class="singlePane">${renderRankingsView()}</div>`;
 else if(currentView==='feuds') body = `<div class="singlePane">${renderFeudsView()}</div>`;
 else body = renderDashboard();
 document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
 <div class="app theme-${currentTerritory} ${currentView==='dashboard'?'deskShell':''}">
  <section class="hero deskHeader"><div class="deskHeaderTop"><div><div class="brandline">Squared Circle Helper <span class="buildMarker">${BUILD_LABEL}</span></div><div class="title">${t.name}</div></div>${cardPlayback?'':`<button type="button" class="tab universeReturn" id="backHome">${deskIcon('universe')}<span>Universe Menu</span></button>`}</div>${nav}</section>
  <main class="contentPane">${body}</main>
 </div>`;
 if(keepAdvisorOpen){const panel=document.querySelector<HTMLDetailsElement>('.bookingAdvisorCollapsed');if(panel)panel.open=true;}
 document.getElementById('rotateAdvisor')?.addEventListener('click',()=>{advisorRotation++;render();});
 document.getElementById('backHome')?.addEventListener('click',()=>{saveEventCardForTerritory(currentTerritory,eventCard); currentScreen='home'; localStorage.setItem('scCurrentScreen','home'); currentMatch=null; render();});
 document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{currentView=(b as HTMLElement).dataset.view as AppView; selectedArchiveId=null; localStorage.setItem('scCurrentView',currentView); setupType = currentView==='newMatch' ? setupType : 'none'; render();}));
 document.getElementById('matchType')?.addEventListener('change',()=>{setupType=(document.getElementById('matchType') as HTMLSelectElement).value as SetupType; render();});
 document.getElementById('startSingles')?.addEventListener('click',startSingles);
 document.getElementById('randomSinglesExhibition')?.addEventListener('click',randomizeSinglesExhibition);
 document.getElementById('tagTeamA')?.addEventListener('change',()=>applyTagPreset('tagTeamA','tagA1','tagA2'));
 document.getElementById('tagTeamB')?.addEventListener('change',()=>applyTagPreset('tagTeamB','tagB1','tagB2'));
 document.getElementById('startTag')?.addEventListener('click',startTag);
 document.getElementById('randomTagExhibition')?.addEventListener('click',randomizeTagExhibition);
 document.getElementById('startMultiMan')?.addEventListener('click',()=>startMultiMan(setupType as 'sixManTag'|'eightManTag'|'survivorSeries'|'survivorSeries4'|'survivorSeries5'|'warGames'));
 document.getElementById('randomMultiManExhibition')?.addEventListener('click',randomizeMultiManExhibition);
 document.querySelectorAll('.nextMoveBtn').forEach(b=>b.addEventListener('click',()=>currentMatch&&oneMove(currentMatch)));
 document.querySelectorAll('.autoRunBtn').forEach(b=>b.addEventListener('click',runAuto));
 document.querySelectorAll('.saveResultBtn').forEach(b=>b.addEventListener('click',logCurrentToCard));
 document.getElementById('returnFromBookedFullMatch')?.addEventListener('click',returnFromBookedFullMatch);
 document.getElementById('resetRankings')?.addEventListener('click',resetStoredPoints);
 document.getElementById('cardEventType')?.addEventListener('change',()=>{ saveCardFromForm(); render(); });
 ['cardName','cardDate','cardVenue'].forEach(id=>document.getElementById(id)?.addEventListener('change',()=>saveCardFromForm()));
 document.getElementById('createCard')?.addEventListener('click',createCard);
 document.getElementById('addCardMatch')?.addEventListener('click',addCardMatch);
 document.getElementById('addCardMatchBottom')?.addEventListener('click',addCardMatch);
 document.getElementById('bookCard')?.addEventListener('click',bookCard);
 document.getElementById('bookCardBottom')?.addEventListener('click',bookCard);
 document.getElementById('unlockCard')?.addEventListener('click',unlockCard);
 document.getElementById('unlockCardBottom')?.addEventListener('click',unlockCard);
 document.getElementById('saveCard')?.addEventListener('click',saveCardAndStay);
 document.getElementById('saveCardBottom')?.addEventListener('click',saveCardAndStay);
 document.getElementById('returnFederation')?.addEventListener('click',returnToFederation);
 document.getElementById('startNextShow')?.addEventListener('click',startNextShow);
 document.getElementById('retryShowArchive')?.addEventListener('click',()=>{ archiveCompletedCard(eventCard); render(); });
 document.getElementById('viewCompletedShows')?.addEventListener('click',()=>openCompletedShows(isCardArchived(eventCard)?eventCard.showId:undefined));
 document.getElementById('backToShowHistory')?.addEventListener('click',()=>openCompletedShows());
 document.getElementById('backToCurrentCard')?.addEventListener('click',returnToCurrentCard);
 document.querySelectorAll<HTMLButtonElement>('[data-openshow]').forEach(button=>button.addEventListener('click',()=>openCompletedShows(button.dataset.openshow)));
 document.getElementById('searchCompletedShows')?.addEventListener('input',e=>{
  const query=(e.currentTarget as HTMLInputElement).value.trim().toLowerCase();
  const rows=Array.from(document.querySelectorAll<HTMLElement>('.archiveShowRow'));
  rows.forEach(row=>row.hidden=!(row.textContent||'').toLowerCase().includes(query));
  const empty=document.getElementById('noMatchingShows'); if(empty) empty.hidden=rows.some(row=>!row.hidden);
 });
 document.querySelector<HTMLButtonElement>('#copyArchivedShow')?.addEventListener('click',e=>{
  const show=completedShows.find(x=>x.id===selectedArchiveId&&x.card.territory===currentTerritory);
  if(show) void copyMatchLog(archivedShowText(show),e.currentTarget as HTMLButtonElement);
 });
 document.getElementById('runBattle')?.addEventListener('click',()=>simulateBattleRoyal(getSelectedEntrants(),false));
 document.getElementById('runRumble')?.addEventListener('click',()=>simulateBattleRoyal(shuffleIds(getSelectedEntrants()),true));
 document.getElementById('selectAllEntrants')?.addEventListener('click',()=>{document.querySelectorAll<HTMLInputElement>('.entrantCheck').forEach(c=>c.checked=true)});
 document.getElementById('clearEntrants')?.addEventListener('click',()=>{document.querySelectorAll<HTMLInputElement>('.entrantCheck').forEach(c=>c.checked=false)});
 document.getElementById('random20Entrants')?.addEventListener('click',()=>{const checks=Array.from(document.querySelectorAll<HTMLInputElement>('.entrantCheck')); checks.forEach(c=>c.checked=false); checks.sort(()=>Math.random()-.5).slice(0,20).forEach(c=>c.checked=true)});
 document.querySelectorAll('[data-cardfield]').forEach(el=>{
  const e=el as HTMLSelectElement|HTMLInputElement;
  if(e.dataset.cardfield==='label' && e instanceof HTMLInputElement){
   e.addEventListener('input',()=>{
    const m=eventCard.matches.find(x=>x.id===Number(e.dataset.id));
    if(!m || m.result || isCardBooked()) return;
    m.label=e.value; m.labelMode=e.value.trim()?'custom':'auto';
    if(!m.draft){ m.draft=true; document.querySelector(`[data-scrollmatch="${m.id}"]`)?.remove(); }
    saveUniverseState();
   });
  } else e.addEventListener('change',()=>updateCardMatch(Number(e.dataset.id),e.dataset.cardfield!,e.value));
 });
 document.querySelectorAll('[data-confirmmatch]').forEach(el=>el.addEventListener('click',()=>confirmCardMatch(Number((el as HTMLElement).dataset.confirmmatch))));
 document.querySelectorAll<HTMLButtonElement>('[data-copycardlog]').forEach(el=>el.addEventListener('click',()=>{
  const log=el.closest('.savedResultCard')?.querySelector('.resultLogText')?.textContent;
  if(log) void copyMatchLog(log,el);
 }));
 document.querySelector<HTMLButtonElement>('#copyCurrentLog')?.addEventListener('click',e=>{
  if(currentMatch) void copyMatchLog(currentMatch.logs.map(l=>readableLog(l.html)).join('\n\n'),e.currentTarget as HTMLButtonElement);
 });
 installWrestlerSearch();
 installManagerUpdates();
 document.querySelectorAll<HTMLSelectElement>('[data-roster-manager]').forEach(el=>el.addEventListener('change',()=>setRosterManager(el.dataset.rosterManager||'',el.value)));
 document.querySelectorAll('[data-autolabel]').forEach(el=>el.addEventListener('click',()=>{ const m=eventCard.matches.find(x=>x.id===Number((el as HTMLElement).dataset.autolabel)); if(m && !m.result && !isCardBooked()){ m.draft=true; m.labelMode='auto'; updateAutoLabel(m); openCardMatchId=m.id; saveUniverseState(); render(); } }));
 document.querySelectorAll('[data-cardquick]').forEach(el=>el.addEventListener('click',()=>runCardQuickMatch(Number((el as HTMLElement).dataset.cardquick))));
 document.querySelectorAll('[data-carddelete]').forEach(el=>el.addEventListener('click',()=>deleteCardMatch(Number((el as HTMLElement).dataset.carddelete))));
 document.querySelectorAll('[data-cardmoveup]').forEach(el=>el.addEventListener('click',()=>moveCardMatch(Number((el as HTMLElement).dataset.cardmoveup),-1)));
 document.querySelectorAll('[data-cardmovedown]').forEach(el=>el.addEventListener('click',()=>moveCardMatch(Number((el as HTMLElement).dataset.cardmovedown),1)));
 document.querySelectorAll('[data-cardentrant]').forEach(el=>el.addEventListener('change',()=>{ const e=el as HTMLInputElement; toggleCardEntrant(Number(e.dataset.cardentrant), e.value, e.checked); }));
 document.querySelectorAll('[data-cardrandomentrants]').forEach(el=>el.addEventListener('click',()=>randomizeCardEntrants(Number((el as HTMLElement).dataset.cardrandomentrants))));
 document.querySelectorAll('[data-cardclearentrants]').forEach(el=>el.addEventListener('click',()=>clearCardEntrants(Number((el as HTMLElement).dataset.cardclearentrants))));
 document.querySelectorAll<HTMLDetailsElement>('.bookingMatchDetails').forEach(d=>d.addEventListener('toggle',()=>{ if(d.open){ const article=d.closest<HTMLElement>('.bookingMatchCard'); const id=article?.id.replace('card-match-',''); openCardMatchId=id?Number(id):openCardMatchId; document.querySelectorAll<HTMLDetailsElement>('.bookingMatchDetails').forEach(other=>{ if(other!==d) other.open=false; }); } }));
 document.querySelectorAll('[data-scrollmatch]').forEach(el=>el.addEventListener('click',()=>{ const target=document.getElementById(`card-match-${(el as HTMLElement).dataset.scrollmatch}`); target?.scrollIntoView({behavior:'smooth',block:'start'}); const details=target?.querySelector<HTMLDetailsElement>('.bookingMatchDetails'); if(details){ document.querySelectorAll<HTMLDetailsElement>('.bookingMatchDetails').forEach(other=>{ if(other!==details) other.open=false; }); details.open=true; openCardMatchId=Number((el as HTMLElement).dataset.scrollmatch); } }));
 document.querySelectorAll('[data-relation]').forEach(el=>el.addEventListener('change',()=>{ const e=el as HTMLInputElement; setRelation(e.dataset.wrestler || '', e.dataset.relation as 'allies'|'enemies', e.value); }));
 document.getElementById('addFeud')?.addEventListener('click',addFeudFromForm);
 document.querySelectorAll('[data-feudfield]').forEach(el=>el.addEventListener('change',()=>{ const e=el as HTMLInputElement; updateFeud(e.dataset.feudid || '', e.dataset.feudfield as 'heat'|'note', e.value); }));
 document.querySelectorAll('[data-feudtoggle]').forEach(el=>el.addEventListener('click',()=>{ const id=(el as HTMLElement).dataset.feudtoggle || ''; const f=feuds.find(x=>x.id===id); if(f) updateFeud(id,'active',!f.active); }));
 document.querySelectorAll<HTMLElement>('[data-applysuggestion]').forEach(el=>el.addEventListener('click',()=>{const s=displayedSuggestions[Number(el.dataset.applysuggestion)];if(s)addAdvisorSuggestion(s);}));
 document.getElementById('suggestMatchOrder')?.addEventListener('click',applySuggestedOrder);
 document.getElementById('manualSaveUniverse')?.addEventListener('click',()=>{ saveUniverseState(); alert('Universe saved on this device.'); render(); });
 document.getElementById('exportUniverse')?.addEventListener('click',exportUniverseBackup);
 document.getElementById('resetUniverseSave')?.addEventListener('click',resetUniverseSave);
 document.getElementById('importUniverseFile')?.addEventListener('change',()=>{ const input=document.getElementById('importUniverseFile') as HTMLInputElement; const file=input.files?.[0]; if(file) importUniverseBackup(file); });

}

function installWrestlerSearch(){
 pickerEvents?.abort();
 pickerEvents=new AbortController();
 const signal=pickerEvents.signal;
 const selector='select[data-cardfield="a"],select[data-cardfield="b"],select[data-cardfield^="team"]:not([data-cardfield$="Preset"]),#wrestlerA,#wrestlerB,#tagA1,#tagA2,#tagB1,#tagB2,select[id^="multiA"],select[id^="multiB"],#feudA,#feudB';
 document.querySelectorAll<HTMLSelectElement>(selector).forEach((select,index)=>{
  const wrapper=document.createElement('div'); wrapper.className='wrestlerPicker';
  const input=document.createElement('input');
  input.type='text'; input.className='wrestlerPickerInput'; input.placeholder='Search or select wrestler…';
  input.autocomplete='off'; input.spellcheck=false;
  input.id=`wrestler-picker-${select.id||(select.dataset.id&&select.dataset.cardfield?`${select.dataset.id}-${select.dataset.cardfield}`:index)}`;
  const label=select.parentElement?.querySelector('label');
  if(label) label.htmlFor=input.id;
  input.setAttribute('aria-label',label?.textContent||'Select wrestler');
  input.setAttribute('role','combobox'); input.setAttribute('aria-autocomplete','list');
  input.setAttribute('aria-expanded','false');
  const list=document.createElement('div'); list.className='wrestlerPickerOptions'; list.id=input.id+'-options'; list.hidden=true; list.setAttribute('role','listbox');
  list.setAttribute('aria-label',label?.textContent||'Wrestlers'); input.setAttribute('aria-controls',list.id);
  const arrow=document.createElement('span'); arrow.className='wrestlerPickerArrow'; arrow.textContent='▾'; arrow.setAttribute('aria-hidden','true');
  select.before(wrapper); wrapper.append(input,arrow,list); select.hidden=true; select.tabIndex=-1;
  const source=Array.from(select.options).filter(o=>!o.disabled && !(o.parentElement instanceof HTMLOptGroupElement && o.parentElement.disabled));
  let visible:HTMLOptionElement[]=[]; let active=-1;
  let open=false; let interacting=false;
  const selectedText=()=>select.value ? (select.selectedOptions[0]?.text||'').split(' — ')[0] : '';
  const close=()=>{ open=false; interacting=false; list.hidden=true; input.setAttribute('aria-expanded','false'); input.removeAttribute('aria-activedescendant'); input.value=selectedText(); };
  const setActive=(i:number,scroll=false)=>{
   active=i;
   Array.from(list.querySelectorAll<HTMLElement>('[role="option"]')).forEach((row,j)=>row.classList.toggle('active',j===active));
   const row=list.querySelectorAll<HTMLElement>('[role="option"]')[active];
   if(row){ input.setAttribute('aria-activedescendant',row.id); if(scroll) row.scrollIntoView({block:'nearest'}); }
   else input.removeAttribute('aria-activedescendant');
  };
  const choose=(option:HTMLOptionElement,keyboard=false)=>{
   const changed=select.value!==option.value;
   select.value=option.value; close();
   if(changed) select.dispatchEvent(new Event('change',{bubbles:true}));
   if(keyboard && !input.isConnected) document.getElementById(input.id)?.focus({preventScroll:true});
  };
  const draw=(query:string)=>{
   const q=query.trim().toLowerCase();
   visible=source.filter(o=>o.value ? o.text.toLowerCase().includes(q) : !q && !!select.value);
   list.replaceChildren();
   visible.forEach((option,i)=>{
    const row=document.createElement('div'); row.className='wrestlerPickerOption'; row.id=list.id+'-'+i;
    row.setAttribute('role','option'); row.setAttribute('aria-selected',String(option.value===select.value));
    const [name,...meta]=option.text.split(' — ');
    const title=document.createElement('span'); title.className='wrestlerPickerName'; title.textContent=option.value?name:'Clear selection';
    row.append(title);
    if(meta.length){ const detail=document.createElement('small'); detail.textContent=meta.join(' — '); row.append(detail); }
    row.addEventListener('mousedown',e=>e.preventDefault());
    row.addEventListener('click',()=>choose(option));
    list.append(row);
   });
   if(!visible.length){ const empty=document.createElement('div'); empty.className='wrestlerPickerEmpty'; empty.setAttribute('role','status'); empty.textContent='No wrestlers found'; list.append(empty); }
   setActive(q?0:visible.findIndex(o=>o.value===select.value));
  };
  const show=(q:string)=>{ open=true; list.hidden=false; input.setAttribute('aria-expanded','true'); draw(q); };
  input.value=selectedText();
  input.addEventListener('focus',()=>input.select());
  input.addEventListener('click',()=>{ if(!open){ input.select(); show(''); } });
  input.addEventListener('input',()=>show(input.value));
  input.addEventListener('keydown',e=>{
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault(); if(!open) show('');
    if(visible.length) setActive(active<0?(e.key==='ArrowDown'?0:visible.length-1):Math.max(0,Math.min(visible.length-1,active+(e.key==='ArrowDown'?1:-1))),true);
   } else if(e.key==='Enter' && open){ e.preventDefault(); if(visible[active]) choose(visible[active],true); }
   else if(e.key==='Escape' && open){ e.preventDefault(); close(); }
   else if(e.key==='Tab') close();
  });
  list.addEventListener('pointerdown',()=>{interacting=true;});
  list.addEventListener('pointerup',()=>{interacting=false;});
  list.addEventListener('pointercancel',()=>{interacting=false;});
  input.addEventListener('blur',()=>{ if(!interacting) close(); });
  // An outside tap always dismisses; pointer handling lets touch users scroll and tap the options.
  document.addEventListener('pointerdown',e=>{ if(open && !wrapper.contains(e.target as Node)) close(); },{signal});
  select.addEventListener('sch-picker-sync',close);
  select.addEventListener('change',close);
 });
 document.querySelectorAll<HTMLElement>('.entrantChecklist,.cardEntrantChecklist').forEach(list=>{
  const search=document.createElement('input'); search.type='search'; search.className='wrestlerSearch'; search.placeholder='Search entrants…'; search.setAttribute('aria-label','Search entrants');
  list.before(search); search.addEventListener('input',()=>{const q=search.value.trim().toLowerCase(); list.querySelectorAll<HTMLElement>('label').forEach(row=>row.hidden=!(row.textContent||'').toLowerCase().includes(q));});
 });
}
// Functional monochrome navigation icons. Labels remain visible and accessible.
type DeskIcon = AppView | 'backup' | 'universe';
const deskTools:{view:AppView;label:string}[]=[
 {view:'dashboard',label:'Promoter’s Desk'},
 {view:'newMatch',label:'New Match'},
 {view:'cardBuilder',label:'Book Show'},
 {view:'bookingAdvisor',label:'Booking Advisor'},
 {view:'completedShows',label:'Completed Shows'},
 {view:'rosterView',label:'Roster'},
 {view:'rankings',label:'Rankings'},
 {view:'feuds',label:'Feuds'}
];
function deskIcon(icon:DeskIcon){
 const art:Record<DeskIcon,string>={
  dashboard:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12"/>',
  newMatch:'<path d="M3 3h18v15H3zM3 7h18M3 11h18M3 15h18M3 18v3M21 18v3"/><path d="M3 2v3M21 2v3"/>',
  cardBuilder:'<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M8 10h8M8 14h8M8 18h5"/>',
  bookingAdvisor:'<path d="M4 5h9M4 10h16M4 15h9M4 20h16M16 3l1.5 2.5L20 7l-2.5 1.5L16 11l-1.5-2.5L12 7l2.5-1.5z"/>',
  completedShows:'<path d="M3 7h18v14H3zM2 3h20v4H2zM9 11h6"/><path d="m9 16 2 2 4-4"/>',
  rosterView:'<circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M17 12a5 5 0 0 1 4 5v3"/>',
  rankings:'<path d="M3 21h18M5 21v-7h4v7M10 21V9h4v12M15 21V3h4v18"/><path d="M3 9l4-4"/>',
  feuds:'<path d="m3 5 6 6-4 4 6 6M21 5l-6 6 4 4-6 6M3 5h5M3 5v5M21 5h-5M21 5v5"/>',
  backup:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v7h10V3M7 21v-7h10v7M14 5v3"/>',
  universe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 4 5.5 4 9s-1.5 6.5-4 9c-2.5-2.5-4-5.5-4-9s1.5-6.5 4-9z"/>'
 };
 return `<svg class="deskIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${art[icon]}</svg>`;
}

function renderDashboard(){
 const available=roster();
 const rosterIds=new Set(available.map(w=>w.id));
 const ranked=territoryRankedWrestlers(currentTerritory);
 const archives=showsForTerritory(completedShows,currentTerritory);
 const rivalries=activeFeuds().filter(f=>rosterIds.has(f.a)&&rosterIds.has(f.b));
 const confirmed=eventCard.matches.filter(m=>!m.draft).length;
 const finished=eventCard.matches.filter(m=>!!m.result).length;
 const complete=isCompletedCard(eventCard);
 const booked=eventCard.status==='booked';
 const status=complete?'Complete':booked?'Booked':'Building';
 const progress=confirmed ? `${finished}/${confirmed} matches completed` : 'No confirmed matches yet';
 const showAction=complete?'View show results':booked?'Resume booked show':'Book show';
 const tile=(view:AppView,label:string,headline:string,detail:string)=>`<button type="button" data-view="${view}" class="deskTile deskTile--${view}">
  <span class="deskTileTop"><span class="deskTileIcon">${deskIcon(view)}</span><span class="deskArrow" aria-hidden="true">↗</span></span>
  <span class="deskTileLabel">${label}</span><span class="deskTileHeadline">${escapeHtml(headline)}</span><span class="deskTileDetail">${escapeHtml(detail)}</span>
 </button>`;
 return `<div class="promoterDesk">
  <button type="button" class="deskFeature" data-view="cardBuilder">
   <span class="deskFeatureContent">
    <span class="deskFeatureTop"><span class="deskFeatureCaption">${deskIcon('cardBuilder')} Current show</span><span class="deskShowStatus deskShowStatus--${status.toLowerCase()}">${status}</span></span>
    <strong class="deskFeatureTitle">${escapeHtml(eventCard.name||'Untitled show')}</strong>
    <span class="deskFeatureMeta">${escapeHtml(eventCard.date||'Date TBD')} · ${escapeHtml(eventCard.eventType)}<span class="deskFeatureVenue">${escapeHtml(eventCard.venue||'Venue TBD')}</span></span>
    <span class="deskFeatureProgress">${progress}</span>
    <span class="deskFeatureAction">${showAction} <span aria-hidden="true">→</span></span>
   </span>
  </button>
  <div class="deskTools">
   ${tile('newMatch','New Match','Step into the ring','Quick matches and full simulations')}
   ${tile('bookingAdvisor','Booking Advisor','Plan your next show','Storyline follow-ups, tag teams and fresh matchups')}
   ${tile('completedShows','Completed Shows',archiveLoadFailed?'History unavailable':`${archives.length} completed ${archives.length===1?'show':'shows'}`,archives.length&&!archiveLoadFailed?`Latest: ${archives[0].card.date}`:'Review past results and match logs')}
   ${tile('rosterView','Roster',`${available.length} wrestlers`,`${eligibleTagTeams().length} teams · ${eligibleManagers().filter(m=>m.id!=='none').length} managers`)}
   ${tile('rankings','Rankings',ranked[0]?ranked[0].name:'No ranked wrestlers',ranked[0]?`#1 singles · ${ranked[0].pp} PP`:'Singles and tag team rankings')}
   ${tile('feuds','Feuds',`${rivalries.length} active ${rivalries.length===1?'rivalry':'rivalries'}`,'Manage feud heat and storylines')}
   <details class="deskBackup"><summary class="deskTile deskTile--backup"><span class="deskTileTop"><span class="deskTileIcon">${deskIcon('backup')}</span><span class="deskArrow deskBackupArrow" aria-hidden="true">⌄</span></span><span class="deskTileLabel">Save &amp; Backup</span><span class="deskTileHeadline">Universe data</span><span class="deskTileDetail">Save, export or import backups</span></summary>${renderSavePanel()}</details>
  </div>
 </div>`;
}

function commonMatchOptions(managerOpts:string){
 return `<div class="formrow"><div><label>Play Mode</label><select id="simMode"><option value="full" selected>Full Sim / Playable</option><option value="quick">Quick Match</option></select></div><div><label>Match Rules</label><select id="matchRule">${ruleOptions()}</select></div></div><div class="formrow"><div><label>Time Limit</label><select id="timeLimit"><option value="5">5 Minutes</option><option value="10">10 Minutes</option><option value="15">15 Minutes</option><option value="20">20 Minutes</option><option value="30" selected>30 Minutes</option><option value="45">45 Minutes</option><option value="60">60 Minutes</option><option value="-1">No Time Limit</option></select></div><div><label>Pin Chart</label><select id="pinMode"><option value="standard">Standard</option><option value="optionB">Option B / Blitzkrieg</option></select></div></div><div class="formrow"><div><label>Match Status</label><select id="matchStatus"><option value="exhibition" selected>Exhibition — no ranking change</option><option value="official">Official — update PP/RP</option></select></div><div><label>Rules Note</label><div class="staticField">Quick Match gives an instant result; Full Sim keeps the move-by-move engine.</div></div></div>`;
}

function renderNewMatchScreen(opts:string, teamOpts:string, managerOpts:string){
 const selector = `<div class="card"><h2>New Match</h2><label>Match Type</label><select id="matchType"><option value="none" ${setupType==='none'?'selected':''}>Choose match type...</option><option value="singles" ${setupType==='singles'?'selected':''}>Singles Match</option><option value="tag" ${setupType==='tag'?'selected':''}>Tag Team Match</option><option value="sixManTag" ${setupType==='sixManTag'?'selected':''}>6-Man Tag</option><option value="eightManTag" ${setupType==='eightManTag'?'selected':''}>8-Man Tag</option><option value="survivorSeries4" ${setupType==='survivorSeries4'||setupType==='survivorSeries'?'selected':''}>Survivor Series 4 vs 4</option>
<option value="survivorSeries5" ${setupType==='survivorSeries5'?'selected':''}>Survivor Series 5 vs 5</option><option value="battleRoyal" ${setupType==='battleRoyal'?'selected':''}>Battle Royal</option><option value="royalRumble" ${setupType==='royalRumble'?'selected':''}>Royal Rumble</option><option value="tagBattleRoyal" ${setupType==='tagBattleRoyal'?'selected':''}>Tag Team Battle Royal</option><option value="bunkhouseBattleRoyal" ${setupType==='bunkhouseBattleRoyal'?'selected':''}>Bunkhouse Battle Royal</option><option value="warGames" ${setupType==='warGames'?'selected':''}>WarGames</option></select></div>`;
 let setup = `<div class="card empty"><h2>Match Setup</h2><p>Choose a match type above and the correct dropdowns will appear here.</p></div>`;
 if(setupType==='singles') setup = `<div class="card"><h2>Singles Match Setup</h2>${commonMatchOptions(managerOpts)}<div class="formrow"><div><label>Wrestler A</label><select id="wrestlerA">${opts}</select></div><div><label>Start Level</label><select id="levelA">${[0,1,2,3,4,5].map(n=>`<option value="${n}">Level ${n}</option>`).join('')}</select></div></div><div class="formrow"><div><label>Wrestler B</label><select id="wrestlerB">${opts}</select></div><div><label>Start Level</label><select id="levelB">${[0,1,2,3,4,5].map(n=>`<option value="${n}">Level ${n}</option>`).join('')}</select></div></div><div class="formrow"><div><label>Manager A</label><select id="managerA">${managerOpts}</select></div><div><label>Manager B</label><select id="managerB">${managerOpts}</select></div></div><div class="formrow"><button class="secondary" id="randomSinglesExhibition">Random Exhibition</button><button id="startSingles">Start Singles Match</button></div>${renderMatchControls()}</div>`;
 if(setupType==='tag') setup = `<div class="card"><h2>Tag Team Match Setup</h2><div class="tiny">Choose an official book team to auto-fill both wrestlers, or leave it on Manual / ad hoc team and pick any two singles.</div>${commonMatchOptions(managerOpts)}<div class="formrow"><div><label>Team A Preset</label><select id="tagTeamA">${teamOpts}</select></div><div><label>Team B Preset</label><select id="tagTeamB">${teamOpts}</select></div></div><div class="formrow"><div><label>Team A - Wrestler 1</label><select id="tagA1">${opts}</select></div><div><label>Team A - Wrestler 2</label><select id="tagA2">${opts}</select></div></div><div class="formrow"><div><label>Team B - Wrestler 1</label><select id="tagB1">${opts}</select></div><div><label>Team B - Wrestler 2</label><select id="tagB2">${opts}</select></div></div><div class="formrow"><div><label>Team A Manager</label><select id="tagManagerA">${managerOpts}</select></div><div><label>Team B Manager</label><select id="tagManagerB">${managerOpts}</select></div></div><div><label>Team Start Level</label><select id="tagLevel">${[0,1,2,3,4,5].map(n=>`<option value="${n}">Level ${n}</option>`).join('')}</select></div><div class="formrow"><button class="secondary" id="randomTagExhibition">Random Exhibition Teams</button><button id="startTag">Start Tag Team Match</button></div>${renderMatchControls()}</div>`;
 if(setupType==='sixManTag' || setupType==='eightManTag' || setupType==='survivorSeries' || setupType==='survivorSeries4' || setupType==='survivorSeries5' || setupType==='warGames'){
  let count = 3;

  if(
    setupType==='eightManTag' ||
    setupType==='warGames' ||
    setupType==='survivorSeries4' ||
    setupType==='survivorSeries'
  ) count = 4;

  if(setupType==='survivorSeries5') count = 5;

  const title =
    setupType==='sixManTag' ? '6-Man Tag Setup' :
    setupType==='eightManTag' ? '8-Man Tag Setup' :
    setupType==='survivorSeries5' ? 'Survivor Series 5 vs 5 Setup' :
    (setupType==='survivorSeries4' || setupType==='survivorSeries')
      ? 'Survivor Series 4 vs 4 Setup'
      : 'WarGames Setup';
  const aRows=Array.from({length:count},(_,i)=>`<div><label>Team A - Wrestler ${i+1}</label><select id="multiA${i+1}">${opts}</select></div>`).join('');
  const bRows=Array.from({length:count},(_,i)=>`<div><label>Team B - Wrestler ${i+1}</label><select id="multiB${i+1}">${opts}</select></div>`).join('');
  setup = `<div class="card"><h2>${title}</h2><div class="tiny">Book-referenced multi-man tag option. Uses quick resolution for now, with match notes and notable events preserved.</div>${commonMatchOptions(managerOpts)}<div class="formrow multiSelectGrid">${aRows}</div><div class="formrow multiSelectGrid">${bRows}</div><div class="formrow"><div><label>Team A Manager</label><select id="multiManagerA">${managerOpts}</select></div><div><label>Team B Manager</label><select id="multiManagerB">${managerOpts}</select></div></div><div class="formrow"><button class="secondary" id="randomMultiManExhibition">Random Exhibition Teams</button><button id="startMultiMan">Start ${title.replace(' Setup','')}</button></div>${renderMatchControls()}</div>`;
}
if(setupType==='battleRoyal' || setupType==='royalRumble' || setupType==='tagBattleRoyal' || setupType==='bunkhouseBattleRoyal') {
  setup = renderSpecial(opts).replace('Battle Royal / Royal Rumble', setupType==='tagBattleRoyal'?'Tag Team Battle Royal':setupType==='bunkhouseBattleRoyal'?'Bunkhouse Battle Royal':'Battle Royal / Royal Rumble').replace('Sim Battle Royal', setupType==='battleRoyal'||setupType==='tagBattleRoyal'||setupType==='bunkhouseBattleRoyal'?'Start Battle Royal':'Sim Battle Royal').replace('Sim Royal Rumble', setupType==='royalRumble'?'Start Royal Rumble':'Sim Royal Rumble');
  return `<div class="specialScreen"><div class="specialSelector">${selector}</div>${setup}</div>`;
}
 return `<div class="grid"><div>${selector}${setup}</div><div>${renderMatch()}</div></div>`;
}

function renderRosterView(){
 const wrestlers=roster().sort((a,b)=>a.name.localeCompare(b.name)).map((w,i)=>{
  const rel=relationFor(w.id);
  const history=historyForWrestler(w.id);
  const historyHtml=history.length ? history.map(h=>`<div class="matchHistoryRow"><strong>${h.date||h.eventName||'Saved Match'}</strong><span>${escapeHtml(h.matchType)}${h.official===false?' · Exhibition':''} · ${escapeHtml(h.result)}${h.rating?` · ${h.rating.toFixed(2)}★`:''}</span></div>`).join('') : '<div class="tiny">No saved match results yet.</div>';
  return `<div class="rosterSheet"><div class="rosterHead"><strong>${w.name}</strong><span>${w.pp} PP · ${w.qpr} · BR ${w.brAdj>=0?'+':''}${w.brAdj}</span></div><div class="formrow compact"><div><label>Permanent Manager</label><select data-roster-manager="${w.id}">${managerOptions([w.id],managerAssignments[currentTerritory]?.[w.id]||'auto',true)}</select></div><div><label>Ally(s)</label><input data-relation="allies" data-wrestler="${w.id}" value="${escapeHtml(rel.allies)}" placeholder="Comma-separated allies"></div><div><label>Enemy(s)</label><input data-relation="enemies" data-wrestler="${w.id}" value="${escapeHtml(rel.enemies)}" placeholder="Comma-separated enemies"></div></div><details class="matchHistory"><summary>Match Results (${history.length})</summary>${historyHtml}</details></div>`;
 }).join('');
 const teams=territoryRankedTeams(currentTerritory).map((t,i)=>`<div class="dbRow"><strong>#${i+1} ${t.name}</strong><span>${t.rating||'D'} · ${t.rankingPoints?`${t.rankingPoints} RP · `:''}${t.members.map(id=>byId(id)?.name||id.replace(/^w-/,'').replace(/-/g,' ').replace(/\b\w/g,c=>c.toUpperCase())+' (missing roster entry)').join(' & ')}${playableTeams(currentTerritory).includes(t)?'':' · Not playable'}</span></div>`).join('');
 const mgrs=eligibleManagers().filter(m=>m.id!=='none').map(m=>`<div class="dbRow"><strong>${m.name}</strong><span>${m.stable.join(', ') || 'No stable listed'}</span></div>`).join('');
 return `<div class="card"><h2>Roster View</h2><div class="tiny">${roster().length} wrestlers · ${eligibleTagTeams().length} official teams · ${eligibleManagers().filter(m=>m.id!=='none').length} managers. Manager assignments and allies/enemies are saved for future matches. Choose No Manager to override a stable default.</div><h3>Wrestler Sheets</h3><div class="dbList rosterSheets tall">${wrestlers}</div><h3>Official Teams</h3><div class="dbList">${teams||'<div class="tiny">No official teams loaded.</div>'}</div><h3>Managers / Stables</h3><div class="dbList">${mgrs||'<div class="tiny">No managers loaded.</div>'}</div></div>`;
}

function renderRankingsView(){
 return renderDatabase();
}


// Feud indicators are derived from the existing promoter-controlled heat, never
// from a speculative storyline suggestion or from an individual PP rating.
function feudHeatForSides(a:string[],b:string[]){
 return activeFeuds().filter(f=>(a.includes(f.a)&&b.includes(f.b))||(a.includes(f.b)&&b.includes(f.a)))
  .reduce((heat,f)=>Math.max(heat,Number.isFinite(f.heat)?cap(Math.round(f.heat),1,10):0),0);
}
function heatClass(heat:number){return heat>=8?'red-hot':heat>=6?'heated':heat>=4?'simmering':'developing';}
function heatIndicator(heat:number){
 const level=heat>=8?'Red-hot':heat>=6?'Heated':heat>=4?'Simmering':'Developing';
 return `<span class="rivalryFlag heat--${heatClass(heat)}"><span>${level} feud · ${heat}/10</span><span class="heatMeter" aria-hidden="true">${Array.from({length:10},(_,i)=>`<i class="${i<heat?'filled':''}"></i>`).join('')}</span></span>`;
}
function sameSide(a:string[],b:string[]){return a.length===b.length&&[...a].sort().join('|')===[...b].sort().join('|');}
function rivalryIndicator(a:string[],b:string[],stories:AdvisorSuggestion[]){
 const heat=feudHeatForSides(a,b);
 if(heat)return {className:`heat--${heatClass(heat)}`,markup:heatIndicator(heat)};
 const story=stories.some(s=>{
  const sa=s.teamA||[s.a],sb=s.teamB||[s.b];
  return (sameSide(a,sa)&&sameSide(b,sb))||(sameSide(a,sb)&&sameSide(b,sa));
 });
 return story?{className:'story-opportunity',markup:'<span class="rivalryFlag story-opportunity">Storyline opportunity</span>'}:{className:'',markup:''};
}
function renderFeudsView(){
 // Feuds are created by the promoter.
 const opts=roster().sort((a,b)=>a.name.localeCompare(b.name)).map(w=>`<option value="${w.id}">${w.name}</option>`).join('');
 const rows=feuds.filter(feudInUniverse).map(f=>`<div class="feudRow ${f.active!==false?'heat--'+heatClass(f.heat):'inactive'}"><div><strong>${wrestlerName(f.a)} vs ${wrestlerName(f.b)}</strong><span>${escapeHtml(f.note || 'No note')} · ${f.active!==false?'Active':'Inactive'}</span>${f.active!==false?heatIndicator(cap(Math.round(f.heat),1,10)):''}</div><div><label>Heat</label><input type="number" min="1" max="10" data-feudfield="heat" data-feudid="${f.id}" value="${f.heat}"></div><div><label>Note</label><input data-feudfield="note" data-feudid="${f.id}" value="${escapeHtml(f.note||'')}"></div><button class="secondary" data-feudtoggle="${f.id}">${f.active!==false?'Deactivate':'Activate'}</button></div>`).join('');
 return `<div class="card"><h2>Feuds</h2><p class="tiny">Track feud heat from 1–10. High-heat feuds are prioritized by the Booking Advisor, especially for Premium TV and PPV cards.</p><div class="formrow"><div><label>Wrestler A</label><select id="feudA">${opts}</select></div><div><label>Wrestler B</label><select id="feudB">${opts}</select></div></div><div class="formrow"><div><label>Heat</label><input id="feudHeat" type="number" min="1" max="10" value="6"></div><div><label>Note</label><input id="feudNote" placeholder="Why this feud matters"></div></div><button id="addFeud" class="wide">Add Feud</button><h3>Active Feud Board</h3><div class="dbList tall">${rows || '<div class="tiny">No feuds yet.</div>'}</div></div>`;
}

function renderMatchControls(){
 const disabled = currentMatch ? '' : ' disabled';
 return `<div class="quickControls"><div class="formrow"><button class="secondary nextMoveBtn"${disabled}>Next Move</button><button class="secondary autoRunBtn"${disabled}>Auto-Sim Match</button></div><button class="wide secondary saveResultBtn"${disabled}>Save Current Result to Card</button></div>`;
}

function renderSideCard(s:SideState, legal:boolean){ return `<div class="wcard ${legal?'legal':'apron'}"><h3>${s.wrestler.name}${legal?' <span class="legalBadge">LEGAL</span>':''}</h3><div class="bar"><span style="width:${cap((s.currentPP/s.startPP)*100,0,100)}%"></span></div><p>${s.currentPP} / ${s.startPP} PP · Def Lvl ${defensiveLevel(s)} · Start Lvl ${s.startLevel}</p><span class="pill">${s.wrestler.qpr}</span><span class="pill">BR ${s.wrestler.brAdj>=0?'+':''}${s.wrestler.brAdj}</span>${s.blood?'<span class="pill red">Bloodied</span>':''}</div>`; }
function renderTeam(team:TeamState){ const tpl=teamTemplateByName(team.name); return `<div class="teamBox"><h3>${team.name}</h3><div class="tiny">${team.official?`Official ${tpl?.rating||''}-rated tag team${tpl?.rankingPoints?` · ${tpl.rankingPoints} RP`:''}`:'Ad hoc team'} · Breakups left: ${team.breakups} · Finisher: ${team.finisher}</div><div class="teamMembers">${team.members.map((s,i)=>renderSideCard(s, team.active===i)).join('')}</div></div>`; }
function renderMatch(){
 if(!currentMatch) return `<div class="card empty"><h2>Playable Match Engine</h2><p>Choose wrestlers, set a time limit, and start a singles or tag team match. This includes control rolls, moves, PP, setup pins, finishers, tag saves, hot tags, raffle events, time-limit draws, and star ratings.</p><div class="roster-count">${roster().length}</div><div class="tiny">wrestlers available in this territory</div></div>`;
 const m=currentMatch, remain=m.moveLimit>=9999?'∞':String(Math.max(0,m.moveLimit-m.movesUsed));
 const competitors=m.tag?`<div class="tagTeams">${renderTeam(m.tag.teamA)}${renderTeam(m.tag.teamB)}</div>`:`<div class="wrestlers">${[m.a,m.b].map(s=>renderSideCard(s,true)).join('')}</div>`;
 return `<div class="card"><div class="scoreboard"><div class="stat"><label>Elapsed</label><div class="big">${fmtTime(m.movesUsed)}</div></div><div class="stat"><label>Moves Remaining</label><div class="big">${remain}</div></div><div class="stat"><label>Result</label><div class="big">${m.result?m.winner||'Draw':'Live'}</div></div></div>${competitors} ${matchAttendanceText(m)?`<div class="ringsideLine">Ringside · ${escapeHtml(matchAttendanceText(m))}</div>`:''}<div class="matchLogToolbar"><button id="copyCurrentLog" class="secondary">Copy Match Log</button></div><div class="log">${m.logs.map(l=>`<div class="entry ${l.cls||''}">${l.html}</div>`).join('')}</div></div>`;
}
function renderBookingAdvisor(dedicated=false){
 const locked=isCardBooked()||isShowComplete();
 const count=eventCard.matches.filter(m=>!m.draft).length;
 const header=dedicated?`<header class="bookingHero advisorPageHeader"><div><span class="eyebrow">${escapeHtml(eventCard.name||'Untitled show')}</span><h2>Booking Advisor</h2><div class="bookingHeroMeta">${escapeHtml(eventCard.date||'Date TBD')} · ${escapeHtml(eventCard.eventType)}</div></div><div class="advisorPageActions"><div class="bookingHeroCount"><strong>${count}</strong><span>confirmed</span></div><button class="secondary" data-view="cardBuilder">View current card →</button></div></header>`:'';
 if(locked){
  displayedSuggestions=[];
  return dedicated?`<div class="bookingSheetPage">${header}<section class="advisorPanel dedicatedAdvisor"><p>${isShowComplete()||eventCard.status==='complete'?'This show is complete. Open the current card to start the next show.':'This card is booked. Open the current card to run it or unlock it for editing.'}</p></section></div>`:'';
 }
 const suggestions=displayedSuggestions=makeSuggestedMatches();
 const warnings=overexposureWarnings();
 const scheduling = currentTerritory==='wwf1985_90'
  ? 'WWF: rotate major arenas like MSG, Boston Garden, Philadelphia Spectrum, Maple Leaf Gardens, Kiel Auditorium, and L.A. Sports Arena. One primary card at a time keeps the game manageable.'
  : currentTerritory==='crockett1986'
   ? 'Crockett: plan one or two weeks at a time, build toward a fourth-week supershow, and avoid giving away the biggest PPV matchup too often on house shows.'
   : 'Combined: use territory logic based on the active card. Protect marquee matches for big shows while using TV/house shows to build contenders.';
 const warnBlock=warnings.length?`<div class="advisorWarnings"><strong>Overexposure warnings</strong>${warnings.map(w=>`<div>${escapeHtml(w)}</div>`).join('')}</div>`:'';
 const row=(s:AdvisorSuggestion)=>{
  const indicator=rivalryIndicator(s.teamA||[s.a],s.teamB||[s.b],s.kind==='story'||s.kind==='rematch'||s.kind==='relation'?[s]:[]);
  return `<div class="suggestionRow ${s.kind} ${indicator.className}"><div><strong>${escapeHtml(s.title)}</strong><span>${escapeHtml(s.reason)}${s.rule&&s.rule!=='Standard'&&!s.reason.includes(s.rule)?' · '+escapeHtml(s.rule):''}</span>${indicator.markup}</div><button class="secondary" data-applysuggestion="${suggestions.indexOf(s)}">Add</button></div>`;
 };
 const stories=suggestions.filter(isStorySuggestion);
 const others=suggestions.filter(s=>!isStorySuggestion(s));
 const tags=others.filter(s=>s.kind==='tag');
 const singles=others.filter(s=>s.kind!=='tag');
 const section=(title:string,items:AdvisorSuggestion[])=>items.length?`<section class="advisorGroup"><h4>${title}</h4><div class="suggestionList">${items.map(row).join('')}</div></section>`:'';
 const sugBlock=section('Storyline opportunities',stories)+section('Tag team matches',tags)+section('Singles matches',singles);
 const content=`<div class="scheduleHelper"><strong>Territory Scheduling Helper</strong><span>${scheduling}</span></div>${warnBlock}<div class="advisorRefreshRow"><span class="tiny">Based on current rankings, recent results and the confirmed lineup.</span><button id="rotateAdvisor" class="secondary">Refresh Suggestions</button></div>${sugBlock || '<div class="tiny">No fresh eligible matchups for this lineup. You can still book any matchup manually.</div>'}`;
 return dedicated?`<div class="bookingSheetPage">${header}<section class="advisorPanel dedicatedAdvisor">${content}</section></div>`:`<details class="advisorPanel bookingAdvisorCollapsed"><summary>Booking Advisor</summary>${content}</details>`;

}

function renderTeamSelectors(m:CardMatch){
 ensureCardTeams(m);
 const size=cardTeamSize(m.type);
 const sideControls = (side:'A'|'B') => {
  const team = side==='A' ? m.teamA! : m.teamB!;
  const preset = side==='A' ? m.teamAPreset : m.teamBPreset;
  const presetSelect = m.type==='tag' ? `<div><label>Team ${side} Preset</label><select data-cardfield="team${side}Preset" data-id="${m.id}">${cardTeamPresetOptions(preset||'manual')}</select></div>` : '';
  const picks = team.map((value,idx)=>`<div><label>Team ${side} Wrestler ${idx+1}</label><select data-cardfield="team${side}${idx}" data-id="${m.id}">${cardParticipantOptions(value,m.id)}</select></div>`).join('');
  return `<div class="cardTeamBox"><h4>Team ${side}</h4><div class="formrow">${presetSelect}${picks}</div></div>`;
 };
 return `<div class="cardTeamsGrid">${sideControls('A')}${sideControls('B')}</div>`;
}

function cardParticipantLabel(id?:string){
 if(!id) return '<span class="unbooked">TBD</span>';
 if(isConditionalRef(id)) return `<span class="placeholderPick">${escapeHtml(conditionalLabel(id))}</span>`;
 if(id.startsWith('winner:')) return `<span class="placeholderPick">Winner of Match ${id.split(':')[1]}</span>`;
 if(id.startsWith('loser:')) return `<span class="placeholderPick">Loser of Match ${id.split(':')[1]}</span>`;
 return wrestlerName(id);
}

function cardSideSummary(m:CardMatch, side:'A'|'B'){
 ensureCardTeams(m);
 if(isCardBattleType(m.type)) return '';
 const ids = side==='A' ? (m.teamA || [m.a || '']) : (m.teamB || [m.b || '']);
 if(m.type==='singles') return cardParticipantLabel(ids[0]);
 if(m.type==='tag'&&ids.length===2&&ids.every(isActiveRosterWrestler)){
  const official=officialTeamFor(ids);
  if(official)return official.name;
 }
 return ids.length ? ids.map(cardParticipantLabel).join('<span class="teamJoiner"> & </span>') : '<span class="unbooked">TBD</span>';
}

function matchRoleLabel(m:CardMatch, index:number){
 return displayMatchLabel(m,index);
}

function renderCommonMatchEditor(m:CardMatch, typeOpts:string){
 return `<div class="bookingEditorGrid"><div><label>Match Label</label><div class="labelAutoRow"><input data-cardfield="label" data-id="${m.id}" value="${escapeHtml(m.label)}"><button type="button" class="secondary smallBtn" data-autolabel="${m.id}">Auto</button></div></div><div><label>Match Type</label><select data-cardfield="type" data-id="${m.id}">${typeOpts}</select></div><div><label>Play Mode</label><select data-cardfield="mode" data-id="${m.id}"><option value="quick" ${(m.mode||'quick')==='quick'?'selected':''}>Quick Match</option><option value="full" ${m.mode==='full'?'selected':''} ${supportsFullCardMatch(m)?'':'disabled'}>Full Match${supportsFullCardMatch(m)?'':' (singles / tag only)'}</option></select></div><div><label>Rules</label><select data-cardfield="rule" data-id="${m.id}">${ruleOptions(m.rule||'Standard')}</select></div></div>`;
}

function renderBattleEditor(m:CardMatch, typeOpts:string){
 const count=m.entrantCount||20;
 const mode=m.entrantMode||'random';
 const checklist = mode==='selected' ? `<div class="cardEntrantTools"><button class="secondary smallBtn" data-cardrandomentrants="${m.id}">Random Fill</button><button class="secondary smallBtn" data-cardclearentrants="${m.id}">Clear</button><span class="tiny">${(m.entrants||[]).length} selected</span></div><div class="cardEntrantChecklist bookingSheetEntrants">${roster().sort((a,b)=>a.rank-b.rank).map(w=>`<label class="cardEntrantRow"><input type="checkbox" data-cardentrant="${m.id}" value="${w.id}" ${(m.entrants||[]).includes(w.id)?'checked':''}><span>${w.name}</span><em>${w.pp} PP · BR ${w.brAdj>=0?'+':''}${w.brAdj}</em></label>`).join('')}</div>` : `<div class="tiny conditionalHelp">Random will pull ${count} different entrants from the current universe when the match is run.</div>`;
 return `${renderCommonMatchEditor(m,typeOpts)}<div class="bookingEditorGrid"><div><label>Entrants</label><select data-cardfield="entrantCount" data-id="${m.id}">${[6,8,10,12,15,20,25,30].map(n=>`<option value="${n}" ${count===n?'selected':''}>${n}</option>`).join('')}</select></div><div><label>Selection</label><select data-cardfield="entrantMode" data-id="${m.id}"><option value="random" ${mode==='random'?'selected':''}>Random</option><option value="selected" ${mode==='selected'?'selected':''}>Selected</option></select></div></div>${checklist}`;
}

function renderSinglesEditor(m:CardMatch, typeOpts:string){
 ensureCardTeams(m);
 return `${renderCommonMatchEditor(m,typeOpts)}<div class="bookingEditorGrid"><div><label>Wrestler A</label><select data-cardfield="a" data-id="${m.id}">${cardParticipantOptions(m.a||m.teamA?.[0],m.id)}</select></div><div><label>Wrestler B</label><select data-cardfield="b" data-id="${m.id}">${cardParticipantOptions(m.b||m.teamB?.[0],m.id)}</select></div></div>`;
}

function renderCardManagers(m:CardMatch){
 const a=m.teamA||[m.a||''], b=m.teamB||[m.b||''];
 const att=cardAttendance(m);
 const conflict=effectiveManager(a,m.managerA)!=='none'&&effectiveManager(a,m.managerA)===effectiveManager(b,m.managerB);
 return `<div class="formrow cardManagerFields"><div><label>Manager A</label><select data-cardfield="managerA" data-id="${m.id}">${managerOptions(a,m.managerA||'auto')}</select></div><div><label>Manager B</label><select data-cardfield="managerB" data-id="${m.id}">${managerOptions(b,m.managerB||'auto')}</select></div></div>${conflict?`<div class="tiny conditionalHelp">One manager cannot work both corners. ${attendanceText(att)?'Explicit assignment takes priority.':'Choose a manager for one side and No Manager for the other.'}</div>`:''}`;
}
function renderCardMatchSlot(m:CardMatch, typeOpts:string, index=0){
 syncCardMatchParticipants(m);
 const booked=isCardBooked(), isBattle=isCardBattleType(m.type);
 const role=m.draft ? 'New match · Not confirmed' : matchRoleLabel(m,index);
 const matchType=cardTypeName(m.type);
 const slotRole=m.draft?'Draft':slotPositionLabel(index);
 const status=m.result?'Completed':booked?'Booked':m.draft?'Draft':'Confirmed';
 const locked=booked || !!m.result;
 const tools=locked ? `<span class="matchState ${m.result?'done':'pending'}">${status}</span>` : `<div class="bookingCardTools"><span class="matchState ${m.draft?'pending':''}">${status}</span><button class="secondary smallBtn" data-cardmoveup="${m.id}" aria-label="Move match up" ${index===0?'disabled':''}>↑</button><button class="secondary smallBtn" data-cardmovedown="${m.id}" aria-label="Move match down" ${index===eventCard.matches.length-1?'disabled':''}>↓</button><button class="secondary smallBtn dangerLite" data-carddelete="${m.id}">Delete</button></div>`;
 const editBody=locked?'':isBattle ? renderBattleEditor(m,typeOpts) : m.type==='singles' ? renderSinglesEditor(m,typeOpts) : `${renderCommonMatchEditor(m,typeOpts)}${renderTeamSelectors(m)}`;
 const summary=isBattle ? `<div class="bookingVersus"><strong>${m.entrantMode==='selected' ? `${(m.entrants||[]).length} selected entrants` : `${m.entrantCount||20} random entrants`}</strong></div>` : `<div class="bookingVersus"><strong>${cardSideSummary(m,'A')}</strong><span>vs.</span><strong>${cardSideSummary(m,'B')}</strong></div>`;
 const openAttr=(!booked && openCardMatchId===m.id) ? ' open' : '';
 const result=m.result?`<span class="matchState done">${escapeHtml(m.result)}</span>`:'';
 const body=locked ? '' : `<div class="bookingMatchEditor">${editBody}${isBattle?'':renderCardManagers(m)}<div class="confirmMatchRow"><button data-confirmmatch="${m.id}">Confirm Match</button><span class="tiny">Adds this matchup to Tonight’s Card.</span></div></div>`;
 return `<article class="bookingMatchCard ${m.draft?'draftMatchCard':''}" id="card-match-${m.id}"><details class="bookingMatchDetails"${openAttr}><summary class="bookingCardHeader"><div class="bookingHeaderCenter"><div class="bookingRole">${escapeHtml(role)}</div><div class="bookingMeta">${slotRole} · ${matchType} · ${m.rule||'Standard'} · ${(m.mode||'quick')==='quick'?'Quick Match':'Full Match'}${!isBattle&&!m.draft&&cardAttendanceText(m)?` · Ringside: ${escapeHtml(cardAttendanceText(m))}`:''}</div></div><div class="bookingCardTools">${tools}</div></summary>${summary}${result?`<div class="bookingStatusRow">${result}</div>`:''}${body}</details></article>`;
}

function renderCurrentCardSummary(){
 const matches=eventCard.matches.filter(m=>!m.draft);
 const next=matches.find(m=>!m.result);
 const stories=storyOpportunities(roster(),recentBouts(eventCard,completedShows,matchHistory),eligibleTagTeams());
 const rows=matches.map((m,i)=>{
  const label=displayMatchLabel(m,i);
  const role=i===0?'Opening Match':i===matches.length-1?'Main Event':i===matches.length-2 && matches.length>3?'Semi-Main Event':`Match ${i+1}`;
  const status=m.result?'Completed':isCardBooked()?(m===next?'Up next':'Booked'):'Confirmed';
  const detail=m.result?`${m.result==='Draw'?'Draw':`Winner: ${m.result}`}${typeof m.rating==='number'?` · ${m.rating.toFixed(2)}★`:''}`:`${cardTypeName(m.type)} · ${m.rule||'Standard'} · ${m.mode==='full'&&supportsFullCardMatch(m)?'Full Match':'Quick Match'}`;
  const indicator=m.result||isCardBattleType(m.type)?{className:'',markup:''}:rivalryIndicator(m.type==='singles'?[m.a||'']:(m.teamA||[]),m.type==='singles'?[m.b||'']:(m.teamB||[]),stories);
  return `<button class="secondary cardSummaryRow ${indicator.className}" data-scrollmatch="${m.id}"><span class="cardSummaryRole">${role}</span><span class="cardSummaryName"><b>${escapeHtml(label)}</b><small>${escapeHtml(detail)}</small>${indicator.markup}</span><span class="matchState ${m.result?'done':m===next && isCardBooked()?'pending':''}">${status}</span></button>`;
 }).join('');
 return `<section class="currentCardSummary"><h3>Tonight’s Card <span class="tiny">${matches.length} confirmed</span></h3>${canSuggestOrder()?'<div class="advisorOrder"><button id="suggestMatchOrder" class="secondary">Suggest Match Order</button></div>':''}${rows || '<p class="tiny">No confirmed matches. Add a match to build your card.</p>'}</section>`;
}

function renderCardBuilder(opts:string){
 const live=bookedFullMatch();
 if(live){
  const cm=eventCard.matches.find(x=>x.id===live.cardMatchId)!;
  const controls=live.result?`<button id="returnFromBookedFullMatch">Return to show card →</button><span class="tiny">Result saved to this show.</span>`:`<button class="nextMoveBtn">Next Move</button><button class="secondary autoRunBtn">Auto-Sim Match</button><span class="tiny">Finish this match before closing the app. The result is saved automatically.</span>`;
  return `<div class="bookingSheetPage" id="bookedFullMatch"><div class="bookingHero"><div><span class="eyebrow">${escapeHtml(eventCard.name)} · Full Match</span><h2>${escapeHtml(cm.label)}</h2></div><div class="bookingHeroCount"><strong>${live.result?'Final':'Live'}</strong><span>${escapeHtml(live.rule||'Standard')}</span></div></div><div class="bookingToolbar">${controls}</div>${renderMatch()}</div>`;
 }
 const eventTypes:EventType[] = ['House Show','TV Show','Premium TV','Small PPV','Major PPV','Biggest PPV'];
 const eventOpts = eventTypes.map(e=>`<option value="${e}" ${eventCard.eventType===e?'selected':''}>${e}</option>`).join('');
 const typeOpts=(m:CardMatch)=>`<option value="singles" ${m.type==='singles'?'selected':''}>Singles</option><option value="tag" ${m.type==='tag'?'selected':''}>Tag Team</option><option value="sixManTag" ${m.type==='sixManTag'?'selected':''}>6-Man Tag</option><option value="eightManTag" ${m.type==='eightManTag'?'selected':''}>8-Man Tag</option><option value="survivorSeries4" ${m.type==='survivorSeries4'||m.type==='survivorSeries'?'selected':''}>Survivor Series 4 vs 4</option>
<option value="survivorSeries5" ${m.type==='survivorSeries5'?'selected':''}>Survivor Series 5 vs 5</option><option value="battleRoyal" ${m.type==='battleRoyal'?'selected':''}>Battle Royal</option><option value="royalRumble" ${m.type==='royalRumble'?'selected':''}>Royal Rumble</option><option value="tagBattleRoyal" ${m.type==='tagBattleRoyal'?'selected':''}>Tag Team Battle Royal</option><option value="bunkhouseBattleRoyal" ${m.type==='bunkhouseBattleRoyal'?'selected':''}>Bunkhouse Battle Royal</option><option value="warGames" ${m.type==='warGames'?'selected':''}>WarGames</option>`;
 const universeName=territories.find(x=>x.id===currentTerritory)?.name || currentTerritory;
 const statusLabel=eventCard.status==='complete'?'Card Complete':eventCard.status==='booked'?'Booked':'Building';
 const hero=`<div class="bookingPageTop"><button id="returnFederation" class="secondary backToFederation">← Return to Federation</button></div><div class="bookingHero"><div><span class="eyebrow">${universeName} · ${statusLabel}</span><h2>${escapeHtml(eventCard.name || 'Untitled Card')}</h2><div class="bookingHeroMeta">${escapeHtml(eventCard.eventType)} · ${escapeHtml(eventCard.venue || 'Venue TBD')} · ${escapeHtml(eventCard.date || 'Date TBD')}</div></div><div class="bookingHeroCount"><strong>${eventCard.matches.filter(m=>!m.draft).length}</strong><span>confirmed</span></div></div>`;
 if(isShowComplete()){
  eventCard.status='complete';
  archiveCompletedCard(eventCard);
  return `<div class="card bookingSheetPage showCompleteMode">${renderShowCompletePanel()}<h3>Show Results</h3>${renderSavedResults()}</div>`;
 }
 const booked=isCardBooked();
 const firstRunnable=eventCard.matches.find(m=>!m.result);
 const runNext=booked ? (firstRunnable ? `<button class="secondary" data-cardquick="${firstRunnable.id}">${firstRunnable.mode==='full'&&supportsFullCardMatch(firstRunnable)?'Play Next Match':'Run Next Match'}</button>` : '<button class="secondary" disabled>Show Complete</button>') : '<button class="secondary" disabled title="Book the card before running matches">Run Next Match</button>';
 const buildButtons=booked ? `<button id="unlockCard" class="secondary" ${eventCard.matches.some(m=>m.result)?'disabled':''}>Unlock/Edit Card</button>${runNext}<button id="saveCard" class="secondary">Save Card</button>` : `<button id="createCard" class="secondary">Create / Reset Card</button><button id="addCardMatch">Add Match</button><button id="bookCard" class="secondary">Book Card</button>${runNext}<button id="saveCard" class="secondary">Save Card</button>`;
 const setupOpen=booked?'':' open';
 return `<div class="card bookingSheetPage">${hero}<details class="showSetupPanel"${setupOpen}><summary>Show Setup</summary><div class="formrow"><div><label>Show Name</label><input id="cardName" value="${escapeHtml(eventCard.name)}" ${booked?'disabled':''}></div><div><label>Event Type</label><select id="cardEventType" ${booked?'disabled':''}>${eventOpts}</select></div></div><div class="formrow"><div><label>Date</label><input id="cardDate" type="date" value="${escapeHtml(eventCard.date)}" ${booked?'disabled':''}></div><div><label>Venue</label><select id="cardVenue" ${booked?'disabled':''}>${venueOptions()}</select></div></div><div class="formrow"><div><label>Current Universe</label><div class="staticField">${universeName}</div></div><div><label>Status</label><div class="staticField">${statusLabel}</div></div></div><div class="tiny conditionalHelp">Confirm each matchup, then Book Card to lock the lineup and run the show in order.</div></details><div class="cardBuilderActions bookingToolbar">${buildButtons}</div>${renderCurrentCardSummary()}<section class="bookingSheetList">${eventCard.matches.map((m,i)=>renderCardMatchSlot(m,typeOpts(m),i)).join('')}</section>${renderBookingAdvisor()}<h3>Saved Results</h3>${renderSavedResults()}</div>`;
}

function renderSpecial(opts:string){
 const rows=roster().sort((a,b)=>a.rank-b.rank).map(w=>`<label class="entrantRow"><input type="checkbox" class="entrantCheck" value="${w.id}"><span>${w.name}</span><em>${w.pp} PP · BR ${w.brAdj>=0?'+':''}${w.brAdj}</em></label>`).join('');
 return `<div class="specialLayout"><div class="card specialSetup"><h2>Battle Royal / Royal Rumble</h2><p class="tiny">Check every wrestler you want in the match. Royal Rumble entrant order is randomized from the checked wrestlers.</p><div class="entrantTools"><button id="selectAllEntrants" class="secondary">Select All</button><button id="clearEntrants" class="secondary">Clear</button><button id="random20Entrants" class="secondary">Random 20</button></div><div id="entrantChecklist" class="entrantChecklist">${rows}</div><div class="formrow"><button id="runBattle">Sim Battle Royal</button><button id="runRumble">Sim Royal Rumble</button></div></div><div class="card specialAction"><h2>Action / Results</h2><div id="specialResult" class="specialResultEmpty"><p class="tiny">Start or sim the match to see the winner, eliminations, and major action here.</p></div></div></div>`;
}
function renderDatabase(){
 const teams=territoryRankedTeams(currentTerritory).map((t,i)=>`<div class="dbRow"><strong>#${i+1} ${t.name}</strong><span>${t.rating||'D'} · ${t.rankingPoints?`${t.rankingPoints} RP · `:''}${t.members.map(id=>byId(id)?.name||id.replace(/^w-/,'').replace(/-/g,' ').replace(/\b\w/g,c=>c.toUpperCase())+' (missing roster entry)').join(' & ')}${playableTeams(currentTerritory).includes(t)?'':' · Not playable'}</span></div>`).join('');
 const wrestlers=territoryRankedWrestlers(currentTerritory).slice(0,30).map((w,i)=>`<div class="dbRow"><strong>#${i+1} ${w.name}</strong><span>${w.pp} PP · ${w.qpr}</span></div>`).join('');
 const mgrs=eligibleManagers().filter(m=>m.id!=='none').map(m=>`<div class="dbRow"><strong>${m.name}</strong><span>${m.stable.join(', ') || 'No stable listed'}</span></div>`).join('');
 return `<div class="card"><h2>Territory Database</h2><div class="tiny">Loaded for this territory: ${roster().length} wrestlers, ${eligibleTagTeams().length} official teams, ${eligibleManagers().filter(m=>m.id!=='none').length} managers. Official matches update stored PP/RP; exhibitions do not.</div><button id="resetRankings" class="secondary wide">Reset Stored Rankings / Points</button><h3>Singles Rankings</h3><div class="dbList">${wrestlers}</div><h3>Official Teams</h3><div class="dbList">${teams||'<div class="tiny">No official teams loaded.</div>'}</div><h3>Managers / Stables</h3><div class="dbList">${mgrs||'<div class="tiny">No managers loaded.</div>'}</div></div>`;
}
function getSelectedEntrants(){ let ids=Array.from(document.querySelectorAll<HTMLInputElement>('.entrantCheck:checked')).map(o=>o.value); if(ids.length<2) ids=roster().slice(0,20).map(w=>w.id); return ids; }
function shuffleIds(ids:string[]){ return [...ids].sort(()=>Math.random()-.5); }

render();
