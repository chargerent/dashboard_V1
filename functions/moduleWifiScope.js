// Pure helpers embedded into the Node-RED Wi-Fi handlers by the scoped-flow builder.
function selectModuleWifiTargets(kiosk, command) {
  const clean = value => String(value || '').trim();
  const ids = [...new Set((kiosk.modules || []).map(module => clean(module.id)).filter(Boolean))].sort();
  if (!ids.length || ids.some(id => !/^[A-Za-z0-9_-]{1,120}$/.test(id))) throw Error('The station’s module identifiers need review.');
  const scoped = command.wifiScope === 'module';
  if (command.wifiScope !== undefined && !['all', 'module'].includes(command.wifiScope)) throw Error('Choose this module or all station modules.');
  if (command.wifiScopeVersion === 1) {
    if (clean(command.provisionid) !== clean(kiosk.provisionid) ||
      clean(command.expectedClientId).toUpperCase() !== clean(kiosk.info?.client || kiosk.info?.clientId).toUpperCase() ||
      Number(command.expectedAssignmentVersion) !== Number(kiosk.clientAssignment?.version || 0) ||
      !Array.isArray(command.expectedModuleIds) || JSON.stringify([...command.expectedModuleIds].sort()) !== JSON.stringify(ids)) {
      throw Error('The station assignment or modules changed. Reload before changing Wi-Fi.');
    }
  } else if (scoped) throw Error('The scoped Wi-Fi request version is missing.');
  if (!scoped) return {moduleids: ids, stationModuleIds: ids, wifiScope: 'all'};
  const moduleid = clean(command.moduleid);
  if (!ids.includes(moduleid)) throw Error('The selected module is no longer on this station.');
  if (ids.length > 1 && command._moduleWifiScoped !== true) throw Error('Use the module-specific Wi-Fi command.');
  return {moduleids: [moduleid], stationModuleIds: ids, wifiScope: 'module'};
}

function moduleWifiPersistence(pending) {
  const ids = pending.moduleids || [], stationIds = pending.stationModuleIds || ids;
  const content = {updatedAt: new Date().toISOString()};
  for (const id of ids) {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) throw Error('Invalid module identifier.');
    content['moduleWifi.' + id] = {name: pending.ssid, password: pending.password};
  }
  if (ids.length > 0 && ids.length === stationIds.length && ids.every(id => stationIds.includes(id))) {
    content['wifi.name'] = pending.ssid;
    content['wifi.password'] = pending.password;
  }
  if (pending.requestedStatus) content.status = pending.requestedStatus;
  return content;
}
module.exports = {selectModuleWifiTargets, moduleWifiPersistence};
