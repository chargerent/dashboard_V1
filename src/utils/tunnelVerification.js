export function acceptTunnelCheck(checks, data, station, now = Date.now()) {
  const key = data.action + station;
  const pending = checks.get(key);
  if (!pending || pending.requestId !== data.requestId) return false;
  if (now - pending.sent > 10_000 || Number(data.status ?? data.statuscode) !== 1) return false;
  checks.delete(key);
  return true;
}

export function verifiedTunnel(status, now) {
  return status?.tunnelConnected === true && status.checkedAt > 0 &&
    now - status.checkedAt < 70_000;
}
