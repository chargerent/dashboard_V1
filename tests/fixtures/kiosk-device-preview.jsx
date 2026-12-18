import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import KioskPanel from '../../src/components/kiosk/kioskPanel.jsx';
import KioskDetailPanel from '../../src/components/kiosk/KioskDetailPanel.jsx';
import {normalizePhoneDevice} from '../../src/utils/phoneControl.js';
import {resolveKioskManagedDevice} from '../../src/utils/kioskManagedDevice.js';
import '../../src/index.css';

const now = Date.now();
const clientInfo = {features: {stationid: true, details: true}, commands: {}};
const localM2 = {
  hardware: {checkoutExecution: 'local', gateway: 'STRIPE'},
  pricing: {checkoutMethods: ['card'], cardTerminal: 'stripe_m2', webapp: true},
};
const samples = [
  ...['US8010', 'US8011', 'US8012', 'US8008'].map(stationId => ({stationId, ...localM2, device: {deviceKind: 'integrated_kiosk', inventory: {deviceKind: 'media_kiosk', batteryPercent: 50, batteryCharging: true}}})),
  {stationId: 'US8009', ...localM2},
  {
    stationId: 'CD0001',
    hardware: {type: 'CT3', checkoutExecution: 'backend', gateway: 'STRIPE'},
    pricing: {checkoutMethods: ['qr']},
  },
  {stationId: 'CA0007', device: {deviceKind: 'managed_phone', inventory: {batteryPercent: 77, batteryCharging: true}}},
  {stationId: 'CA0008', device: {deviceKind: 'managed_phone', inventory: {batteryPercent: 32, batteryPowerConnected: false}}},
  {stationId: 'CA0009', device: {deviceKind: 'managed_phone', lastSeenAt: now - 120000, inventory: {batteryPercent: 15}}},
  {stationId: 'US8020', device: {deviceKind: 'unrecognized', inventory: {batteryPercent: 50}}},
  {stationId: 'US8021', assignment: {deviceId: 'waiting-for-status'}},
];
function Fixture() {
  const [navigation, setNavigation] = useState('');
  return <main className="mx-auto max-w-screen-xl bg-slate-50 p-4">
    <h1 className="mb-3 text-xl font-bold">Local kiosk card verification</h1>
    <p className="mb-3 text-sm">Sample cards · campaign API responses are mocked by the browser tests.</p>
    <output aria-label="Device navigation">{navigation}</output>
    <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-3">
      {samples.map(sample => {
        const {stationId} = sample;
        const device = sample.device && normalizePhoneDevice({lastSeenAt: now, stationId, ...sample.device}, stationId);
        const managedDevice = resolveKioskManagedDevice(sample.assignment || (device ? {deviceId: stationId} : null), device);
        const kiosk = {stationid: stationId, info: {place: stationId === 'US8010' ? 'MACAW' : stationId === 'US8011' ? 'LVL 5' : stationId === 'US8012' ? 'PEN B' : 'OFFICE'}, hardware: {type: 'CK40', ...sample.hardware}, pricing: sample.pricing, modules: [{id: `${stationId}-module`, online: true, lastUpdated: now, slots: []}]};
        return <section key={stationId} data-testid={stationId} className="rounded-lg bg-white shadow">
          <KioskPanel kiosk={kiosk} managedDevice={managedDevice} clientInfo={clientInfo} mockNow={now} isExpanded t={key => key} onToggle={() => {}} urgentIncidents={[]} onNavigateToPhoneControl={(id, kind) => setNavigation(`${id}:${kind}`)}/>
          {stationId.startsWith('US80') && stationId !== 'US8020' && stationId !== 'US8021' && <KioskDetailPanel kiosk={kiosk} managedDevice={managedDevice} clientInfo={clientInfo} mockNow={now} isVisible t={key => key} pendingSlots={new Set()} ejectingSlots={new Set()} failedEjectSlots={new Set()} lockingSlots={new Set()}/>}
        </section>;
      })}
    </div>
  </main>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
