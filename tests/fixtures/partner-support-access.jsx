import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import ClientAdminCard from '../../src/pages/ClientAdminCard.jsx';
import '../../src/index.css';

function Fixture() {
  const [client, setClient] = useState({uid: 'fixture-wade', username: 'wade', role: 'partner', partner: true,
    active: true, clientId: 'WADE', contact: {}, supportPhoneNumbers: ['+19179939355']});
  const [edited, setEdited] = useState(null);
  const [saved, setSaved] = useState(null);
  return <main className="mx-auto max-w-xl p-4">
    <ClientAdminCard client={client} currentUser={{username: 'chargerent', role: 'admin', isAdmin: true}}
      featuresList={[]} commandsList={[]} t={value => value} isEditing={Boolean(edited)} editedData={edited}
      onEdit={() => setEdited(structuredClone(client))} onCancel={() => setEdited(null)}
      onSave={() => {setSaved(edited.supportPhoneNumbers); setClient(edited); setEdited(null);}}
      onDataChange={(key, value) => setEdited(current => ({...current, [key]: value}))}
      onPermissionChange={() => {}} onDelete={() => {}} onReceiptLogoFileChange={() => {}} />
    <output aria-label="Saved support numbers">{JSON.stringify(saved)}</output>
  </main>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
