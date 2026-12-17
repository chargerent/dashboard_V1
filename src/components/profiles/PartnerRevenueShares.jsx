import {useEffect, useId, useMemo, useState} from 'react';
import {callFunctionWithAuth} from '../../utils/callableRequest.js';
import {hasPartner, locationScope, locationScopeKey, normalizePartnerShares, partnerId, partnerPercent} from '../../../functions/locationPartnerShares.mjs';

function LocationShareEditor({stationid, client}) {
  const id = partnerId(client.clientId);
  const [saved, setSaved] = useState(null);
  const [percent, setPercent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setSaved(null); setBusy(true); setError(''); setMessage('');
    callFunctionWithAuth('kiosk_getLocationPartners', {stationid}).then(result => {
      if (!active) return;
      setSaved(result);
      const row = result.shares.find(share => partnerId(share.partnerId) === id);
      setPercent(String(row?.percent ?? client.commission ?? ''));
    }).catch(failure => {
      if (active) setError(failure.message || 'Location revenue shares could not be loaded.');
    }).finally(() => {if (active) setBusy(false);});
    return () => {active = false;};
  }, [stationid, id, reload]);

  const assigned = saved?.shares.some(row => partnerId(row.partnerId) === id);
  const others = saved?.shares.filter(row => partnerId(row.partnerId) !== id) || [];
  const otherTotal = others.reduce((sum, row) => sum + Number(row.percent), 0);
  const available = saved ? Math.max(0, 100 - saved.clientPercent - otherTotal) : 0;

  async function save(remove = false) {
    if (!saved || busy || saved.mixed) return;
    setError(''); setMessage('');
    let shares;
    try {
      // Keep every other partner's saved assignment, including explicit zeroes.
      const updated = assigned
        ? saved.shares.flatMap(row => partnerId(row.partnerId) === id ? (remove ? [] : [{partnerId: id, percent}]) : [row])
        : [...saved.shares, {partnerId: id, percent}];
      shares = normalizePartnerShares(updated, saved.clientPercent);
    } catch (failure) {setError(failure.message); return;}
    setBusy(true);
    try {
      const result = await callFunctionWithAuth('kiosk_saveLocationPartners', {
        stationid, shares, membershipHash: saved.membershipHash, revision: saved.revision,
      }, {timeoutMs: 120000});
      setSaved(result);
      setMessage(remove
        ? `${id} removed from all ${result.stationIds.length} kiosks at ${result.location}.`
        : `${id}'s share saved for all ${result.stationIds.length} kiosks at ${result.location}.`);
    } catch (failure) {setError(failure.message || 'Revenue share could not be saved. Your draft has been kept.');}
    finally {setBusy(false);}
  }

  return <div className="mt-3 space-y-3 rounded-md border border-gray-200 bg-white p-3" aria-label="Location share editor">
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}
    {busy && !saved && <p role="status">Loading saved shares…</p>}
    {saved && <>
      <p className="break-words text-xs text-gray-500">Applies to: {saved.stationIds.join(', ')}</p>
      {saved.mixed ? <p className="text-sm text-amber-800">These kiosks have different partner assignments. Reconcile them before setting a shared location percentage; no assignments have been replaced.</p> : <>
        <form onSubmit={event => {event.preventDefault(); save();}}>
          <fieldset disabled={busy || client.active === false} className="space-y-3">
            <label className="block text-sm font-medium text-gray-700">{id} revenue share (%)
              <input type="number" required min="0" max="100" step="0.01" value={percent}
                onChange={event => setPercent(event.target.value)} className="mt-1 w-full rounded-md border border-gray-300 p-2" />
            </label>
            <p className="text-xs text-gray-600">Available for {id}: {Number(available.toFixed(2))}% · Client: {saved.clientPercent}% · Other partners: {Number(otherTotal.toFixed(2))}%</p>
            {others.length > 0 && <p className="break-words text-xs text-gray-500">Other partners: {others.map(row => `${row.partnerId} ${row.percent}%`).join(', ')}</p>}
            <button type="submit" className="rounded-md bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save revenue share'}</button>
          </fieldset>
        </form>
        {assigned && <button type="button" disabled={busy} onClick={() => save(true)} className="text-sm font-medium text-red-700 underline disabled:opacity-50">Remove {id} from this location</button>}
        {client.active === false && <p className="text-xs text-amber-800">Activate this partner before assigning a revenue share.</p>}
      </>}
    </>}
    <button type="button" disabled={busy} onClick={() => {setSaved(null); setBusy(true); setError(''); setMessage(''); setReload(value => value + 1);}} className="block text-sm text-gray-600 underline disabled:opacity-50">Reload saved shares</button>
  </div>;
}

export default function PartnerRevenueShares({client, kiosks = [], open, onToggle}) {
  const contentId = useId();
  const id = partnerId(client.clientId);
  const [selected, setSelected] = useState('');
  const groups = useMemo(() => {
    const locations = new Map();
    for (const kiosk of kiosks) {
      const [country, clientId, location] = locationScope(kiosk);
      if (!kiosk.stationid || !clientId || !location) continue;
      const key = locationScopeKey(kiosk);
      const group = locations.get(key) || {key, country, clientId, location, kiosks: []};
      group.kiosks.push(kiosk); locations.set(key, group);
    }
    return [...locations.values()].sort((a, b) => `${a.location} ${a.clientId} ${a.country}`.localeCompare(`${b.location} ${b.clientId} ${b.country}`));
  }, [kiosks]);
  const assigned = groups.filter(group => group.kiosks.some(kiosk => hasPartner(kiosk.info, id)));
  const current = groups.find(group => group.key === selected);
  const label = group => `${group.location} · ${group.clientId} · ${group.country}`;
  const rate = group => {
    const values = group.kiosks.map(kiosk => hasPartner(kiosk.info, id) ? partnerPercent(kiosk.info, id, client.commission) : null);
    return values.every(value => value === values[0]) ? `${values[0]}%` : 'Varies by kiosk';
  };

  return <section className="min-w-0" aria-label="Partner location revenue share">
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={contentId}
      className="flex w-full items-center justify-between rounded-lg p-3 font-semibold text-gray-700 hover:bg-gray-100">
      <span>Location revenue share</span>
      <svg className={`h-5 w-5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
    </button>
    {open && <div id={contentId} className="mt-1 rounded-md bg-gray-50 p-3 text-sm">
      <p className="text-gray-600">Set {id}&apos;s percentage for each location. It applies to every kiosk there, including new kiosks. Lease kiosks use lease revenue.</p>
      {assigned.length > 0 ? <ul className="mt-3 space-y-2">
        {assigned.map(group => <li key={group.key} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 bg-white p-2">
          <div className="min-w-0"><p className="break-words font-medium">{label(group)}</p><p className="text-xs text-gray-600">{rate(group)} · {group.kiosks.length} kiosks</p></div>
          <button type="button" onClick={() => setSelected(group.key)} className="text-sm font-semibold text-blue-700 underline" aria-label={`Edit share at ${label(group)}`}>Edit share</button>
        </li>)}
      </ul> : <p className="mt-3 text-gray-500">No locations assigned to this partner.</p>}
      <label className="mt-3 block font-medium text-gray-700">Location
        <select aria-label="Location" value={selected} onChange={event => setSelected(event.target.value)} className="mt-1 w-full min-w-0 rounded-md border border-gray-300 bg-white p-2" disabled={!id}>
          <option value="">Choose a location</option>
          {groups.map(group => <option key={group.key} value={group.key}>{label(group)} ({group.kiosks.length} kiosks)</option>)}
        </select>
      </label>
      {!groups.length && <p className="mt-2 text-gray-500">No kiosk locations available.</p>}
      {!id && <p className="mt-2 text-amber-800">Save a Client ID for this partner before assigning locations.</p>}
      {current && <LocationShareEditor key={`${id}:${current.key}`} stationid={current.kiosks[0].stationid} client={client} />}
    </div>}
  </section>;
}
