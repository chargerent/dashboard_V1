import React from 'react';
import {callFunctionWithAuth} from './callableRequest.js';
const id=v=>String(v||'').trim().toUpperCase();
export function useCommissionTotals(kiosks,user,referenceTime,range){
 const active=kiosks.some(k=>k.info?.commissionPolicyVersion)&&!!(user.isAdmin||user.role==='partner');
 const stations=[...new Set(kiosks.filter(k=>String(k.pricing?.kioskmode||'').toUpperCase()!=='LEASE').map(k=>k.stationid))].sort();
 const [initialTime] = React.useState(() => Date.now());
 const now=new Date(referenceTime?(String(referenceTime).endsWith('Z')?referenceTime:referenceTime+'Z'):initialTime);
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
