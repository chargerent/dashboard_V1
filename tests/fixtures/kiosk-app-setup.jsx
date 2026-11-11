import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import KioskSetupWizard from '../../src/components/media/KioskSetupWizard.jsx';
import {normalizePhoneDevice} from '../../src/utils/phoneControl.js';
import '../../src/index.css';

const kiosks = [
  ['US8010', 'besiter', 'local'], ['US8012', 'besiter', 'local'], ['US8015', 'besiter', 'backend'],
  ['US6001', 'lita', 'local'], ['FR8011', 'besiter', 'local'], ['CA8011', 'besiter', 'local'],
].map(([stationid, vendor, checkoutExecution]) => ({stationid, hardware: {vendor, checkoutExecution}, info: {country: stationid.slice(0, 2), location: 'Sample station'}}));
kiosks.push({stationid: 'US8013', info: {country: 'US', location: 'Unconfigured station'}});
window.setupRequests = [];

function Harness() {
  const [stage, setStage] = useState('new'), [tick, setTick] = useState(0), [status, setStatus] = useState('');
  const [closed, setClosed] = useState(false);
  const [enrollment, setEnrollment] = useState(null);
  const [now, setNow] = useState(Date.now);
  const stale = stage === 'stale';
  const input = window.setupRequests.find(item => item.name === 'phoneControl_createEnrollment')?.data;
  const setup = input?.setup;
  const configured = ['confirmed', 'reader-offline', 'stale'].includes(stage);
  const device = stage === 'new' ? null : normalizePhoneDevice({deviceId: 'fixture-screen', deviceKind: 'integrated_kiosk', enrollmentState: 'enrolled', enrollmentId: enrollment?.enrollmentId,
    setup, market: input?.market, stationId: input?.stationId || '', lastSeenAt: now, inventoryAt: stale ? now - 600000 : now + tick,
    terminal: {enabled: configured && setup?.paymentTerminal !== 'none', state: configured ? 'ready' : 'disabled', stationId: input?.stationId,
      stripeMode: setup?.stripeMode, stripeReaderType: setup?.paymentTerminal, installationId: configured ? 'a'.repeat(64) : ''},
    assignmentTransition: stage === 'queued' ? {toStationId: input?.stationId} : null,
    inventory: {agentStationId: input?.stationId || '', media: {stationLinkReady: configured, moduleControl: {state: configured ? 'ready' : 'idle', inventoryFresh: configured, hardwareVendor: setup?.hardwareVendor}},
      stripeTerminal: {configured: configured && setup?.paymentTerminal !== 'none', stationId: input?.stationId, installationId: configured ? 'a'.repeat(64) : '',
        stripeMode: setup?.stripeMode, readerType: setup?.paymentTerminal, hardwareVendor: setup?.hardwareVendor, checkoutExecution: setup?.connectionMode === 'direct' ? 'local' : 'backend', readerReady: configured && stage !== 'reader-offline'}}});
  const request = async (name, data) => {
    window.setupRequests.push({name, data: structuredClone(data)});
    if (name === 'phoneControl_createEnrollment') {
      if (new URLSearchParams(location.search).get('failure') === '1') throw Error('Sample enrollment server unavailable.');
      const result = {enrollmentCode: '123456', enrollmentId: `setup-test-${window.setupRequests.length}`, expiresAt: Date.now() + (new URLSearchParams(location.search).get('expired') === '1' ? -1000 : 900000), stationId: data.stationId, market: data.market};
      setEnrollment(result);
      return result;
    }
    if (name === 'phoneControl_assignDevice') {setStage('queued'); return {pending: true, message: 'Waiting for kiosk confirmation.'};}
    throw Error(`Unexpected fixture request: ${name}`);
  };
  const devices = [normalizePhoneDevice({deviceId: 'occupied-screen', stationId: 'US8012', deviceKind: 'integrated_kiosk'}), ...(device ? [device] : [])];
  const simulate = value => {setNow(Date.now()); setStage(value);};
  return <main className="mx-auto max-w-6xl p-4"><p className="mb-4 text-sm text-slate-500">Local preview · all requests and device reports are simulated.</p><div className="mb-4 flex flex-wrap gap-2">
    <button type="button" onClick={() => simulate('enrolled')}>Simulate screen enrollment</button><button type="button" onClick={() => simulate('confirmed')}>Simulate kiosk confirmation</button><button type="button" onClick={() => simulate('reader-offline')}>Simulate reader offline</button><button type="button" onClick={() => simulate('stale')}>Simulate stale inventory</button>
  </div><p data-testid="fixture-status">{status}</p>{!closed && <KioskSetupWizard kiosks={kiosks} devices={devices} isAdmin request={request} onRefresh={async () => {setNow(Date.now()); setTick(value => value + 1);}} onClose={() => setClosed(true)} onStatus={value => setStatus(value.message)}/>}</main>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
