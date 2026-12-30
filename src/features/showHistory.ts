import type { CompletedShow, EventCard, TerritoryId } from '../types';

export function isCompletedCard(card:EventCard){
 return Array.isArray(card.matches) && card.matches.length>0 && card.matches.every(m=>!!m.result);
}
export function newShowId(){
 return typeof globalThis.crypto?.randomUUID==='function' ? globalThis.crypto.randomUUID() : `show-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
export function ensureShowId(card:EventCard){
 if(typeof card.showId==='string' && card.showId) return card.showId;
 if(!isCompletedCard(card)) return card.showId=newShowId();
 // A pre-22C completed card gets the same ID if restored before its migrated ID was saved.
 const key=JSON.stringify([card.territory,card.name,card.date,card.venue,card.eventType,
  card.matches.map(m=>[m.type,m.a,m.b,m.teamA,m.teamB,m.entrants,m.result,m.winnerId,m.rating,m.resultLog]),card.history]);
 let hash=14695981039346656037n;
 for(let i=0;i<key.length;i++) hash=BigInt.asUintN(64,(hash^BigInt(key.charCodeAt(i)))*1099511628211n);
 return card.showId=`legacy-${card.territory}-${hash.toString(16)}`;
}
export function snapshotCompletedShow(card:EventCard):CompletedShow|null{
 if(!isCompletedCard(card)) return null;
 const id=ensureShowId(card);
 // A deep copy freezes the full card, participants, ratings, and logs, independent of future edits.
 const snapshot=JSON.parse(JSON.stringify(card)) as EventCard;
 snapshot.status='complete';
 return {id,archivedAt:new Date().toISOString(),card:snapshot};
}
export function showsForTerritory(shows:CompletedShow[],territory:TerritoryId){
 return shows.filter(show=>show.card.territory===territory).sort((a,b)=>b.card.date.localeCompare(a.card.date)||b.archivedAt.localeCompare(a.archivedAt));
}
export function ratingSummary(card:EventCard){
 const rated=card.matches.filter(m=>typeof m.rating==='number'&&Number.isFinite(m.rating));
 const values=rated.map(m=>m.rating!);
 const best=values.length?Math.max(...values):NaN;
 return {average:values.length?(values.reduce((a,b)=>a+b,0)/values.length).toFixed(2):'—',best:rated.filter(m=>m.rating===best),bestRating:best};
}
export function validShowDate(date:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
 const ms=Date.parse(date+'T00:00:00Z');
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===date;
}
export function suggestedNextShowDate(date:string){
 if(!validShowDate(date)) return '';
 const d=new Date(date+'T00:00:00Z');
 d.setUTCDate(d.getUTCDate()+7);
 const next=d.toISOString().slice(0,10);
 return validShowDate(next)?next:'';
}
export function parseCompletedShows(value:unknown):CompletedShow[]{
 if(!Array.isArray(value)) throw new Error('Completed shows archive is not an array.');
 const seen=new Set<string>();
 const result:CompletedShow[]=[];
 for(const item of value){
  if(!item || typeof item.id!=='string' || !item.id || typeof item.archivedAt!=='string' ||
     !item.card || !['wwf1985_90','crockett1986','combined'].includes(item.card.territory) ||
     typeof item.card.date!=='string' || typeof item.card.name!=='string' ||
     typeof item.card.venue!=='string' || typeof item.card.eventType!=='string' ||
     !Array.isArray(item.card.history) || !item.card.history.every((h:unknown)=>typeof h==='string') ||
     !Array.isArray(item.card.matches) || !item.card.matches.every((m:unknown)=>m&&typeof m==='object') ||
     !isCompletedCard(item.card) || !item.card.matches.every((m:EventCard['matches'][number])=>typeof m.label==='string' && typeof m.result==='string' && (m.resultLog===undefined||typeof m.resultLog==='string'))){
   throw new Error('Invalid completed show in archive.');
  }
  const key=item.card.territory+':'+item.id;
  if(!seen.has(key)){ seen.add(key); result.push(item as CompletedShow); }
 }
 return result;
}
