import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import EventChargingAffiliate from '../../src/components/profiles/EventChargingAffiliate.jsx';
import '../../src/index.css';

function Preview() {
  const [client, setClient] = useState({uid:'partner-demo',role:'partner',active:true,clientId:'DEMO',contact:{name:'Demo Events'}});
  const partnerView = new URLSearchParams(window.location.search).get('view') === 'partner';
  return <main className="min-h-screen bg-gray-100 p-4 sm:p-10">
    <div className="mx-auto max-w-sm overflow-hidden rounded-xl bg-white shadow-md">
      <div className="p-4"><h1 className="text-lg font-bold text-gray-900">Demo Events</h1><p className="text-sm text-gray-500">Partner · DEMO</p></div>
      <EventChargingAffiliate client={client} canManage={!partnerView} onUpdate={settings=>setClient({...client,eventChargingAffiliate:settings})}
        saveSettings={async (_name, input) => {
          window.__affiliateSaved = input;
          if (new URLSearchParams(window.location.search).get('fail')) throw new Error('Affiliate settings changed. Refresh the profiles before saving.');
          return {settings:{enabled:input.enabled,commissionPercent:input.commissionPercent,revision:input.revision+1}};
        }} />
    </div>
  </main>;
}
createRoot(document.getElementById('root')).render(<Preview />);
