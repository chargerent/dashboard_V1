import {useEffect, useRef, useState} from 'react';
import KioskEditPanel from '../kiosk/KioskEditPanel.jsx';
import {stationClientId} from '../../utils/clientStationWorkspace.js';

export default function ClientStationEditor({clientId, membershipKey, request, onUpdate, onStatus, cache, onDirty, onBusy, currentUser, t, hardwareExtra, barcodeIntegrationControl, readOnly = false, fallbackKiosks = []}) {
  const [entry, setEntry] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reloadSequence, setReloadSequence] = useState(0);
  const entryRef = useRef(null);
  const update = value => {entryRef.current = value; cache.current.set(clientId, value); setEntry(value);};
  useEffect(() => {
    let canceled = false;
    entryRef.current = null; setEntry(null); setError('');
    if (!clientId) return undefined;
    if (readOnly) {
      const preview = {clientId, kiosk: fallbackKiosks[0] || null, membershipKey};
      entryRef.current = preview; setEntry(preview); setLoading(false); return undefined;
    }
    const saved = cache.current.get(clientId);
    if (saved?.sectionHashes && saved?.membershipHash && (saved.membershipKey === membershipKey || saved.dirty)) {
      entryRef.current = saved; setEntry(saved); setLoading(false); return undefined;
    }
    setLoading(true);
    request('kiosk_getClientSettings', {clientId}).then(result => {
      if (canceled) return;
      if (result.clientId !== clientId || !result.sectionHashes || !result.membershipHash) throw new Error('Shared client settings service update required.');
      update({...result, membershipKey});
    }).catch(cause => {if (!canceled) setError(cause.message || 'Could not load client settings.');})
      .finally(() => {if (!canceled) setLoading(false);});
    return () => {canceled = true;};
  }, [clientId, membershipKey, request, reloadSequence, readOnly]);
  const save = async (_id, section, data, autoGeocode) => {
    const snapshot = entryRef.current;
    if (readOnly) return false;
    onBusy(true);
    try {
      const result = await request('kiosk_saveClientSettings', {
        clientId, section, kiosk: {...{[section]: data[section]}, ...(section === 'pricing' ? {hardware: data.hardware} : {})}, autoGeocode,
        expectedSectionHash: snapshot.sectionHashes[section], expectedMembershipHash: snapshot.membershipHash,
      });
      if (!result.kiosk || !result.sectionHashes || !result.kiosks) throw new Error('Shared client settings service update required.');
      // Keep the reviewed baselines for other unsaved sections. A successful
      // save must not authorize overwriting a concurrent edit in another tab.
      update({...entryRef.current, ...result, sectionHashes: {...snapshot.sectionHashes, [section]: result.sectionHashes[section]}});
      result.kiosks.forEach(onUpdate);
      onStatus({state: 'success', message: `${clientId}: ${section} saved for ${result.kiosks.length} stations. Awaiting station sync.`});
      return true;
    } catch (cause) {
      onStatus({state: 'error', message: cause.message || 'Could not save client settings.'});
      return false;
    } finally {onBusy(false);}
  };
  if (!clientId) return <p className="p-6 text-sm text-slate-500">Choose a client to edit shared settings.</p>;
  if (loading) return <p role="status" className="p-6 text-sm text-slate-500">Loading {clientId} settings…</p>;
  if (error) return <div role="alert" className="m-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{error}</div>;
  if (!entry || entry.clientId !== clientId) return null;
  if (!entry.kiosk) return <p className="p-6 text-sm text-slate-500">Add a station to start configuring this client’s shared settings.</p>;
  return <div><div className="mb-3 flex justify-end"><button type="button" className="text-xs font-semibold text-cyan-800 underline" onClick={() => {
    if (entryRef.current?.dirty && !window.confirm('Reload this client and discard its unsaved shared settings?')) return;
    cache.current.delete(clientId); onDirty(`client:${clientId}`, false);
    entryRef.current = null; setEntry(null); setLoading(true); setReloadSequence(value => value + 1);
  }}>Reload shared settings</button></div>
    {readOnly && <p role="status" className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Shared client settings and assignment safeguards require the updated station service. Preview available; shared saves are disabled.</p>}
    {entry.membershipKey !== membershipKey && <p role="status" className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The client’s stations changed. Reload shared settings before saving. Your draft has been kept.</p>}
    {Object.values(entry.differences || {}).some(Boolean) && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Some stations have different existing settings. Saving updates client defaults and preserves kiosk overrides.</p>}
    {entry.pricingOverrideStationIds?.length > 0 && <p className="mb-3 rounded-lg bg-cyan-50 p-3 text-sm text-cyan-950">Custom pricing is preserved for {entry.pricingOverrideStationIds.join(', ')}. Use each station’s Location &amp; pricing button to review or restore client defaults.</p>}
    <KioskEditPanel key={`${clientId}:${reloadSequence}:${readOnly}`} kiosk={entry.kiosk} sharedClientId={clientId} addressDefaultsEnabled={entry.locationDefaults === 1} tabbed onSave={save} t={t} clientInfo={currentUser} hardwareExtra={hardwareExtra} barcodeIntegrationControl={barcodeIntegrationControl} qrProfileRequest={request} saveDisabled={readOnly}
      draftState={entry.draftState} onDraftStateChange={draftState => {
        const next = {...entryRef.current, draftState};
        entryRef.current = next; cache.current.set(clientId, next);
      }} onDirtyChange={dirty => {
        if (entryRef.current) {entryRef.current = {...entryRef.current, dirty}; cache.current.set(clientId, entryRef.current);}
        onDirty(`client:${clientId}`, dirty);
      }} /></div>;
}

function PlaceDialog({station, request, onUpdate, onStatus, onDirty, onBusy, onClose}) {
  const id = station.stationid;
  const dialog = useRef(null);
  const input = useRef(null);
  const [snapshot, setSnapshot] = useState(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let canceled = false;
    const element = dialog.current;
    element.showModal();
    request('kiosk_getClientStation', {stationid: id}).then(result => {
      if (canceled) return;
      if (stationClientId(result.kiosk) !== stationClientId(station)) throw new Error('This station changed clients. Reload the client list before editing Place.');
      setSnapshot(result); setValue(result.kiosk.info?.place || '');
    }).catch(cause => {if (!canceled) setError(cause.message);});
    return () => {canceled = true; element.close(); onDirty(`place:${id}`, false);};
  }, []);
  useEffect(() => {if (snapshot) input.current?.focus();}, [snapshot]);
  const dirty = Boolean(snapshot) && value !== (snapshot.kiosk.info?.place || '');
  useEffect(() => {onDirty(`place:${id}`, dirty);}, [dirty]);
  const save = async event => {
    event.preventDefault();
    if (!snapshot || !dirty || saving) return;
    setSaving(true); onBusy(true); setError('');
    try {
      const result = await request('kiosk_updateSection', {stationid: id, section: 'info', placeOnly: true,
        kiosk: {info: {...snapshot.kiosk.info, place: value.trim().toUpperCase()}},
        expectedSectionHash: snapshot.sectionHashes.info, expectedClientId: stationClientId(snapshot.kiosk), expectedAssignmentVersion: snapshot.assignmentVersion});
      if (!result.kiosk) throw new Error('Station settings service update required.');
      onUpdate(result.kiosk); onStatus({state: 'success', message: `${id}: Place saved.`}); onClose();
    } catch (cause) {setError(cause.message || 'Could not save Place.');}
    finally {setSaving(false); onBusy(false);}
  };
  return <dialog ref={dialog} aria-labelledby={`place-title-${id}`} onCancel={event => {event.preventDefault(); if (!saving) onClose();}}
    className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border-0 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/50">
    <form onSubmit={save}>
      <h2 id={`place-title-${id}`} className="text-lg font-bold">Edit Place · {id}</h2>
      <p className="mt-1 text-sm text-slate-500">Place identifies this kiosk within the client’s location.</p>
      {!snapshot && !error && <p role="status" className="mt-4 text-sm text-slate-500">Loading current Place…</p>}
      <label htmlFor={`place-${id}`} className="mt-4 block text-sm font-semibold">Place</label>
      <input ref={input} id={`place-${id}`} aria-label={`Place for ${id}`} value={value} disabled={!snapshot || saving} maxLength={200}
        onChange={event => setValue(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" />
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold">Cancel</button>
        <button type="submit" disabled={!dirty || saving} className="rounded-xl bg-cyan-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{saving ? 'Saving…' : 'Save place'}</button>
      </div>
    </form>
  </dialog>;
}

export function StationPlaceEditor({station, disabled, ...props}) {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const restoreFocus = useRef(false);
  const close = () => {restoreFocus.current = true; setOpen(false);};
  useEffect(() => {
    if (!open && restoreFocus.current) {button.current?.focus(); restoreFocus.current = false;}
  }, [open]);
  return <div className="mt-3">
    <span className="block text-[11px] font-semibold text-slate-500">Place</span>
    <div className="mt-1 flex items-center gap-2">
      <span className="min-w-0 break-words text-xs text-slate-800">{station.info?.place || 'No place set'}</span>
      <button ref={button} type="button" disabled={disabled} aria-label={`Edit Place for ${station.stationid}`} title="Edit Place" onClick={() => setOpen(true)}
        className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-cyan-50 hover:text-cyan-800 disabled:opacity-40">
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="m16.9 3.9 3.2 3.2M4 20l4.5-1 12-12a2.3 2.3 0 0 0-3.3-3.3l-12 12L4 20Z" /></svg>
      </button>
    </div>
    {open && <PlaceDialog station={station} {...props} onClose={close} />}
  </div>;
}
