from pathlib import Path

root=Path(__file__).resolve().parents[1]
baseline=Path('/private/tmp/marko-cynvoe-commission-20261216/release/payouts/functions/index.js')
import zipfile
with zipfile.ZipFile('/private/tmp/marko-cynvoe-commission-20261216/live-source/payouts_generateMonthlyReports.zip') as archive:
 source=archive.read('index.js').decode()
start=source.index('function getProfileMaps(users)')
end=source.index('\nasync function saveAndNotifyPayoutReport(',start)
body=source[start:end]
def replace(old,new,count=1):
 global body
 assert body.count(old)==count,(old[:100],body.count(old))
 body=body.replace(old,new)

replace('String(kiosk?.info?.rep || "").trim().toUpperCase() === partnerId &&',
 '''(hasCommissionRule(kiosk, users, period.start) ? policyPartnerShares({kiosk, users, at: period.start}).shares.some(row => row.partnerId === partnerId) : String(kiosk?.info?.rep || "").trim().toUpperCase() === partnerId) &&''')
replace('const percent = Number(kiosk?.info?.reppercent) || Number(partner.commission) || 0;',
 '''const policy = hasCommissionRule(kiosk, users, period.start) ? policyPartnerShares({kiosk, users, at: period.start}) : null;
      const percent = policy ? policy.shares.find(row => row.partnerId === partnerId).percent : Number(kiosk?.info?.reppercent) || Number(partner.commission) || 0;''')
replace('rentalCountByStation: new Map(),',
 '''rentalCountByStation: new Map(),
      policyStationIds: new Set(purchaseKiosks.filter(kiosk => hasCommissionRule(kiosk, users, period.end)).map(kiosk => String(kiosk.stationid).trim())),
      commissionCohorts: new Map(),''')
replace('''  for (const group of reportGroups.values()) {
    await streamPayoutRentalsForPeriod(group.period, (rental) => {''',
 '''  for (const group of reportGroups.values()) {
    const snapshots = group.seeds.some(seed => seed.policyStationIds.size) ? await loadCommissionSnapshots(db,group.period.start,group.period.end) : new Map();
    await streamPayoutRentalsForPeriod(group.period, (rental) => {''')
replace('''      seed.rentalCountByStation.set(stationid, (seed.rentalCountByStation.get(stationid) || 0) + 1);''',
 '''      seed.rentalCountByStation.set(stationid, (seed.rentalCountByStation.get(stationid) || 0) + 1);
      if(seed.policyStationIds.has(stationid)) {
        const kiosk=seed.purchaseKiosks.find(k => String(k.stationid).trim()===stationid);
        const input=rentalCommissionInput({kiosk,users,rental,snapshot:snapshots.get(rental.id)});
        addCommissionCohort(seed.commissionCohorts,stationid,input);
        if(seed.model!=="chargedrops")seed.totalRevenue += input.revenue-revenue;
      }''')
needle='''        clientShare += stationRevenue * (stationClientPercent / 100);

        const repId = String(kiosk?.info?.rep || "").trim().toUpperCase();'''
replace(needle,'''        const cohorts=seed.commissionCohorts.get(stationid);
        if(cohorts) {
          const allocation=allocateCommissionCohorts(cohorts);
          clientShare+=allocation.clientShare;
          for(const part of allocation.partners) {
            const repId=part.partnerId;
            if(!shouldCreatePartnerPayout(seed.client,repId))continue;
            const existing=partnerMap.get(repId)||{clientId:repId,name:getPayoutContactName(byClientId.get(repId))||repId,email:getPayoutContactEmail(byClientId.get(repId)),revenue:0,share:0,rentalCount:0,percent:part.percent};
            if(existing.percent!==part.percent)existing.percent=null;
            existing.revenue=cents(existing.revenue+part.revenue);
            existing.share=cents(existing.share+part.share);
            existing.rentalCount+=part.rentalCount;
            partnerMap.set(repId,existing);
          }
          return;
        }
        clientShare += stationRevenue * (stationClientPercent / 100);

        const repId = String(kiosk?.info?.rep || "").trim().toUpperCase();''')

prefix='''/* eslint-env node */
// Retains the deployed report structure and approval workflow. Only policy locations
// use the new allocation path; historical periods and other partners keep their basis.
const {policyPartnerShares}=require('./partnerCommissionPolicy.mjs');
const {hasCommissionRule,rentalCommissionInput,addCommissionCohort,allocateCommissionCohorts,loadCommissionSnapshots}=require('./partnerCommissionAccounting');
const {rentalRevenueBasis,centsToMoney,isCompanyManagedChargeDrops,shouldCreatePartnerPayout,REVENUE_BASIS_VERSION}=require('./chargeDropsRevenue');
function createPartnerCommissionReports(deps) {
const {db,functions,cents,normalizePayoutSchedule,shouldRunPayoutSchedule,getPayoutPeriod,getPayoutContactEmail,getPayoutContactName,isValidEmail,getPayoutAdminEmail,streamPayoutRentalsForPeriod}=deps;
'''
suffix='''
return {lease:createPartnerLeaseReports,purchase:createPurchaseApprovalReports};
}
module.exports={createPartnerCommissionReports};
'''
(root/'functions/partnerCommissionReports.js').write_text(prefix+body+suffix)
print('Built reports from the deployed payout generator with policy-specific allocation changes.')
