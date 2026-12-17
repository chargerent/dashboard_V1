'use strict';

const AVAILABILITY_URL = 'https://us-central1-node-red-alerts.cloudfunctions.net/support_disneyAvailability';

function inventoryCount(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 30 ? value : null;
}

async function fetchDlpKiosks({ stationIds, fetchImpl = globalThis.fetch }) {
  const allowed = new Set(stationIds);
  const response = await fetchImpl(AVAILABILITY_URL, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Availability service returned HTTP ${response.status}`);
  const data = await response.json();
  if (data?.ok !== true || !Array.isArray(data.stations) || data.stations.length > 30) {
    throw new Error('Invalid availability service response');
  }
  const seen = new Set();
  return data.stations.filter(station => allowed.has(station?.stationId)).map(station => {
    if (seen.has(station.stationId)) throw new Error('Duplicate availability station');
    seen.add(station.stationId);
    const online = station.online === true;
    return {
      stationid: station.stationId,
      count: online && station.enabled === true ? inventoryCount(station.availableChargers) : 0,
      total: online ? inventoryCount(station.occupiedChargers) : null,
    };
  });
}

module.exports = { fetchDlpKiosks };
