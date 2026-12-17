import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import ClientAdminCard from '../../src/pages/ClientAdminCard.jsx';
import CreateClientForm from '../../src/pages/CreateClientForm.jsx';
import LocationSummary from '../../src/components/Dashboard/LocationSummary.jsx';
import KioskPanel from '../../src/components/kiosk/kioskPanel.jsx';
import {normalizeKioskData} from '../../src/utils/helpers.js';
import {translations} from '../../src/utils/translations.js';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
const featuresList = ['stationid', 'location', 'place', 'address'];
const t = key => translations.en[key] || key;
const timestamp = new Date().toISOString();
const kiosk = normalizeKioskData([{stationid: 'US8012', provisionid: 'fixture-US8012', active: true,
  timestamp, modules: [], info: {client: 'TEST', location: 'Test venue', place: 'North entrance',
    address: '123 Test Street', city: 'Test City', state: 'CA', zip: '90001', country: 'US'},
  hardware: {type: 'CK12', gateway: 'SCANNER'}, pricing: {symbol: '$'}}])[0];
const noOp = () => {};
window.permissionWrites = [];

function Fixture() {
  const [client, setClient] = useState(() => ({uid: 'fixture-client', username: 'test', clientId: 'TEST', role: 'user', active: true,
    features: {stationid: !params.has('noStationId'), address: true}, commands: {}}));
  const [edited, setEdited] = useState(null);
  const clientInfo = {...client, isAdmin: false};
  const onPermissionChange = (uid, type, key, value) => {
    window.permissionWrites.push({uid, type, key, value});
    setClient(current => ({...current, [type]: {...current[type], [key]: value}}));
  };
  if (params.has('create')) return <CreateClientForm clients={[]} onCreate={noOp} onCancel={noOp}
    t={t} featuresList={featuresList} commandsList={[]} workspaceStatus={{configured: false}} />;
  return <main className="grid gap-6 p-4 md:grid-cols-2">
    <section aria-label="Client permissions">
      <ClientAdminCard client={client} currentUser={{uid: 'fixture-admin', isAdmin: true, role: 'admin'}}
        featuresList={featuresList} commandsList={[]} t={t} onPermissionChange={onPermissionChange}
        isEditing={!!edited} editedData={edited} onEdit={() => setEdited(structuredClone(client))}
        onCancel={() => setEdited(null)} onSave={() => {setClient(edited); setEdited(null);}}
        onDataChange={(path, value) => setEdited(current => {
          const next = structuredClone(current), [type, key] = path.split('.');
          if (key) next[type] = {...next[type], [key]: value}; else next[type] = value;
          return next;
        })} onDelete={noOp} onSendLoginInvite={noOp} />
    </section>
    <section aria-label="Client dashboard preview">
      <LocationSummary location={kiosk.info.location} kiosks={[kiosk]} clientInfo={clientInfo}
        rentalData={[]} referenceTime={timestamp} t={t} />
      <KioskPanel kiosk={kiosk} clientInfo={clientInfo} mockNow={timestamp} rentalData={[]}
        t={t} onToggle={noOp} onCommand={noOp} onShowRentalDetails={noOp} />
    </section>
  </main>;
}

createRoot(document.getElementById('root')).render(<Fixture />);
