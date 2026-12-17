import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import ModuleWifiChange from '../../src/components/kiosk/ModuleWifiChange.jsx';
import KioskDetailPanel from '../../src/components/kiosk/KioskDetailPanel.jsx';
import {changeModuleWifi} from '../../src/utils/moduleWifiChange.js';
import {translations} from '../../src/utils/translations.js';
import '../../src/index.css';

const params = new URLSearchParams(location.search), initialTime = Date.now();
const kiosk = {stationid: 'US8018', provisionid: 'fixture-only', info: {client: 'PORTSAID'}, hardware: {type: 'CT3'}, isNewSchema: true,
  wifi: {name: 'Old network'}, clientAssignment: {version: 1},
  modules: [{id: '100049231111490581', online: true, output: true, lastupdate: new Date(initialTime - (params.has('offline') ? 180000 : 1000)).toISOString(), slots: [1, 2, 3].map(position => ({position, sn: '', status: 0, sstat: '0C'}))}],
  observedWifiByModule: {'100049231111490581': {ssid: 'Old network', reportedAt: initialTime - 1000}}};
if (params.has('multi')) {
  kiosk.hardware.type = 'CK48';
  kiosk.modules.push({...structuredClone(kiosk.modules[0]), id: '100049231111490582', lastupdate: new Date(initialTime - (params.has('otherOffline') ? 180000 : 1000)).toISOString()});
  kiosk.observedWifiByModule['100049231111490582'] = {ssid: 'Other network', reportedAt: initialTime - 1000};
}
const user = {role: 'admin', isAdmin: !params.has('viewer'), features: {}, commands: {}};
if (params.has('viewer')) user.role = 'user';
let current = structuredClone(kiosk);
window.wifiFixture = {sent: [], capabilityChecks: [], report(mode, ids = kiosk.modules.map(m => m.id)) {
  current = structuredClone(current);
  if (mode === 'saved') current.wifi.name = 'New network';
  if (mode === 'fresh' || mode === 'stale') {
    for (const id of ids) {
      current.observedWifiByModule[id] = {ssid: 'New network', reportedAt: mode === 'fresh' ? Date.now() : initialTime - 1};
      current.modules.find(module => module.id === id).lastupdate = new Date(Date.now()).toISOString();
    }
  }
}};
class FixtureSocket extends EventTarget {
  readyState = 1;
  send(value) {
    const command = JSON.parse(value).data;
    if (command.action === 'wificapabilities') {
      window.wifiFixture.capabilityChecks.push(command);
      if (!params.has('unsupported')) queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify({action: 'wificapabilities', stationid: command.stationid, requestId: command.requestId, wifiScopeVersion: 1, moduleScope: true})})));
      return;
    }
    window.wifiFixture.sent.push(command);
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify({action: 'wifichange', stationid: command.stationid,
      requestId: command.requestId, moduleids: command.moduleids, status: params.has('reject') ? 0 : 1, status_en: params.has('reject') ? 'Fixture: network rejected' : 'Fixture: command acknowledged'})})));
  }
  close() {}
}
function Preview() {
  const [renders] = useState(0);
  const runChange = options => changeModuleWifi({...options, getToken: async () => 'fixture-token', readStation: async () => structuredClone(current),
    openSocket: () => new FixtureSocket(), pollMs: 25, scopeTimeoutMs: 200, timeoutMs: params.has('timeout') ? 200 : 10000});
  const moduleId = params.has('second') ? '100049231111490582' : '100049231111490581';
  return <main className="mx-auto max-w-md bg-slate-100 p-3" data-renders={renders}>
    <h1 className="mb-4 text-xl font-bold">Module Wi-Fi dev preview</h1>
    {params.has('layout') ? <KioskDetailPanel kiosk={kiosk} clientInfo={user} isVisible mockNow={new Date()} t={key => translations.en[key] || key}
      onCommand={() => {}} pendingSlots={[]} ejectingSlots={[]} failedEjectSlots={[]} lockingSlots={[]}/>
      : <section className="rounded-lg bg-white p-4">
        <div className="rounded-lg border border-sky-500 bg-sky-50 p-3"><p className="font-mono text-xs">{moduleId}</p><div className="mt-2 flex items-center gap-2 text-xs text-sky-800"><ModuleWifiChange kiosk={kiosk} moduleId={moduleId} currentUser={user} runChange={runChange}/><span>Wi-Fi · Old network</span></div></div></section>}
  </main>;
}
createRoot(document.getElementById('root')).render(<Preview/>);
