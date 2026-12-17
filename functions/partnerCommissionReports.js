/* eslint-env node */
// Retains the deployed report structure and approval workflow. Only policy locations
// use the new allocation path; historical periods and other partners keep their basis.
const {policyPartnerShares}=require('./partnerCommissionPolicy.mjs');
const {hasCommissionRule,rentalCommissionInput,addCommissionCohort,allocateCommissionCohorts,loadCommissionSnapshots,loadLossCostCarryIn}=require('./partnerCommissionAccounting');
const {isShareableChargeDropsRental}=require('./chargeDropsLossCost.mjs');
const {rentalRevenueBasis,centsToMoney,isCompanyManagedChargeDrops,shouldCreatePartnerPayout,REVENUE_BASIS_VERSION}=require('./chargeDropsRevenue');
function createPartnerCommissionReports(deps) {
const {db,functions,cents,normalizePayoutSchedule,shouldRunPayoutSchedule,getPayoutPeriod,getPayoutContactEmail,getPayoutContactName,isValidEmail,getPayoutAdminEmail,streamPayoutRentalsForPeriod}=deps;
function getProfileMaps(users) {
  const byClientId = new Map();
  users.forEach((profile) => {
    const clientId = String(profile.clientId || "").trim().toUpperCase();
    if (clientId) byClientId.set(clientId, profile);
  });
  return {byClientId};
}

function createPartnerLeaseReports({users, kiosks, referenceDate, includeAllSchedules = false}) {
  const reports = [];
  users.filter((profile) => profile.role === "partner" || profile.partner === true).forEach((partner) => {
    const schedule = normalizePayoutSchedule(partner.paymentSchedule);
    if (!includeAllSchedules && !shouldRunPayoutSchedule(schedule, referenceDate)) return;
    const period = getPayoutPeriod(schedule, referenceDate);
    const partnerId = String(partner.clientId || "").trim().toUpperCase();
    if (!partnerId) return;
    const partnerKiosks = kiosks.filter((kiosk) => (
      (hasCommissionRule(kiosk, users, period.start) ? policyPartnerShares({kiosk, users, at: period.start}).shares.some(row => row.partnerId === partnerId) : String(kiosk?.info?.rep || "").trim().toUpperCase() === partnerId) &&
      String(kiosk?.pricing?.kioskmode || "").trim().toUpperCase() === "LEASE"
    ));
    if (!partnerKiosks.length) return;
    const rows = partnerKiosks.map((kiosk) => {
      const leaseAmount = Number(kiosk?.pricing?.leaseamount) || 0;
      const policy = hasCommissionRule(kiosk, users, period.start) ? policyPartnerShares({kiosk, users, at: period.start}) : null;
      const percent = policy ? policy.shares.find(row => row.partnerId === partnerId).percent : Number(kiosk?.info?.reppercent) || Number(partner.commission) || 0;
      return {
        stationid: kiosk.stationid || "",
        location: kiosk?.info?.location || kiosk?.info?.place || "",
        leaseAmount: cents(leaseAmount),
        percent: cents(percent),
        share: cents(leaseAmount * (percent / 100)),
      };
    });
    const partnerEmail = getPayoutContactEmail(partner);
    if (!isValidEmail(partnerEmail)) return;
    const adminEmail = getPayoutAdminEmail(partner.paymentAdmin);
    reports.push({
      id: `lease-partner-${period.key}-${partnerId}`.toLowerCase(),
      type: "lease_partner",
      model: "lease",
      status: "ready_to_send",
      period,
      paymentSchedule: schedule,
      paymentAdmin: String(partner.paymentAdmin || "george").trim().toLowerCase() || "george",
      adminEmail,
      partner: {
        uid: partner.uid || "",
        clientId: partnerId,
        name: getPayoutContactName(partner),
        email: partnerEmail,
        username: partner.username || "",
      },
      totals: {
        locationCount: rows.length,
        leaseTotal: cents(rows.reduce((sum, row) => sum + row.leaseAmount, 0)),
        partnerShare: cents(rows.reduce((sum, row) => sum + row.share, 0)),
      },
      lines: rows,
    });
  });
  return reports;
}

async function createPurchaseApprovalReports({users, kiosks, referenceDate, includeAllSchedules = false}) {
  const reportGroups = new Map();
  const {byClientId} = getProfileMaps(users);
  users.filter((profile) => (
    profile.role !== "admin" &&
    profile.role !== "partner" &&
    profile.partner !== true &&
    ["purchase", "chargedrops"].includes(String(profile.revShareModel || "").toLowerCase())
  )).forEach((client) => {
    const schedule = normalizePayoutSchedule(client.paymentSchedule);
    if (!includeAllSchedules && !shouldRunPayoutSchedule(schedule, referenceDate)) return;
    const period = getPayoutPeriod(schedule, referenceDate);
    const clientId = String(client.clientId || "").trim().toUpperCase();
    if (!clientId) return;
    const purchaseKiosks = kiosks.filter((kiosk) => (
      String(kiosk?.info?.client || kiosk?.info?.clientId || "").trim().toUpperCase() === clientId &&
      String(kiosk?.pricing?.kioskmode || "").trim().toUpperCase() !== "LEASE"
    ));
    if (!purchaseKiosks.length) return;
    const stationIds = new Set(purchaseKiosks.map((kiosk) => String(kiosk.stationid || "").trim()).filter(Boolean));
    const group = reportGroups.get(period.key) || {
      period,
      seeds: [],
      stationToSeed: new Map(),
    };
    const seed = {
      client,
      clientId,
      model: String(client.revShareModel || "purchase").toLowerCase(),
      schedule,
      period,
      purchaseKiosks,
      stationIds,
      totalRevenue: 0,
      grossRevenue: 0,
      refunds: 0,
      taxes: 0,
      qualifyingRevenue: 0,
      missingChargerCost: 0,
      missingChargerCount: 0,
      lossCostCarry: {cents:0,reportId:''},
      currencies: new Set(),
      rentalCount: 0,
      revenueByStation: new Map(),
      grossByStation: new Map(),
      refundsByStation: new Map(),
      taxesByStation: new Map(),
      rentalCountByStation: new Map(),
      policyStationIds: new Set(purchaseKiosks.filter(kiosk => hasCommissionRule(kiosk, users, period.end)).map(kiosk => String(kiosk.stationid).trim())),
      commissionCohorts: new Map(),
    };
    group.seeds.push(seed);
    stationIds.forEach((stationid) => {
      group.stationToSeed.set(stationid, seed);
    });
    reportGroups.set(period.key, group);
  });

  for (const group of reportGroups.values()) {
    for(const seed of group.seeds)if(seed.model==='chargedrops')seed.lossCostCarry=await loadLossCostCarryIn(db,seed.client.uid,group.period.start);
    const snapshots = group.seeds.some(seed => seed.policyStationIds.size) ? await loadCommissionSnapshots(db,group.period.start,group.period.end) : new Map();
    await streamPayoutRentalsForPeriod(group.period, (rental) => {
      const stationid = String(rental.rentalStationid || "").trim();
      const seed = group.stationToSeed.get(stationid);
      if (!seed) return;
      if(seed.model==='chargedrops'){
        if(!isShareableChargeDropsRental(rental))return;
      }else if(['purchased','purchase-pending','purchased-pending'].includes(String(rental.reportingStatus||rental.status||'').toLowerCase()))return;

      const revenue = Number(rental.totalCharged) || 0;
      seed.totalRevenue += revenue;
      if (seed.model === "chargedrops") {
        const country = String(
            seed.client?.chargedrops?.location?.countryCode ||
            seed.client?.chargedrops?.city?.countryCode || "US",
        ).toUpperCase();
        const basis = rentalRevenueBasis(rental, {
          fallbackCurrency: country === "CA" ? "cad" : "usd",
          deductMissingChargers: true,
        });
        const gross = centsToMoney(basis.grossCents);
        const refunds = centsToMoney(basis.refundCents);
        const taxes = centsToMoney(basis.taxCents);
        const qualifying = centsToMoney(basis.qualifyingCents);
        seed.grossRevenue += gross;
        seed.refunds += refunds;
        seed.taxes += taxes;
        seed.qualifyingRevenue += qualifying;

        if (basis.currency) seed.currencies.add(basis.currency);
        seed.revenueByStation.set(
            stationid,
            (seed.revenueByStation.get(stationid) || 0) + qualifying,
        );
        seed.grossByStation.set(
            stationid,
            (seed.grossByStation.get(stationid) || 0) + gross,
        );
        seed.refundsByStation.set(
            stationid,
            (seed.refundsByStation.get(stationid) || 0) + refunds,
        );
        seed.taxesByStation.set(
            stationid,
            (seed.taxesByStation.get(stationid) || 0) + taxes,
        );
      } else {
        seed.revenueByStation.set(stationid, (seed.revenueByStation.get(stationid) || 0) + revenue);
      }
      seed.rentalCount += 1;
      seed.rentalCountByStation.set(stationid, (seed.rentalCountByStation.get(stationid) || 0) + 1);
      if(seed.model==='chargedrops'||seed.policyStationIds.has(stationid)) {
        const kiosk=seed.purchaseKiosks.find(k => String(k.stationid).trim()===stationid);
        const input=rentalCommissionInput({kiosk,users,rental,snapshot:snapshots.get(rental.id)});
        const loss=addCommissionCohort(seed.commissionCohorts,seed.model==='chargedrops'?'client':stationid,input);
        if(seed.model==='chargedrops'){seed.missingChargerCost+=loss.costAdded/100;seed.missingChargerCount+=loss.missingChargerCount;}
        if(seed.model!=="chargedrops")seed.totalRevenue += input.revenue-revenue;
      }
    });
  }

  const reports = [];
  for (const group of reportGroups.values()) {
    group.seeds.forEach((seed) => {
      const isChargeDrops = seed.model === "chargedrops";
      const chargeDropsAllocation=isChargeDrops?allocateCommissionCohorts(seed.commissionCohorts.get('client')||new Map(),{extraCostCents:seed.lossCostCarry.cents}):null;
      const totalRevenue = cents(isChargeDrops ? chargeDropsAllocation.distributableRevenue : seed.totalRevenue);
      if (totalRevenue <= 0 && seed.rentalCount === 0) return;

      const profileClientPercent = Number(seed.client.revShare ?? seed.client.commission) || 0;
      let clientShare = 0;
      const stationClientPercents = [];
      const partnerMap = new Map();
      if(chargeDropsAllocation){
        clientShare=chargeDropsAllocation.clientShare;
        for(const part of chargeDropsAllocation.partners){
          if(!shouldCreatePartnerPayout(seed.client,part.partnerId))continue;
          partnerMap.set(part.partnerId,{clientId:part.partnerId,name:getPayoutContactName(byClientId.get(part.partnerId))||part.partnerId,email:getPayoutContactEmail(byClientId.get(part.partnerId)),revenue:part.revenue,share:part.share,rentalCount:part.rentalCount,percent:part.percent});
        }
      }
      seed.purchaseKiosks.forEach((kiosk) => {
        const stationid = String(kiosk.stationid || "").trim();
        const stationRevenue = Number(seed.revenueByStation.get(stationid) || 0);
        const stationClientPercent = profileClientPercent > 0 ?
          profileClientPercent :
          (Number(kiosk?.info?.accountpercent) || 0);
        stationClientPercents.push(stationClientPercent);
        if(isChargeDrops)return;
        const cohorts=seed.commissionCohorts.get(stationid);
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

        const repId = String(kiosk?.info?.rep || "").trim().toUpperCase();
        if (!repId) return;
        if (!shouldCreatePartnerPayout(seed.client, repId)) return;
        const percent = Number(kiosk?.info?.reppercent) || Number(byClientId.get(repId)?.commission) || 0;
        const existing = partnerMap.get(repId) || {
          clientId: repId,
          name: getPayoutContactName(byClientId.get(repId)) || repId,
          email: getPayoutContactEmail(byClientId.get(repId)),
          revenue: 0,
          share: 0,
          rentalCount: 0,
          percent,
        };
        existing.revenue = cents(existing.revenue + stationRevenue);
        existing.share = cents(existing.share + (stationRevenue * (percent / 100)));
        existing.rentalCount += Number(seed.rentalCountByStation.get(stationid) || 0);
        partnerMap.set(repId, existing);
      });
      const uniqueClientPercents = [...new Set(stationClientPercents.map((percent) => cents(percent)))];
      const displayClientPercent = uniqueClientPercents.length === 1 ? uniqueClientPercents[0] : cents(profileClientPercent);
      const companyManaged = isCompanyManagedChargeDrops(seed.client);

      const clientEmail = getPayoutContactEmail(seed.client);
      const adminEmail = getPayoutAdminEmail(seed.client.paymentAdmin);
      reports.push({
        id: `${seed.model}-client-${seed.period.key}-${seed.clientId}`.toLowerCase(),
        type: "purchase_approval",
        model: seed.model,
        status: "pending_approval",
        period: seed.period,
        paymentSchedule: seed.schedule,
        paymentAdmin: String(seed.client.paymentAdmin || "george").trim().toLowerCase() || "george",
        adminEmail,
        client: {
          uid: seed.client.uid || "",
          clientId: seed.clientId,
          name: getPayoutContactName(seed.client),
          email: clientEmail,
          username: seed.client.username || "",
          percent: displayClientPercent,
        },
        totals: {
          stationCount: seed.purchaseKiosks.length,
          rentalCount: seed.rentalCount,
          totalRevenue,
          ...(isChargeDrops ? {
            grossRevenue: cents(seed.grossRevenue),
            refunds: cents(seed.refunds),
            taxes: cents(seed.taxes),
            qualifyingRevenue: totalRevenue,
            missingChargerCount: seed.missingChargerCount,
            missingChargerCost: cents(seed.missingChargerCost),
            chargerCostCarryIn: seed.lossCostCarry.cents/100,
            chargerCostDeduction: cents(Math.min(seed.qualifyingRevenue,seed.missingChargerCost+seed.lossCostCarry.cents/100)),
            unrecoveredChargerCost: chargeDropsAllocation.unrecoveredChargerCost,
          } : {}),
          clientShare: cents(clientShare),
          ...(companyManaged ? {
            companyRetained: cents(totalRevenue - clientShare),
          } : {}),
        },
        partnerBreakdown: Array.from(partnerMap.values()).filter((partner) => partner.share > 0),
        stationids: Array.from(seed.stationIds),
        ...(isChargeDrops ? {
          revenueBasis: REVENUE_BASIS_VERSION,
          chargerLossCostPolicy: {unitCostCents:1800,currency:'usd',carryFromReportId:seed.lossCostCarry.reportId},
          currency: seed.currencies.size === 1 ? [...seed.currencies][0] :
            seed.currencies.size === 0 ? "" : "mixed",
        } : {}),
      });
    });
  }

  return reports;
}

return {lease:createPartnerLeaseReports,purchase:createPurchaseApprovalReports};
}
module.exports={createPartnerCommissionReports};
