const SUPPORTED_TYPES = new Set(['CT3', 'CT4', 'CT8', 'CT12', 'CK24', 'CK40', 'CK48']);
export const WIFI_CHANGE_TIMEOUT_MS = 180000;
export const wifiTimestamp = value => value?.toMillis?.() ?? (value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(String(value || '')));
export const wifiModuleIds = kiosk => [...new Set((Array.isArray(kiosk?.modules) ? kiosk.modules : []).map(module => String(module.id || '').trim()).filter(Boolean))].sort();
const heartbeat = module => wifiTimestamp(module?.lastupdate || module?.lastUpdated || module?.lastupdated);
const owner = kiosk => String(kiosk?.info?.client || kiosk?.info?.clientId || '').trim().toUpperCase();

export function canChangeModuleWifi(kiosk, user) {
  return SUPPORTED_TYPES.has(String(kiosk?.hardware?.type || '').toUpperCase()) &&
    kiosk?.hardware?.checkoutExecution !== 'local' && wifiModuleIds(kiosk).length > 0 &&
    Boolean(user?.isAdmin || user?.role === 'admin' || user?.username === 'chargerent' || user?.commands?.['client edit'] === true);
}

export function modulesReadyForWifi(kiosk, now = Date.now(), moduleIds = wifiModuleIds(kiosk)) {
  const modules = (Array.isArray(kiosk?.modules) ? kiosk.modules : []).filter(module => moduleIds.includes(String(module.id)));
  return modules.length > 0 && modules.length === moduleIds.length && modules.every(module => {
    const age = now - heartbeat(module);
    return Number.isFinite(age) && age >= -10000 && age < 120000 && module.online !== false;
  });
}

export function wifiTelemetryProgress(kiosk, baseline, ssid, startedAt, ids = wifiModuleIds(baseline)) {
  const confirmed = ids.filter(id => {
    const report = kiosk.observedWifiByModule?.[id];
    const oldReport = baseline.observedWifiByModule?.[id];
    const module = kiosk.modules?.find(item => String(item.id) === id);
    const previous = baseline.modules?.find(item => String(item.id) === id);
    return report?.ssid === ssid &&
      wifiTimestamp(report.reportedAt) > Math.max(startedAt, wifiTimestamp(oldReport?.reportedAt) || 0) &&
      heartbeat(module) > Math.max(startedAt, heartbeat(previous) || 0) && module?.online !== false;
  });
  return {confirmedModuleCount: confirmed.length, moduleCount: ids.length, complete: ids.length > 0 && confirmed.length === ids.length};
}

function assertIdentity(current, expected) {
  if (current.stationid !== expected.stationid || current.provisionid !== expected.provisionid ||
    owner(current) !== owner(expected) || Number(current.clientAssignment?.version || 0) !== Number(expected.clientAssignment?.version || 0) ||
    JSON.stringify(wifiModuleIds(current)) !== JSON.stringify(wifiModuleIds(expected))) {
    throw new Error('The station assignment or modules changed. Reload the station before changing Wi-Fi.');
  }
}

// A separate command session keeps credentials out of the generic command log.
// The database is read for confirmation; only the controller command changes Wi-Fi.
export async function changeModuleWifi({kiosk, moduleId, allModules = moduleId == null, ssid, password, getToken, readStation, openSocket = url => new WebSocket(url),
  onProgress = () => {}, signal, timeoutMs = WIFI_CHANGE_TIMEOUT_MS, scopeTimeoutMs = 3000, pollMs = 2000, now = () => Date.now()}) {
  ssid = String(ssid || '').trim();
  if (!ssid || new TextEncoder().encode(ssid).length > 32) throw new Error('Enter a Wi-Fi network name of up to 32 bytes.');
  const checkAbort = () => {if (signal?.aborted) throw new Error('Wi-Fi confirmation stopped.');};
  checkAbort();
  onProgress({state: 'sending', message: 'Checking the station and connecting…'});
  const [token, baseline] = await Promise.all([getToken(), readStation(kiosk.stationid)]);
  checkAbort();
  assertIdentity(baseline, kiosk);
  const stationModuleIds = wifiModuleIds(baseline);
  const targetModuleIds = allModules ? stationModuleIds : [String(moduleId || '')];
  if (!targetModuleIds.length || targetModuleIds.some(id => !stationModuleIds.includes(id))) throw new Error('The selected module is no longer on this station. Reload before changing Wi-Fi.');
  if (!modulesReadyForWifi(baseline, now(), targetModuleIds)) throw new Error('All selected modules must be online before changing Wi-Fi.');
  const needsScopedBackend = !allModules && stationModuleIds.length > 1;
  const requestId = `wifi-${kiosk.stationid}-${crypto.randomUUID()}`;
  const socket = openSocket(`wss://chargerentstations.com/ws/commands?token=${encodeURIComponent(token)}`);
  return new Promise((resolve, reject) => {
    let finished = false, sent = false, backendConfirmed = false, latest = null, startedAt = 0, pollTimer, scopeTimer, scopeRequested = false;
    const connectionTimer = setTimeout(() => finish(new Error('Could not connect to station commands. Try again.')), 10000);
    let deadlineTimer;
    const cleanup = () => {
      clearTimeout(connectionTimer); clearTimeout(deadlineTimer); clearTimeout(pollTimer); clearTimeout(scopeTimer);
      socket.removeEventListener('open', opened); socket.removeEventListener('message', received);
      socket.removeEventListener('error', disconnected); socket.removeEventListener('close', disconnected);
      signal?.removeEventListener('abort', aborted);
      socket.close();
    };
    const finish = (error, result) => {
      if (finished) return;
      finished = true; cleanup();
      if (error) reject(error); else resolve(result);
    };
    const confirm = () => {
      if (!latest || finished) return;
      const progress = wifiTelemetryProgress(latest, baseline, ssid, startedAt, targetModuleIds);
      if (backendConfirmed && progress.complete) {
        finish(null, {requestId, stationid: kiosk.stationid, ssid, moduleIds: targetModuleIds, allModules, ...progress});
      } else {
        onProgress({state: 'waiting', requestId, ...progress, message: backendConfirmed
          ? `Command confirmed. Waiting for fresh Wi-Fi telemetry (${progress.confirmedModuleCount}/${progress.moduleCount} modules)…`
          : 'Command sent. Waiting for the selected modules to reconnect and report the new Wi-Fi…'});
      }
    };
    const poll = async () => {
      try {
        const current = await readStation(kiosk.stationid);
        if (finished) return;
        assertIdentity(current, baseline);
        latest = current;
        confirm();
      } catch (error) {
        if (finished) return;
        if (error.message?.includes('assignment or modules changed')) {finish(error); return;}
        onProgress({state: 'waiting', requestId, message: 'Waiting for station telemetry. Rechecking the connection…'});
      }
      if (!finished) pollTimer = setTimeout(poll, pollMs);
    };
    function sendWifi() {
      if (finished || sent) return;
      if (signal?.aborted) {aborted(); return;}
      startedAt = now();
      try {
        socket.send(JSON.stringify({type: 'command', token, data: {action: needsScopedBackend ? 'modulewifichange' : 'wifichange', stationid: kiosk.stationid,
          provisionid: baseline.provisionid, requestId, timerequested: startedAt, wifiScope: allModules ? 'all' : 'module', wifiScopeVersion: 1,
          ...(!allModules ? {moduleid: targetModuleIds[0]} : {}), moduleids: targetModuleIds,
          expectedClientId: owner(baseline), expectedAssignmentVersion: Number(baseline.clientAssignment?.version || 0), expectedModuleIds: stationModuleIds,
          wifi: {name: ssid, password: String(password || '')}, ssid, password: String(password || '')}}));
        password = '';
        sent = true;
        onProgress({state: 'waiting', requestId, message: 'Command sent. Waiting for the modules to reconnect and report the new Wi-Fi…'});
        deadlineTimer = setTimeout(() => finish(new Error('The new Wi-Fi was not confirmed within 3 minutes. Check the network details and the station before trying again.')), timeoutMs);
        pollTimer = setTimeout(poll, pollMs);
      } catch {finish(new Error('The Wi-Fi command could not be sent. Try again.'));}
    }
    function opened() {
      if (finished || sent || scopeRequested) return;
      if (signal?.aborted) {aborted(); return;}
      clearTimeout(connectionTimer);
      if (!needsScopedBackend) {sendWifi(); return;}
      // An older wifichange handler ignores moduleid and changes every controller.
      // Negotiate a distinct scoped action before transmitting any credentials.
      scopeRequested = true;
      onProgress({state: 'sending', message: 'Checking this module’s Wi-Fi controls…'});
      scopeTimer = setTimeout(() => finish(new Error('Changing just this module is not available on the command service yet. No Wi-Fi settings were sent.')), scopeTimeoutMs);
      try {socket.send(JSON.stringify({type: 'command', token, data: {action: 'wificapabilities', stationid: kiosk.stationid, requestId: requestId + '-scope'}}));}
      catch {finish(new Error('The module’s Wi-Fi controls could not be checked. No Wi-Fi settings were sent.'));}
    }
    function received(event) {
      let message;
      try {message = JSON.parse(event.data);} catch {return;}
      const data = message.data || message.payload || message;
      if (!sent && scopeRequested && data.action === 'wificapabilities' && data.requestId === requestId + '-scope' && data.stationid === kiosk.stationid) {
        if (data.wifiScopeVersion !== 1 || data.moduleScope !== true) {finish(new Error('Changing just this module is not supported by the command service. No Wi-Fi settings were sent.')); return;}
        clearTimeout(scopeTimer); sendWifi(); return;
      }
      if (!sent || data.action !== 'wifichange' || data.requestId !== requestId) return;
      const stationid = typeof data.kiosk === 'string' ? data.kiosk : data.kiosk?.stationid;
      if (String(data.stationid || stationid || '').toUpperCase() !== kiosk.stationid.toUpperCase()) return;
      const status = data.statuscode ?? data.status;
      if (Number(status) === 1 || ['success', 'accepted'].includes(status)) {
        if (needsScopedBackend && JSON.stringify([...(data.moduleids || [])].sort()) !== JSON.stringify(targetModuleIds)) {finish(new Error('The command response did not confirm the selected module. Check the station before retrying.')); return;}
        backendConfirmed = true; confirm();
      }
      else if (Number(status) === 0 || ['error', 'failed'].includes(status)) finish(new Error(data.status_en || 'The station rejected the Wi-Fi change. Check the network details.'));
    }
    function disconnected() {
      if (!sent) finish(new Error('Could not connect to station commands. Try again.'));
      else if (!backendConfirmed) finish(new Error('The command connection closed before confirmation. Check the station’s Wi-Fi before retrying.'));
      // Once the controller has confirmed, telemetry polling can finish without the socket.
    }
    function aborted() {finish(new Error('Wi-Fi confirmation stopped. Check the station before sending another change.'));}
    socket.addEventListener('open', opened); socket.addEventListener('message', received);
    socket.addEventListener('error', disconnected); socket.addEventListener('close', disconnected);
    signal?.addEventListener('abort', aborted, {once: true});
    if (socket.readyState === 1) opened();
    if (signal?.aborted) aborted();
  });
}
