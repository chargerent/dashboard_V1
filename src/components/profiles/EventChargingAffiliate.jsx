import { useId, useState } from 'react';
import { callFunctionWithAuth } from '../../utils/callableRequest.js';
import { eventChargingAffiliateLink, eventChargingAffiliateSettings } from '../../utils/eventChargingAffiliate.js';

export default function EventChargingAffiliate({ client, canManage = false, onUpdate, saveSettings = callFunctionWithAuth, open: controlledOpen, onToggle }) {
  const [isOpen, setIsOpen] = useState(false);
  const contentId = useId();
  const expanded = controlledOpen ?? isOpen;
  const saved = eventChargingAffiliateSettings(client);
  const [percent, setPercent] = useState(String(saved.commissionPercent));
  const [enabled, setEnabled] = useState(saved.enabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const link = eventChargingAffiliateLink(client.uid);
  const active = client.active !== false && saved.enabled;

  async function save(event) {
    event.preventDefault();
    setBusy(true); setMessage(''); setError('');
    try {
      const result = await saveSettings('admin_saveEventChargingAffiliate', {
        uid: client.uid, enabled, commissionPercent: Number(percent), revision: saved.revision,
      }, { timeoutMs: 20000 });
      onUpdate?.(result.settings);
      setMessage('Affiliate settings saved. Existing referrals keep their recorded rate.');
    } catch (failure) {
      setError(failure.message || 'Unable to save affiliate settings.');
    } finally { setBusy(false); }
  }

  return <section className="min-w-0" aria-label="EventCharging affiliate">
    <button type="button" onClick={() => onToggle ? onToggle() : setIsOpen(value => !value)} aria-expanded={expanded} aria-controls={contentId}
      className="w-full flex justify-between items-center p-3 font-semibold text-gray-700 hover:bg-gray-100 rounded-lg">
      <span>EventCharging affiliate</span>
      <svg className={`w-5 h-5 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
    </button>
    <div id={contentId} hidden={!expanded} className="rounded-md bg-gray-50 p-2 mt-1 text-sm">
    <p className="text-gray-600">{saved.commissionPercent}% commission · {active ? 'Active' : 'Paused'}</p>
    <label className="mt-3 block text-xs font-medium text-gray-700">
      Partner referral link
      <input className="mt-1 w-full min-w-0 rounded-md border border-gray-300 bg-gray-50 p-2 text-xs" readOnly value={link} onFocus={event => event.target.select()} />
    </label>
    <button type="button" disabled={!link} className="mt-2 rounded-md border border-gray-300 px-3 py-1.5 font-medium hover:bg-gray-50" onClick={async () => {
      setMessage(''); setError('');
      try { await navigator.clipboard.writeText(link); setMessage('Affiliate link copied.'); }
      catch { setError('Select the link above and copy it.'); }
    }}>Copy affiliate link</button>
    <p className="mt-2 text-xs text-gray-500">Share this link with clients. Commission applies to the rental after discounts, excluding tax and the refundable deposit. Referrals last 30 days.</p>
    {canManage && <form className="mt-3 space-y-3" onSubmit={save}>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-xs font-medium text-gray-700">EventCharging commission (%)
          <input type="number" required min="0" max="100" step="0.01" className="mt-1 block w-full rounded-md border border-gray-300 p-2" value={percent} onChange={event => setPercent(event.target.value)} />
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />Enable affiliate referrals</label>
        <button type="submit" className="rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700">{busy ? 'Saving…' : 'Save affiliate settings'}</button>
      </fieldset>
      <p className="text-xs text-gray-500">New partners start at 20%. Changes apply to new referrals. Station revenue share is managed separately.</p>
    </form>}
    {!active && <p className="mt-2 text-xs text-amber-700">New referrals are paused while this account or its affiliate setting is inactive.</p>}
    {error && <p className="mt-2 text-red-700" role="alert">{error}</p>}
    {message && <p className="mt-2 text-green-700" role="status">{message}</p>}
    </div>
  </section>;
}
