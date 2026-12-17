// Server-owned commission terms. The same rules are used for statements and previews.
export const POLICY_VERSION = 'US-VENUE-REFERRAL-2026-12-16-R2';
const id = value => String(value || '').trim().toUpperCase();
export const milliseconds = value => {
  if(value?.toMillis)return value.toMillis();
  if(value?.toDate)return value.toDate().getTime();
  if(value instanceof Date)return value.getTime();
  let text=String(value||'');
  if(/^\d{4}-\d\d-\d\dT/.test(text)&&!/(Z|[+-]\d\d:?\d\d)$/.test(text))text+='Z';
  return Date.parse(text);
};
const rate = value => {
  const n = Number(value);
  if (value === '' || value == null || !Number.isFinite(n) || n < 0 || n > 100 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-7) throw new Error('Commission percentages must be between 0 and 100 with at most two decimal places.');
  return n;
};

export function normalizeCommissionTerms(input, headlinePercent) {
  if (input == null) return null;
  if (input.version !== POLICY_VERSION || input.kind !== 'gross_less_venue') throw new Error('Select a supported commission agreement.');
  const poolPercent = rate(input.poolPercent);
  if (poolPercent !== rate(headlinePercent)) throw new Error('The commission headline must match the venue-deducted allocation.');
  if (!Array.isArray(input.referrals) || input.referrals.length > 10) throw new Error('Review the referral commission terms.');
  const seen = new Set();
  const referrals = input.referrals.map(row => {
    const sourcePartnerId = id(row.sourcePartnerId);
    if (!/^[A-Z0-9_-]{2,24}$/.test(sourcePartnerId) || seen.has(sourcePartnerId)) throw new Error('Each referral source needs a unique partner ID.');
    seen.add(sourcePartnerId);
    const percent = rate(row.percent), sourcePartnerPercent = rate(row.sourcePartnerPercent);
    const percentWithVenueShare = row.percentWithVenueShare == null ? undefined : rate(row.percentWithVenueShare);
    if (Math.max(percent, percentWithVenueShare ?? percent) + sourcePartnerPercent > 100) throw new Error('The referral and originating-partner shares exceed gross revenue.');
    return {sourcePartnerId, percent, ...(percentWithVenueShare === undefined ? {} : {percentWithVenueShare}), sourcePartnerPercent, sourceName: String(row.sourceName || sourcePartnerId).trim().slice(0,180)};
  });
  return {version: POLICY_VERSION, kind: 'gross_less_venue', poolPercent, referrals};
}

export function venuePercent(kiosk, users = []) {
  if (id(kiosk?.pricing?.kioskmode) === 'LEASE') return 0;
  const clientId = id(kiosk?.info?.client || kiosk?.info?.clientId);
  const client = users.find(u => id(u.clientId) === clientId && u.role !== 'partner' && u.partner !== true);
  const value = client?.revShare ?? client?.commission ?? kiosk?.info?.accountpercent ?? 0;
  return rate(value);
}

export function originatingPartner(kiosk, users = []) {
  const client = users.find(u => id(u.clientId) === id(kiosk?.info?.client || kiosk?.info?.clientId) && u.role !== 'partner' && u.partner !== true);
  const owner = users.find(u => u.uid && u.uid === client?.regionalPartnerUid);
  return id(client?.regionalPartnerId || owner?.clientId || kiosk?.info?.rep || kiosk?.info?.repId);
}

export function legacyPartnerShares(kiosk, users = []) {
  const profile = partnerId => users.find(u => id(u.clientId) === partnerId);
  if (Array.isArray(kiosk?.info?.partnerShares)) return kiosk.info.partnerShares.map(row => ({partnerId:id(row.partnerId), percent:rate(row.percent)}));
  const partnerId = id(kiosk?.info?.rep || kiosk?.info?.repId);
  if (!partnerId) return [];
  // Preserve existing fallback semantics for records created before this policy.
  return [{partnerId, percent:Number(kiosk?.info?.reppercent) || Number(profile(partnerId)?.commission) || 0}];
}

export function policyPartnerShares({kiosk, users = [], at = new Date(), pendingTerms = null}) {
  const rows = new Map(legacyPartnerShares(kiosk,users).map(row => [row.partnerId,row]));
  const owner = originatingPartner(kiosk,users), clientPercent = venuePercent(kiosk,users);
  let policyApplied = false;
  for (const partner of users) {
    const partnerId = id(partner.clientId);
    const policy = pendingTerms?.partnerId === partnerId ? pendingTerms : partner.regionalPartner?.commissionPolicy;
    if (!policy || policy.version !== POLICY_VERSION)continue;
    if(pendingTerms?.partnerId !== partnerId){
      if(!policy.effectiveAt)continue;
      const starts=milliseconds(policy.effectiveAt),when=milliseconds(at);
      if(!Number.isFinite(starts)||!Number.isFinite(when))throw new Error('A valid commission effective date and transaction date are required.');
      if(when<starts)continue;
    }
    const terms = normalizeCommissionTerms(policy,policy.poolPercent);
    const referral = terms.referrals.find(row => row.sourcePartnerId === owner);
    if (referral) {
      rows.set(owner,{partnerId:owner,percent:referral.sourcePartnerPercent,reason:'originating_partner'});
      rows.set(partnerId,{partnerId,percent:clientPercent > 0 ? (referral.percentWithVenueShare ?? referral.percent) : referral.percent,reason:'referral'});
      policyApplied = true;
    } else if (owner === partnerId || (!owner && rows.has(partnerId))) {
      const percent = Math.round((terms.poolPercent-clientPercent)*100)/100;
      if (percent < 0) throw new Error(`The ${clientPercent}% venue share exceeds the ${terms.poolPercent}% partner allocation. Administrator review is required.`);
      rows.set(partnerId,{partnerId,percent,reason:'gross_less_venue'});
      policyApplied = true;
    }
  }
  const shares=[...rows.values()];
  if (shares.reduce((n,row)=>n+rate(row.percent),clientPercent)>100+1e-8) throw new Error('Venue and partner shares exceed 100% of gross revenue.');
  return {shares,clientPercent,policyApplied,originatingPartnerId:owner};
}

export function allocateCommissionRevenue(revenue, clientPercent, shares) {
  if (!Number.isFinite(Number(revenue)) || Number(revenue)<0) throw new Error('Commission revenue must be finite and non-negative.');
  const rates=[rate(clientPercent),...shares.map(row=>rate(row.percent))];
  const total=rates.reduce((a,b)=>a+b,0);
  if(total>100+1e-8)throw new Error('Venue and partner shares exceed 100% of gross revenue.');
  rates.push(Math.max(0,100-total));
  const cents=Math.round(Number(revenue)*100);
  const pieces=rates.map((p,index)=>{const exact=cents*p/100;return {index,cents:Math.floor(exact+1e-8),fraction:exact-Math.floor(exact+1e-8)}});
  let left=cents-pieces.reduce((n,p)=>n+p.cents,0);
  for(const p of [...pieces].sort((a,b)=>b.fraction-a.fraction||a.index-b.index))if(left>0){p.cents++;left--;}
  return {clientShare:pieces[0].cents/100,partners:shares.map((row,i)=>({...row,share:pieces[i+1].cents/100})),companyShare:pieces.at(-1).cents/100};
}

export function commissionTermsSummary(terms) {
  if (!terms) return null;
  const t=normalizeCommissionTerms(terms,terms.poolPercent);
  return {...t,description:`${t.poolPercent}% of gross revenue minus the approved venue percentage (percentage points)`,referralDescription:t.referrals.map(r=>`${r.percent}% of gross revenue from all ${r.sourceName} clients${r.percentWithVenueShare === undefined ? '' : ` when the venue receives no revenue share; ${r.percentWithVenueShare}% when the venue receives any revenue share`}. ${r.sourceName} keeps its separate ${r.sourcePartnerPercent}% of gross revenue`).join('; ')};
}
