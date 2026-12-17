export function acceptTunnelCheck(checks, data, station, now = Date.now()) {
  const key = data.action + station;
  const pending = checks.get(key);
  if (!station || !pending?.requestId || pending.requestId !== data.requestId) return false;
  if (typeof data.tunnelConnected !== 'boolean' || !Number.isFinite(pending.sent)) return false;
  if (now < pending.sent || now - pending.sent > 10_000 || Number(data.status ?? data.statuscode) !== 1) return false;
  checks.delete(key);
  return true;
}

export function verifiedTunnel(status, now) {
  return status?.tunnelConnected === true && status.checkedAt > 0 && now >= status.checkedAt &&
    now - status.checkedAt < 70_000;
}

export function tunnelIsUp(data) {
  // Generic connected/ssh/ngrok flags may describe the device or a saved intent.
  return data.tunnelConnected === true;
}
