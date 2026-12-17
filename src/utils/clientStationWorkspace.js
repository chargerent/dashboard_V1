import {isV2Kiosk} from './helpers.js';
import {managedDeviceKind} from './kioskManagedDevice.js';

// Firestore rental rules authorize client and partner reads through kioskAccess.
// Keep station batches below the per-query rule lookup limit, with headroom for
// the session checks performed by the same ruleset.
export const RENTAL_STATION_QUERY_BATCH_SIZE = 8;

export function batchRentalStationIds(stationIds) {
  return Array.from(
    {length: Math.ceil(stationIds.length / RENTAL_STATION_QUERY_BATCH_SIZE)},
    (_, index) => stationIds.slice(
      index * RENTAL_STATION_QUERY_BATCH_SIZE,
      index * RENTAL_STATION_QUERY_BATCH_SIZE + RENTAL_STATION_QUERY_BATCH_SIZE,
    ),
  );
}

export const stationClientId = kiosk => String(kiosk?.info?.client || kiosk?.info?.clientId || '').trim().toUpperCase();
export const isClientWorkspaceStation = (kiosk, device) => isV2Kiosk(kiosk) ||
  kiosk?.profileCapabilities?.chargerentApp === true || managedDeviceKind(device) === 'integrated_kiosk';
export const canEditClientStation = (user, kiosk) => {
  if (user?.isAdmin || user?.username === 'chargerent') return true;
  if (!user?.commands?.edit && !user?.commands?.['client edit']) return false;
  const partner = user?.partner === true || user?.role === 'partner';
  const scope = partner ? kiosk?.info?.rep : stationClientId(kiosk);
  return Boolean(user?.clientId) && String(scope || '').trim().toUpperCase() === String(user.clientId).trim().toUpperCase();
};

// Group requests by the ownership boundary, so Firestore never returns a
// previous client's rentals after a station is transferred.
export function stationRentalScopes(stationIds, stations, user, minimum = '') {
  const byId = new Map(stations.map(station => [station.stationid, station]));
  const grouped = new Map();
  for (const id of stationIds) {
    const partner = user?.partner === true || user?.role === 'partner';
    if (!user?.isAdmin && partner && user?.partnerAccessVersion === 1 && !byId.has(id)) continue;
    const since = user?.isAdmin ? '' : partner
      ? byId.get(id)?.info?.partnerRentalSince?.[String(user.clientId).toUpperCase()] || ''
      : byId.get(id)?.clientAssignment?.assignedAt || '';
    const from = since > minimum ? since : minimum;
    const ids = grouped.get(from) || [];
    ids.push(id); grouped.set(from, ids);
  }
  return [...grouped].flatMap(([since, ids]) => batchRentalStationIds(ids)
    .map(stationIds => ({stationIds, since})));
}
