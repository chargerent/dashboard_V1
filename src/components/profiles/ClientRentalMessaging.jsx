import {useEffect, useState} from 'react';
import {callFunctionWithAuth} from '../../utils/callableRequest.js';

export default function ClientRentalMessaging({clientId, previewMode = false, request = callFunctionWithAuth}) {
  const [minutes, setMinutes] = useState(120);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    let active = true;
    setLoaded(false); setStatus(''); setMinutes(120); setEnabled(true);
    if (previewMode) { setLoaded(true); return () => { active = false; }; }
    request('rentalSms_getClientPolicy', {clientId}).then(value => {
      if (active) { setMinutes(value.phoneReminderMinutes ?? 120); setEnabled(value.phoneRemindersEnabled !== false); setLoaded(true); }
    }).catch(error => { if (active) setStatus(error.message || 'Unable to load rental text settings.'); });
    return () => { active = false; };
  }, [clientId, previewMode, request]);
  const save = async () => {
    if (previewMode || busy) return;
    setBusy(true); setStatus('');
    try {
      await request('rentalSms_saveClientPolicy', {clientId, phoneReminderMinutes: Number(minutes), phoneRemindersEnabled: enabled});
      setStatus('Saved for this client. Applies to new phone-verified rentals at all of their stations.');
    } catch (error) { setStatus(error.message || 'Unable to save rental text settings.'); }
    finally { setBusy(false); }
  };
  const valid = Number.isInteger(Number(minutes)) && Number(minutes) >= 15 && Number(minutes) <= 10080;
  return <section className="mb-5 rounded-xl border border-slate-200 bg-white p-4" aria-label="Rental text messages">
    <h2 className="font-bold text-slate-900">Rental text messages</h2>
    <p className="mt-1 text-sm text-slate-600">Shared by this client’s stations. Phone checkout sends a verification code and a return confirmation with a receipt link.</p>
    <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} disabled={!loaded || busy} onChange={event => setEnabled(event.target.checked)} />Send a reminder if the charger is still out</label>
    <label className="mt-3 block text-sm font-semibold">First reminder after (minutes)<input type="number" min="15" max="10080" step="1" value={minutes} disabled={!loaded || busy} onChange={event => setMinutes(event.target.value)} className="ml-3 w-28 rounded-lg border border-slate-300 px-3 py-2" /></label>
    <p className="mt-1 text-xs text-slate-500">Default: 120 minutes (2 hours). One reminder per rental; recorded returns cancel it.</p>
    <button type="button" disabled={!loaded || busy || !valid || previewMode} onClick={save} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Saving…' : 'Save text settings'}</button>
    {status && <p role="status" className="mt-2 text-sm text-slate-700">{status}</p>}
  </section>;
}
