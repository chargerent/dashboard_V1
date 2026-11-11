import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import ClientRentalMessaging from '../../src/components/profiles/ClientRentalMessaging.jsx';
import '../../src/index.css';
const policies = {CLIENT_A: {phoneReminderMinutes: 120, phoneRemindersEnabled: true}, CLIENT_B: {phoneReminderMinutes: 60, phoneRemindersEnabled: false}};
async function request(name, input) {
  if (name === 'rentalSms_saveClientPolicy') policies[input.clientId] = {...input};
  return {...policies[input.clientId]};
}
function Fixture() {
  const [clientId, setClientId] = useState('CLIENT_A');
  return <main className="mx-auto max-w-3xl p-6"><h1 className="mb-4 text-2xl font-bold">Client profiles</h1>
    <label>Client<select aria-label="Client" value={clientId} onChange={event => setClientId(event.target.value)}><option>CLIENT_A</option><option>CLIENT_B</option></select></label>
    <ClientRentalMessaging key={clientId} clientId={clientId} request={request} /></main>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
