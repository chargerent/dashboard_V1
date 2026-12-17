// Shared, currency-explicit policy for server calculations and portal estimates.
export const CHARGEDROPS_CHARGER_COST_CENTS = 1800;
export const CHARGEDROPS_CHARGER_COST_CURRENCY = 'usd';
export const CHARGEDROPS_REVENUE_BASIS_VERSION = 'gross_minus_refunds_taxes_and_missing_chargers_v2';
const normalized = value => String(value || '').trim().toLowerCase().replace(/[ -]+/g, '_');
const failed = new Set(['vend_failed', 'failed', 'canceled', 'cancelled', 'purchase_pending', 'purchased_pending']);
const missing = new Set(['purchased', 'missing', 'lost', 'not_returned', 'non_returned']);

export function confirmedMissingChargeDropsCharger(rental = {}) {
  if (rental.excludeFromReporting || failed.has(normalized(rental.status)) || failed.has(normalized(rental.vendState))) return false;
  const physical = normalized(rental.physicalReturnStatus);
  if (physical === 'returned') return false;
  const supportClose = normalized(rental.returnType).includes('support') || rental.supportBillingClose != null;
  if (rental.returnTime && physical !== 'outstanding' && !supportClose) return false;
  return rental.missingChargerConfirmed === true || missing.has(normalized(rental.status)) || rental.purchaseCharge?.state === 'captured';
}

export function chargeDropsMissingChargerCost(rental, currency = 'usd') {
  if (!confirmedMissingChargeDropsCharger(rental)) return 0;
  if (currency !== CHARGEDROPS_CHARGER_COST_CURRENCY) throw new Error('A USD 18 ChargeDrops replacement cost requires a USD revenue statement; configure the replacement cost for this currency before paying shares.');
  return CHARGEDROPS_CHARGER_COST_CENTS;
}

export function isChargeDropsClient(profile = {}) {
  return profile.revShareModel === 'chargedrops' || profile.product === 'chargedrops' || profile.portalBrand === 'chargedrops' || profile.products?.chargedrops === true;
}

export function isShareableChargeDropsRental(rental = {}) {
  if (rental.excludeFromReporting || normalized(rental.reportingReturnType || rental.returnType) === 'vend_reset') return false;
  const status = normalized(rental.reportingStatus || rental.status);
  return !failed.has(status);
}

export function isFrozenPayoutReport(report = {}) {
  return !['pending_approval', 'ready_to_send'].includes(report.status) || Boolean(report.approvedAt || report.paidAt || report.sentAt || report.approvalStartedAt || report.transfer?.id || report.approvedByUid || report.sends?.length);
}
