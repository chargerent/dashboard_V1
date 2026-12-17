export function patchCommissionApp(source,helper){
 let code=source;
 const replace=(old,value)=>{const count=code.split(old).length-1;if(count!==1)throw new Error('Re-audit portal patch ('+count+'): '+old.slice(0,90));code=code.replace(old,value);};
 replace('regionalPartnerId:String(e.regionalPartnerId||"")','partnerAccessVersion:Number(e.partnerAccessVersion||0),regionalPartnerId:String(e.regionalPartnerId||"")');
 replace('reppercent:((me=t.info)==null?void 0:me.reppercent)||0}', 'reppercent:((me=t.info)==null?void 0:me.reppercent)||0,partnerShares:t.info?.partnerShares,previousPartnerShares:t.info?.previousPartnerShares,commissionEffectiveAt:t.info?.commissionEffectiveAt,commissionPolicyVersion:t.info?.commissionPolicyVersion,commissionVenuePercent:t.info?.commissionVenuePercent,partnerRentalSince:t.info?.partnerRentalSince}');
 replace('Fn=d.useMemo(()=>bt?{uid:Un,username:mn,clientId:Sn,role:Ht,partner:Nr,isAdmin:ot}:null,[Sn,bt,ot,Nr,Ht,Un,mn])','Fn=d.useMemo(()=>bt?{uid:Un,username:mn,clientId:Sn,role:Ht,partner:Nr,isAdmin:ot,partnerAccessVersion:o?.partnerAccessVersion||0}:null,[Sn,bt,ot,Nr,Ht,Un,mn,o?.partnerAccessVersion])');
 replace('q=O&&ue&&!k','q=O&&ue&&!k&&!(o?.partnerAccessVersion===1)');
 // Keep the callback and error path byte-for-byte while switching its subscription.
 const at=code.indexOf('p=sr(T.queryRef,');if(at<0)throw new Error('Kiosk subscription missing.');
 let depth=0,quote=null,escape=false,end=-1;const open=code.indexOf('(',at);
 for(let i=open;i<code.length;i++){const ch=code[i];if(quote){if(escape)escape=false;else if(ch==='\\')escape=true;else if(ch===quote)quote=null;continue;}if(ch==='"'||ch==="'"||ch==='`'){quote=ch;continue;}if(ch==='(')depth++;if(ch===')'&&--depth===0){end=i;break;}}
 if(end<0)throw new Error('Subscription call did not close.');const args=code.slice(open+1,end);
 code=code.slice(0,at)+'p=subscribeCommissionKiosks(On,'+args.replace(/^T.queryRef,/, 'T.queryRef,Fn,')+',{collection:Lr,doc:Wr,onSnapshot:sr,query:Zn,where:En})'+code.slice(end+1);
 replace('sinceByStationId:Nr?{}:', 'sinceByStationId:Nr?Object.fromEntries(he.docs.filter(Te=>Te.get("partnerRentalSince."+String(Fn.clientId).toUpperCase())).map(Te=>[Fs(Te),Te.get("partnerRentalSince."+String(Fn.clientId).toUpperCase())])):');
 replace('function lp(e,t,r,s=""){var c,l;', 'function lp(e,t,r,s=""){if(r?.partnerAccessVersion===1&&r.role==="partner")return rentalScopeGroups(e,t,r,()=>[]).map(g=>({...g,since:g.since>s?g.since:s}));var c,l;');
 replace('function zd({location:e,kiosks:t,_chargerThreshold:r,clientInfo:s,rentalData:a,rentalDashboardStatsByStationId:i,useRentalDashboardSummaries:c=!1,referenceTime:l,t:m,onNavigateToRentals:o,onCommand:f}){', 'function zd({location:e,kiosks:t,_chargerThreshold:r,clientInfo:s,rentalData:a,rentalDashboardStatsByStationId:i,useRentalDashboardSummaries:c=!1,referenceTime:l,t:m,onNavigateToRentals:o,onCommand:f}){const commissionTotals=useCommissionTotals(t,s,l);');
 replace('s.role==="partner"?String(J.repId||"").toLowerCase()===Ze:J.clientId===s.clientId', 's.role==="partner"?(s.partnerAccessVersion===1||String(J.repId||"").toLowerCase()===Ze):J.clientId===s.clientId');
 replace('t.some(B=>B.info.reppercent>0)', 't.some(B=>B.info.commissionPolicyVersion||B.info.reppercent>0)');
 replace('children:n.jsx(qd,{accountMTD:j.accountCommissionMTD,accountYTD:j.accountCommissionYTD,repMTD:j.repCommissionMTD,repYTD:j.repCommissionYTD,showAccount:oe,showRep:re,clientInfo:s,t:m})', 'children:commissionTotals.active&&!commissionTotals.ready?n.jsx("p",{role:"status",className:"rounded-lg border p-4 text-sm",children:commissionTotals.message}):n.jsx(qd,{accountMTD:j.accountCommissionMTD,accountYTD:j.accountCommissionYTD,repMTD:commissionTotals.active?commissionTotals.month:j.repCommissionMTD,repYTD:commissionTotals.active?commissionTotals.year:j.repCommissionYTD,showAccount:oe,showRep:re,clientInfo:s,t:m})');
 return `import {subscribeCommissionKiosks,useCommissionTotals,rentalScopeGroups} from './${helper}';\n`+code;
}
export function patchCommissionReporting(source,helper){let code=source;const replace=(old,value)=>{if(code.split(old).length!==2)throw new Error('Re-audit reporting patch: '+old);code=code.replace(old,value);};
 replace('((P=x.info.rep)==null?void 0:P.toLowerCase())===((R=a.clientId)==null?void 0:R.toLowerCase())','hasCommissionPartner(x,a)');
 replace('Oc=Qs*(Ks/100)', 'commissionTotals=useCommissionTotals(w&&S?s.filter(k=>f.includes(k.stationid)):[],a,undefined,w&&S?{start:new Date(new Date(w).setHours(0,0,0,0)),end:new Date(new Date(S).setHours(23,59,59,999))}:undefined),Oc=commissionTotals.active?(commissionTotals.ready?commissionTotals.month:0):Qs*(Ks/100)');
 replace('children:[Us,Oc.toFixed(2)]','children:commissionTotals.active&&!commissionTotals.ready?commissionTotals.message:[Us,Oc.toFixed(2)]');
 return `import {useCommissionTotals,hasCommissionPartner} from './${helper}';\n`+code;
}
