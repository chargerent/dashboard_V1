import {normalizeCheckoutMethods} from './checkoutMethods.mjs';
import {applyKioskPricingOverride} from './clientStationSettings.mjs';
import {cardTerminalForStation} from './cardTerminals.mjs';

export const STATION_CHECKOUT_SCHEMA = 1;

const localBillingOwner = 'local_station_v1';
const checkoutFields = ['pricing', 'hardware', 'mobileCheckout', 'ctf7Checkout', 'paymentTerminal', 'clientSettingsOverrides'];
const legacyGatewayRoutes = {
  PAYTERP68: {method: 'card', adapter: 'Payter P68'},
  APOLLO: {method: 'card', adapter: 'Apollo'},
  NAYAX: {method: 'card', adapter: 'Nayax'},
  SCANNER: {method: 'credential_scan', adapter: 'Legacy scanner'},
  RFID: {method: 'rfid', adapter: 'Legacy RFID'},
};

function inferSelection(pricing, hardware, evidence) {
  if (String(pricing.text || '').trim().toUpperCase() === 'EVENT - COMP') return ['card'];
  if (hardware.scannerOnly === true) return ['credential_scan'];
  if (pricing.offline === true && pricing.phoneCheckout !== true && pricing.barcodeCheckout !== true &&
      pricing.rfidCheckout !== true && !evidence.some(route => route.method !== 'button' && route.status === 'configured')) return ['button'];
  const methods = new Set(evidence.map(({method}) => method));
  const gateway = legacyGatewayRoutes[hardware.gateway];
  if (gateway) methods.add(gateway.method);
  if (pricing.phoneCheckout === true) methods.add('phone');
  if (pricing.barcodeCheckout === true) methods.add('barcode');
  if (pricing.rfidCheckout === true) methods.add('rfid');
  if (pricing.qrCheckout === true) methods.add('qr');
  if (hardware.checkoutExecution === 'local' && (pricing.cardCheckout !== false || !methods.size)) methods.add('card');
  if (pricing.cardCheckout === true) methods.add('card');
  return [...methods];
}

/**
 * Phase 1 view of a published station. Route evidence comes from the adapter
 * that owns checkout. It describes configuration, never live inventory or
 * physical readiness. Legacy flags by themselves cannot authorize a new route.
 *
 * Existing backends read the materialized station document. Separately expose
 * a saved override for comparison so stale defaults or an unapplied override
 * cannot replace the current runtime selection during a migration.
 */
export function resolveStationCheckoutConfiguration(station, routeEvidence = []) {
  const pricing = station.pricing || {};
  const hardware = station.hardware || {};
  const local = hardware.checkoutExecution === 'local' && hardware.billingOwner === localBillingOwner;
  const issues = [];
  let explicit;
  let savedOverride = null;
  try {
    explicit = normalizeCheckoutMethods(pricing.checkoutMethods);
  } catch {
    issues.push('invalid-method-list');
  }
  if (station.clientSettingsOverrides?.pricing) {
    try {
      savedOverride = applyKioskPricingOverride(station);
    } catch {
      issues.push('invalid-pricing-override');
    }
  }
  if ((hardware.checkoutExecution === 'local') !== (hardware.billingOwner === localBillingOwner)) {
    issues.push('local-owner-mismatch');
  }
  if (pricing.offline === true && pricing.stripeOfflinePayments === true) {
    issues.push('free-and-deferred-conflict');
  }

  const evidence = routeEvidence.map(({method, adapter, status, reason}) => ({method, adapter, status, reason}));
  const gateway = hardware.scannerOnly === true
    ? {method: 'credential_scan', adapter: 'Legacy scanner'}
    : legacyGatewayRoutes[hardware.gateway];
  if (gateway && !evidence.some(route => route.method === gateway.method)) {
    evidence.push({...gateway, status: 'legacy', reason: 'Existing gateway'});
  }

  const selected = explicit || inferSelection(pricing, hardware, evidence);
  const methods = new Set(selected);
  for (const route of evidence) {
    if (['configured', 'pilot', 'legacy'].includes(route.status) && !methods.has(route.method)) {
      // Preserve the observed route while surfacing the conflict for review.
      methods.add(route.method);
      issues.push('existing-route-outside-method-list');
    }
  }
  const routes = [...methods].flatMap(method => {
    const observed = evidence.filter(route => route.method === method);
    if (observed.length) return observed.map(route => ({...route, selected: selected.includes(method)}));
    const blocked = local && ['qr', 'rfid'].includes(method);
    return [{method, selected: true, adapter: local ? 'Local station' : 'Unverified',
      status: blocked ? 'blocked' : 'unverified',
      reason: blocked ? 'Unsupported by the local checkout API' : 'No matching adapter configuration'}];
  });

  let cardTerminal = '';
  try {
    cardTerminal = cardTerminalForStation(station);
  } catch {
    issues.push('invalid-card-terminal');
  }

  return {
    schemaVersion: STATION_CHECKOUT_SCHEMA,
    stationId: station.stationid,
    provisionId: station.provisionid,
    newRentalsEnabledByStation: station.active === true && station.enabled !== false && station.disabled !== true,
    selectionSource: explicit ? 'Explicit methods' : 'Legacy settings',
    routes,
    hardware: {gateway: hardware.gateway ?? '', cardTerminal, checkoutExecution: hardware.checkoutExecution ?? '',
      billingOwner: hardware.billingOwner ?? '', qrControlOwner: station.mobileCheckout?.controlOwner ?? ''},
    policy: {plan: pricing.text ?? '', gatewayOption: hardware.gatewayoptions ?? hardware.gatewayOptions ?? '',
      touch: pricing.touch ?? null, freeButtonRequested: selected.includes('button'),
      deferredCardRequested: pricing.stripeOfflinePayments === true,
      returnPathVerified: station.mobileCheckout?.returnPathVerified === true},
    issues,
    // Compatibility fields are internal. Send only the display fields above
    // to a client. Legacy offer versions, credentials and provider settings
    // keep their original representation during the shadow comparison.
    legacyFields: Object.fromEntries(checkoutFields.filter(key => Object.hasOwn(station, key)).map(key => [key, station[key]])),
    savedOverride,
  };
}

export function stationForLegacyCheckout(station, configuration) {
  if (configuration.schemaVersion !== STATION_CHECKOUT_SCHEMA || configuration.stationId !== station.stationid ||
      configuration.provisionId !== station.provisionid) {
    throw new Error('Checkout configuration and station do not match.');
  }
  const projected = {...station};
  for (const key of checkoutFields) {
    const retained = Object.hasOwn(configuration.legacyFields, key);
    if (retained !== Object.hasOwn(station, key) || (retained && configuration.legacyFields[key] !== station[key])) {
      throw new Error('Rebuild checkout configuration from the current station snapshot.');
    }
    if (retained) projected[key] = configuration.legacyFields[key];
  }
  return projected;
}
