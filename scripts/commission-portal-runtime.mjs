// Build replaces these two imports with the verified live module bindings.
import {r as React} from '__REACT_VENDOR__';
import {c as callFunctionWithAuth} from '__APP__';
const id=v=>String(v||'').trim().toUpperCase();
const field=(data,name)=>name.split('.').reduce((v,k)=>v?.[k],data);
export const hasCommissionPartner=(kiosk,user)=>(kiosk.info?.partnerShares||[]).some(p=>id(p.partnerId)===id(user.clientId))||id(kiosk.info?.rep)===id(user.clientId);
export function rentalScopeGroups(stationIds,kiosks,user,fallback){
 if(user.partnerAccessVersion!==1||user.role!=='partner')return fallback(stationIds,kiosks,user);
 const groups=new Map();for(const station of stationIds){const k=kiosks.find(k=>k.stationid===station);if(!k)continue;const since=k.info?.partnerRentalSince?.[id(user.clientId)]||'';if(!groups.has(since))groups.set(since,[]);groups.get(since).push(station);}
 return [...groups].map(([since,stationIds])=>({since,stationIds}));
}
export function subscribeCommissionKiosks(db,legacyQuery,user,next,error,api){
 if(!user.isAdmin&&user.partnerAccessVersion!==1)return api.onSnapshot(legacyQuery,next,error);
 const secondary=user.role==='partner'&&user.partnerAccessVersion===1;
 const q=secondary?api.query(api.collection(db,'kioskAccess'),api.where('repIds','array-contains',id(user.clientId))):user.isAdmin?api.collection(db,'kioskAccess'):api.query(api.collection(db,'kioskAccess'),api.where('clientId','==',id(user.clientId)));
 const projections=new Map(),docs=new Map(),watchers=new Map();let previous=new Map(),closed=false,baseReady=secondary,projectionReady=false,timer;
 function publish(){if(closed||!baseReady||!projectionReady)return;clearTimeout(timer);timer=setTimeout(()=>{if(closed)return;const current=new Map();for(const [key,doc]of docs){const raw=doc.data(),p=projections.get(id(raw.stationid));const info={...raw.info};if(p)for(const name of ['partnerShares','previousPartnerShares','commissionEffectiveAt','commissionPolicyVersion','commissionVenuePercent','partnerRentalSince'])if(p[name]!==undefined)info[name]=p[name];const data={...raw,info,partnerRentalSince:p?.partnerRentalSince||{}};current.set(key,{id:doc.id,ref:doc.ref,data:()=>data,get:name=>field(data,name)});}const changes=[...current].map(([key,doc])=>({type:previous.has(key)?'modified':'added',doc}));for(const [key,doc]of previous)if(!current.has(key))changes.push({type:'removed',doc});previous=current;next({docs:[...current.values()],docChanges:()=>changes});},0);}
 const stopAccess=api.onSnapshot(q,snapshot=>{projections.clear();for(const d of snapshot.docs)projections.set(id(d.data().stationId||d.id),d.data());projectionReady=true;if(secondary){const wanted=new Set(snapshot.docs.map(d=>d.data().kioskDocId));for(const [key,stop]of watchers)if(!wanted.has(key)){stop();watchers.delete(key);docs.delete(key);}for(const key of wanted)if(!watchers.has(key))watchers.set(key,api.onSnapshot(api.doc(db,'kiosks',key),doc=>{if(doc.exists())docs.set(key,doc);else docs.delete(key);publish();},error));}publish();},error);
 const stopLegacy=secondary?()=>{}:api.onSnapshot(legacyQuery,snapshot=>{docs.clear();for(const d of snapshot.docs)docs.set(d.id,d);baseReady=true;publish();},error);
 return()=>{closed=true;clearTimeout(timer);stopAccess();stopLegacy();for(const stop of watchers.values())stop();};
}
export function useCommissionTotals(kiosks,user,referenceTime,range){
 const active=kiosks.some(k=>k.info?.commissionPolicyVersion)&&!!(user.isAdmin||user.role==='partner');
 const stations=[...new Set(kiosks.filter(k=>String(k.pricing?.kioskmode||'').toUpperCase()!=='LEASE').map(k=>k.stationid))].sort();
 const now=new Date(referenceTime?(String(referenceTime).endsWith('Z')?referenceTime:referenceTime+'Z'):Date.now());
 const end=range?.end?new Date(range.end):now;const start=range?.start?new Date(range.start):new Date(now.getFullYear(),now.getMonth(),1);
 const year=new Date(now.getFullYear(),0,1);const valid=Number.isFinite(start.getTime())&&Number.isFinite(end.getTime())&&end>=start;
 const periods=range?[[start,end]]:[[start,end],[year,end]];
 const key=JSON.stringify([active,user.clientId,user.isAdmin,stations,periods.map(([s,e])=>[Number.isFinite(s.getTime())?s.toISOString():'',Math.floor(e.getTime()/60000)]),kiosks.map(k=>[k.info?.partnerShares,k.info?.commissionEffectiveAt])]);
 const [state,setState]=React.useState({key:'',ready:false});
 React.useEffect(()=>{if(!active||!valid)return;let cancelled=false;setState({key,ready:false});const request=async()=>{const totals=[];for(const [from,to]of periods){let sum=0;for(let i=0;i<stations.length;i+=30){const r=await callFunctionWithAuth('partnerCommission_summary',{stationIds:stations.slice(i,i+30),start:from.toISOString(),end:to.toISOString()},{timeoutMs:120000});sum+=r.commission;}if(!range){
 for(const kiosk of kiosks.filter(k=>String(k.pricing?.kioskmode||'').toUpperCase()==='LEASE')){
  for(let month=new Date(from.getFullYear(),from.getMonth(),1);month<=to;month=new Date(month.getFullYear(),month.getMonth()+1,1)){
   const info=kiosk.info||{};const rows=info.commissionEffectiveAt&&month<new Date(info.commissionEffectiveAt)?info.previousPartnerShares:info.partnerShares;
   const selected=Array.isArray(rows)?rows.filter(p=>user.isAdmin||id(p.partnerId)===id(user.clientId)):(user.isAdmin||id(info.rep)===id(user.clientId)?[{percent:Number(info.reppercent)||0}]:[]);
   sum+=Math.round((Number(kiosk.pricing.leaseamount)||0)*selected.reduce((n,p)=>n+Number(p.percent),0))/100;
  }
 }
}totals.push(Math.round(sum*100)/100);}return totals;};request().then(totals=>{if(!cancelled)setState({key,ready:true,month:totals[0],year:totals[1]??totals[0]});}).catch(()=>{if(!cancelled)setState({key,ready:false,error:'Commission totals could not be loaded. Refresh to retry.'});});return()=>{cancelled=true;};},[key]);
 return {active,ready:state.key===key&&state.ready,month:state.month,year:state.year,message:state.error||'Calculating commission…'};
}
