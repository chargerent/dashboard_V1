/* eslint-env node */
const DISNEY_CLIENT_ID = "DISNEYPARIS";
const FRESHNESS_MS = 10 * 60 * 1000;
const PUBLIC_SOURCE_FIELDS = [
  "stationid", "info.client", "info.location", "info.place", "count", "total",
  "timestamp", "lastUpdate", "active", "enabled", "disabled", "status",
];

function stationId(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  const match = /^(?:S|FR10)(\d{2})$/.exec(normalized);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 30) return null;
  return `FR10${match[1]}`;
}

function timestampMillis(value) {
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value !== "string" || !value.trim()) return NaN;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`;
  return Date.parse(normalized);
}

function publicStation(kiosk, now) {
  const id = stationId(kiosk?.stationid);
  // Recheck ownership after the query; never expose another client's station.
  if (!id || kiosk?.info?.client !== DISNEY_CLIENT_ID) return null;
  const times = [kiosk.timestamp, kiosk.lastUpdate].map(timestampMillis)
      .filter(value => Number.isFinite(value) && value <= now + 60 * 1000);
  const reportedAt = times.length ? Math.max(...times) : null;
  const online = reportedAt !== null && now - reportedAt <= FRESHNESS_MS;
  const enabled = kiosk.active !== false && kiosk.enabled !== false && kiosk.disabled !== true &&
      !String(kiosk.status || "").toLowerCase().includes("pending");
  const count = ["number", "string"].includes(typeof kiosk.count) && String(kiosk.count).trim() !== "" ?
    Number(kiosk.count) : NaN;
  const validCount = Number.isSafeInteger(count) && count >= 0 && count <= 300;
  const occupied = ["number", "string"].includes(typeof kiosk.total) && String(kiosk.total).trim() !== "" ?
    Number(kiosk.total) : NaN;
  const validOccupied = Number.isSafeInteger(occupied) && occupied >= 0 && occupied <= 30;
  const status = !enabled ? "disabled" : !online ? "offline" :
    !validCount ? "unknown" : count > 0 ? "available" : "sold_out";
  return {
    stationId: id,
    stationCode: `S${id.slice(-2)}`,
    location: String(kiosk.info?.location || "Disneyland Paris").slice(0, 160),
    name: String(kiosk.info?.place || `Station ${Number(id.slice(-2))}`).slice(0, 160),
    online,
    enabled,
    status,
    availableChargers: !online || !enabled ? 0 : validCount ? count : null,
    occupiedChargers: online && validOccupied ? occupied : null,
    lastUpdated: reportedAt === null ? null : new Date(reportedAt).toISOString(),
  };
}

function createDisneyAvailabilityHandler({db, now = Date.now}) {
  return async (req, res) => {
    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    if (req.method === "OPTIONS") return res.status(204).end();
    if (!["GET", "HEAD"].includes(req.method)) {
      res.set("Allow", "GET, HEAD, OPTIONS");
      return res.status(405).json({ok: false, error: "method-not-allowed"});
    }
    const query = req.query || {};
    if (Object.keys(query).some(key => key !== "station")) {
      return res.status(400).json({ok: false, error: "Only the station query parameter is supported."});
    }
    const requested = query.station === undefined ? null : stationId(query.station);
    if (query.station !== undefined && !requested) {
      return res.status(400).json({ok: false, error: "Use a Disney station code such as S01 or FR1001."});
    }
    try {
      const snapshot = await db.collection("kiosks").where("info.client", "==", DISNEY_CLIENT_ID)
          .select(...PUBLIC_SOURCE_FIELDS).limit(101).get();
      if (snapshot.docs.length > 100) throw new Error("Unexpected station count");
      const checkedAt = now();
      const stations = snapshot.docs.map(doc => publicStation(doc.data(), checkedAt)).filter(Boolean);
      if (new Set(stations.map(station => station.stationId)).size !== stations.length) {
        throw new Error("Ambiguous station identity");
      }
      const selected = stations.filter(station => !requested || station.stationId === requested)
          .sort((left, right) => left.stationId.localeCompare(right.stationId));
      if (requested && !selected.length) return res.status(404).json({ok: false, error: "Station not found."});
      if (req.method === "HEAD") return res.status(200).end();
      return res.status(200).json({ok: true, checkedAt: new Date(checkedAt).toISOString(), stations: selected});
    } catch {
      return res.status(503).json({ok: false, error: "Station availability is temporarily unavailable."});
    }
  };
}

module.exports = {createDisneyAvailabilityHandler, publicStation, stationId};
