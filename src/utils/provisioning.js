import { calculateRateArray } from './kioskPricing.js';
import { stationBrand } from './stationBrand.js';

export const V2_KIOSK_TYPES = new Set(['CT3', 'CT4', 'CT8', 'CT12', 'CK24', 'CK48']);

export const normalizeProvisionCountry = (value) => {
  const country = String(value || '').trim().toUpperCase();
  if (['CA', 'CAN', 'CANADA'].includes(country)) return 'CA';
  if (['FR', 'EUR', 'FRANCE'].includes(country)) return 'FR';
  return 'US';
};

export const provisionCurrencyForCountry = (country) => (
  { US: { currency: 'US', symbol: '$' }, CA: { currency: 'CAN', symbol: '$' }, FR: { currency: 'EUR', symbol: '€' } }[normalizeProvisionCountry(country)]
);

// Stored enum values and connection details are case-sensitive.
export const normalizeProvisionFieldValue = (section, path, value) => {
  if (typeof value !== 'string') return value;
  if (section === 'hardware' && ['audio', 'quarantine.unit', 'vendor', 'checkoutExecution', 'billingOwner'].includes(path)) {
    return value.toLowerCase();
  }
  if (path === 'stationBrand' || (section === 'hardware' && ['serialPort', 'server'].includes(path))) return value;
  return value.toUpperCase();
};

export const isAiBoothProvision = (station) => (
  String(station?.provisionid || '').trim().toLowerCase().startsWith('aid-') ||
  String(station?.hardware?.type || '').trim().toUpperCase() === 'CA36'
);

export const applyDashboardAssignedStationId = (payload, station, assignedStationId) => {
  const nextPayload = { ...payload };

  if (isAiBoothProvision(station) && assignedStationId) {
    nextPayload.stationid = assignedStationId;
  } else {
    delete nextPayload.stationid;
  }

  return nextPayload;
};

// Build once for review and send that same payload after confirmation.
export const buildProvisionPayload = (formData, station, assignedStationId) => {
  let payload = JSON.parse(JSON.stringify(formData));
  payload.stationBrand = stationBrand(payload.stationBrand).value;
  payload.info.country = normalizeProvisionCountry(payload.info.country);
  payload.ui.mode = normalizeProvisionFieldValue('ui', 'mode', payload.ui.mode);
  for (const field of ['audio', 'server']) {
    payload.hardware[field] = normalizeProvisionFieldValue('hardware', field, payload.hardware[field]);
  }
  if (payload.hardware.quarantine) {
    payload.hardware.quarantine.unit = normalizeProvisionFieldValue('hardware', 'quarantine.unit', payload.hardware.quarantine.unit);
  }
  payload.pricing.rate = calculateRateArray(payload.pricing);
  payload.modules = {};
  delete payload.hardware.modversion;
  payload = applyDashboardAssignedStationId(payload, station, assignedStationId);
  if (V2_KIOSK_TYPES.has(String(payload.hardware.type || '').toUpperCase()) || /^(CA|FR|US)8\d{3}$/.test(payload.stationid || '')) {
    payload.wifi = { name: 'powerbank', password: '123456789' };
  }
  return payload;
};
