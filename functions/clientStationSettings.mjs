// Shared editor fields only. Device identity, terminal serials and runtime
// inventory never travel from one station to another.
import {normalizeCheckoutPricing} from './checkoutMethods.mjs';
import {hardwareForCardTerminal} from './cardTerminals.mjs';
export const SHARED_SECTIONS = ['info', 'hardware', 'pricing', 'formoptions', 'marketingoptions', 'analyticsoptions'];
export const LOCATION_FIELDS = ['location', 'place', 'address', 'city', 'state', 'zip', 'country', 'autoGeocode', 'lat', 'lon', 'locationtype'];
export const ADDRESS_FIELDS = LOCATION_FIELDS.filter(key => key !== 'place');
const INFO_FIELDS = ['account', 'accountpercent', 'group', 'rep', 'reppercent'];
const HARDWARE_FIELDS = ['vendor', 'checkoutExecution', 'billingOwner', 'serialPort', 'boardCount', 'slotsPerBoard', 'quarantine', 'audio', 'power', 'modversion', 'mode', 'hrate', 'screen', 'volume', 'port', 'server'];
export const GATEWAY_FIELDS = ['gateway', 'gatewayoptions', 'scannerOnly', 'cardTerminal'];
const pick = (value, fields) => Object.fromEntries(fields.filter(key => Object.hasOwn(value || {}, key)).map(key => [key, structuredClone(value[key])]));
const replaceFields = (target, value, fields) => ({...Object.fromEntries(Object.entries(target || {}).filter(([key]) => !fields.includes(key))), ...pick(value, fields)});
export function readAddress(info = {}) {
  return Object.fromEntries(ADDRESS_FIELDS.map(key => [key, key === 'autoGeocode' ? info[key] !== false : info[key] ?? (key === 'address' ? info.stationaddress : '') ?? '']));
}
export function sameAddress(a, b, {knownOnly = false} = {}) {
  const current = readAddress(a), previous = readAddress(b);
  const normalize = (key, item) => ['lat', 'lon'].includes(key) && item !== '' ? Number(item) : typeof item === 'string' ? item.trim().toUpperCase() : item;
  return ADDRESS_FIELDS.every(key => knownOnly && (current[key] === '' || key === 'autoGeocode' && !Object.hasOwn(a || {}, key)) || normalize(key, current[key]) === normalize(key, previous[key]));
}
export function hasAddress(info) {
  return Object.entries(readAddress(info)).some(([key, value]) => key !== 'autoGeocode' && String(value).trim() !== '');
}
export function applyAddressDefaults(kiosk, defaults, previousInfo = null) {
  const overrides = {...kiosk.clientSettingsOverrides};
  if (!Object.hasOwn(overrides, 'location')) {
    overrides.location = hasAddress(kiosk.info) && (!previousInfo || !sameAddress(kiosk.info, previousInfo, {knownOnly: true})) ? readAddress(kiosk.info) : null;
  }
  const address = overrides.location || readAddress(defaults);
  const info = {...kiosk.info, ...address};
  if (Object.hasOwn(info, 'stationaddress')) info.stationaddress = info.address;
  return {...kiosk, info, clientSettingsOverrides: overrides};
}
export function readSharedSection(kiosk, section) {
  if (section === 'info') return {...pick(kiosk?.info, INFO_FIELDS), ...readAddress(kiosk?.info)};
  if (section === 'hardware') return pick(kiosk?.hardware, HARDWARE_FIELDS);
  // The Pricing tab owns the gateway controls; the stored fields stay in hardware.
  if (section === 'pricing') return {pricing: structuredClone(kiosk?.pricing || {}), hardware: pick(kiosk?.hardware, GATEWAY_FIELDS)};
  return structuredClone(kiosk?.[section] || {});
}
export function applyKioskPricingOverride(kiosk) {
  if (!kiosk.clientSettingsOverrides?.pricing) return kiosk;
  const pricing = normalizeCheckoutPricing(structuredClone(kiosk.clientSettingsOverrides.pricing));
  return {...kiosk, pricing, hardware: hardwareForCardTerminal(kiosk.hardware, pricing)};
}
// Terminal-aware Pricing owns Touch. Older app profiles remain a fallback for
// stations whose pricing has not yet been saved with the terminal editor.
export function hasPricingTouchSetting(kiosk) {
  return typeof kiosk.clientSettingsOverrides?.pricing?.touch === 'boolean' ||
    typeof kiosk.pricing?.cardTerminal === 'string' && typeof kiosk.pricing?.touch === 'boolean';
}
export function applySharedSections(kiosk, sections, {locationDefaults = false, previousInfo = null} = {}) {
  let next = {...kiosk};
  for (const [section, value] of Object.entries(sections)) {
    if (section === 'info') {
      next.info = replaceFields(next.info, value, INFO_FIELDS);
      if (locationDefaults) next = applyAddressDefaults(next, value, previousInfo);
    }
    else if (section === 'hardware') next.hardware = replaceFields(next.hardware, value, HARDWARE_FIELDS);
    else if (section === 'pricing') {
      next.pricing = normalizeCheckoutPricing(structuredClone(kiosk.clientSettingsOverrides?.pricing || value.pricing || {}));
      next.hardware = hardwareForCardTerminal(kiosk.clientSettingsOverrides?.pricing ? next.hardware : replaceFields(next.hardware, value.hardware, GATEWAY_FIELDS), next.pricing);
    } else if (SHARED_SECTIONS.includes(section)) next[section] = structuredClone(value);
  }
  return next;
}
