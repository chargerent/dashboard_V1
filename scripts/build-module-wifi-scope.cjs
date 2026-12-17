// Prepare a LOCAL candidate from a freshly authenticated runtime export before release.
// This script never connects to Node-RED or activates a deployment.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {selectModuleWifiTargets, moduleWifiPersistence} = require('../functions/moduleWifiScope');
function buildModuleWifiScope(exported) {
  const result = structuredClone(exported), nodes = Array.isArray(result) ? result : result.flows;
  const byId = id => {const node = nodes.find(n => n.id === id); assert(node, 'Missing Wi-Fi node: ' + id); return node;};
  const router = byId('184edf835104f719'), publish = byId('ec81ac8751682bc2'), confirm = byId('a3f20260829c02bb');
  assert.equal(router.name, 'Route Wi-Fi change');
  assert.equal(publish.name, 'Publish Besiter Wi-Fi');
  assert.equal(confirm.name, 'Confirm V2 Wi-Fi controller reconnects');
  if (router.rules.some(r => r.v === 'modulewifichange')) throw Error('Scoped Wi-Fi is already present; inspect the live export.');
  const replace = (node, before, after) => {assert.equal(node.func.split(before).length, 2, 'Re-audit Wi-Fi anchor: ' + before.slice(0, 50)); node.func = node.func.replace(before, after);};
  router.rules.push({t: 'eq', v: 'modulewifichange', vt: 'str'}, {t: 'eq', v: 'wificapabilities', vt: 'str'});
  router.wires.push(['module_wifi_scope_normalize_v1'], ['module_wifi_scope_capabilities_v1']);
  router.outputs = router.wires.length;
  nodes.push({id: 'module_wifi_scope_normalize_v1', type: 'function', z: router.z, name: 'Validate scoped Wi-Fi envelope', outputs: 2, wires: [['9143b650e80d0f38'], ['590392fc03398acc']], x: 800, y: 1180,
    func: `const command = msg.command || {};
if (command.wifiScopeVersion !== 1 || command.wifiScope !== 'module' || !command.moduleid) {
  return [null, {_session: msg._session, payload: {action: 'wifichange', stationid: command.stationid, requestId: command.requestId, status: 0, statuscode: 0, status_en: 'Choose the module before changing Wi-Fi.'}}];
}
msg.command = {...command, action: 'wifichange', _moduleWifiScoped: true};
return [msg, null];`});
  nodes.push({id: 'module_wifi_scope_capabilities_v1', type: 'function', z: router.z, name: 'Report scoped Wi-Fi capability', outputs: 1, wires: [['590392fc03398acc']], x: 800, y: 1240,
    func: `const user = msg.payload || {}, command = msg.command || {};
const allowed = user.role === 'admin' || user.username === 'chargerent' || user.commands?.['client edit'] === true;
return {_session: msg._session, payload: {action: 'wificapabilities', stationid: command.stationid, requestId: command.requestId, wifiScopeVersion: allowed ? 1 : 0, moduleScope: allowed}};`});
  publish.func = selectModuleWifiTargets.toString() + '\n' + publish.func;
  replace(publish, 'const moduleids = getModuleIds(kiosk);', 'let moduleids = getModuleIds(kiosk);');
  replace(publish, 'const publishMessages = moduleids.map', `let selection;
try { selection = selectModuleWifiTargets(kiosk, command); }
catch (error) { return [null, buildResponse(0, error.message), null]; }
const callerScope = String(authUser.clientId || '').trim().toUpperCase();
const stationScope = String(authUser.role === 'partner' ? kiosk.info?.rep : kiosk.info?.client || kiosk.info?.clientId).trim().toUpperCase();
if (!isAdmin && (!callerScope || callerScope !== stationScope)) return [null, buildResponse(0, 'Permission denied'), null];
moduleids = selection.moduleids;
const publishMessages = moduleids.map`);
  replace(publish, '  moduleids,\n  controllers:', '  moduleids,\n  stationModuleIds: selection.stationModuleIds,\n  wifiScope: selection.wifiScope,\n  controllers:');
  confirm.func = moduleWifiPersistence.toString() + '\n' + confirm.func;
  replace(confirm, '    kiosk: nextKiosk,', "    kiosk: pending.wifiScope === 'module' ? pending.stationid : nextKiosk,\n    moduleids: pending.moduleids,\n    wifiScope: pending.wifiScope || 'all',");
  replace(confirm, "const firestoreContent = {\n  wifi: nextWifi,\n  updatedAt: new Date().toISOString()\n};", 'const firestoreContent = moduleWifiPersistence(pending);');
  for (const node of [publish, confirm, ...nodes.filter(n => n.id.startsWith('module_wifi_scope_'))]) new Function('msg', 'flow', 'node', node.func);
  return result;
}
if (require.main === module) {
  const [, , input, output] = process.argv;
  if (!input || !output) throw Error('Usage: node scripts/build-module-wifi-scope.cjs LIVE_EXPORT LOCAL_CANDIDATE');
  fs.writeFileSync(output, JSON.stringify(buildModuleWifiScope(JSON.parse(fs.readFileSync(input)))), {mode: 0o600, flag: 'wx'});
  console.log('Prepared a local scoped Wi-Fi candidate. No runtime changes or deployment performed.');
}
module.exports = {buildModuleWifiScope};
