export const STATION_BRANDS = Object.freeze([
  {value: 'chargerent', label: 'Chargerent', logo: 'chargerent-wordmark.png'},
  {value: 'eventcharging', label: 'Event Charging', logo: 'eventcharging-logo.svg'},
  {value: 'chargedrops', label: 'ChargeDrops', logo: 'chargedrops-logo.svg'},
]);

export function stationBrand(value) {
  const key = value == null || value === '' ? 'chargerent' : String(value).trim().toLowerCase();
  const brand = STATION_BRANDS.find(candidate => candidate.value === key);
  if (!brand) throw new Error('Choose Chargerent, Event Charging or ChargeDrops as the station brand.');
  return brand;
}

export function sharedStationBrand(kiosks = []) {
  const brands = new Set(kiosks.map(kiosk => {
    try {return stationBrand(kiosk.stationBrand).value;}
    catch {return '';}
  }));
  return brands.size > 1 ? '' : [...brands][0] ?? 'chargerent';
}

export function clientStationBrandDraftKey(userId, clientId, previewMode = false) {
  return `chargerent:client-brand:v1:${encodeURIComponent(userId)}:${previewMode ? 'preview' : 'dashboard'}:${encodeURIComponent(clientId)}`;
}

export function readClientStationBrandDraft(storage, key) {
  const raw = storage.getItem(key);
  if (raw === null) return undefined;
  const draft = JSON.parse(raw);
  if (draft?.version !== 1 || typeof draft.brand !== 'string' || !draft.brand) throw new Error('Invalid client branding draft.');
  return stationBrand(draft.brand).value;
}

export function saveClientStationBrandDraft(storage, key, value) {
  const brand = stationBrand(value).value;
  storage.setItem(key, JSON.stringify({version: 1, brand}));
}
