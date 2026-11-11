import {useCallback, useEffect, useRef, useState} from 'react';
import {isClientWorkspaceStation, stationClientId} from '../../utils/clientStationWorkspace.js';

const normalizeClientId = value => String(value || '').trim().toUpperCase();

export default function AssignClientStationModal({clientId, stations, station, clients = [], request, onCreateClient, onAssigned, onClose, onBusy}) {
  const dialog = useRef(null);
  const sequence = useRef(0);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creatingClient, setCreatingClient] = useState(false);
  const [showCreateClient, setShowCreateClient] = useState(false);
  const [newClientId, setNewClientId] = useState('');
  const [createdClients, setCreatedClients] = useState([]);
  const [createdClientId, setCreatedClientId] = useState('');
  const [error, setError] = useState('');
  const [destinationClient, setDestinationClient] = useState(station ? '' : clientId);
  useEffect(() => {dialog.current.showModal(); return () => {sequence.current += 1;};}, []);
  const candidates = stations.filter(station => isClientWorkspaceStation(station) && stationClientId(station) !== clientId)
    .filter(station => `${station.stationid} ${station.info?.place || ''} ${stationClientId(station)}`.toLowerCase().includes(search.toLowerCase()));
  const select = useCallback(async station => {
    const current = ++sequence.current;
    setSelected(null); setLoading(true); setError('');
    try {
      const result = await request('kiosk_getClientStation', {stationid: station.stationid});
      if (current === sequence.current) setSelected(result);
    } catch (cause) {if (current === sequence.current) setError(cause.message);}
    finally {if (current === sequence.current) setLoading(false);}
  }, [request]);
  useEffect(() => {if (station) select(station);}, [station, select]);
  const assign = async () => {
    if (!selected || !destinationClient || saving || stationClientId(selected.kiosk) === destinationClient) return;
    setSaving(true); onBusy(true); setError('');
    try {
      const result = await request('kiosk_assignClient', {stationid: selected.kiosk.stationid, clientId: destinationClient,
        expectedClientId: stationClientId(selected.kiosk), expectedAssignmentVersion: selected.assignmentVersion, confirmed: true});
      onAssigned(result.kiosk); onClose();
    } catch (cause) {
      setError(`${cause.message} ${station ? 'Review the current assignment before trying again.' : 'Select the station again to review its current assignment.'}`);
      setSelected(null);
    } finally {setSaving(false); onBusy(false);}
  };
  const createClient = async event => {
    event.preventDefault();
    const nextClientId = normalizeClientId(newClientId);
    const existingClients = new Set([...clients, ...createdClients].map(normalizeClientId));
    if (!nextClientId) {setError('Enter a client ID.'); return;}
    if (nextClientId.length > 120 || nextClientId.includes('/') || [...nextClientId].some(character => character.charCodeAt(0) < 32)) {
      setError('Enter a valid client ID without slashes.'); return;
    }
    if (existingClients.has(nextClientId)) {setError('That client already exists. Choose it from the client list.'); return;}
    setCreatingClient(true); onBusy(true); setError('');
    try {
      const result = await onCreateClient(nextClientId);
      const createdId = normalizeClientId(result?.clientId || nextClientId);
      setCreatedClients(previous => [...new Set([...previous, createdId])]);
      setDestinationClient(createdId);
      setCreatedClientId(createdId);
      setNewClientId('');
      setShowCreateClient(false);
    } catch (cause) {setError(cause?.message || 'The client could not be created.');}
    finally {setCreatingClient(false); onBusy(false);}
  };
  const previousClient = stationClientId(selected?.kiosk);
  return <dialog ref={dialog} aria-labelledby="assign-station-title" onCancel={event => {event.preventDefault(); if (!saving && !creatingClient) onClose();}}
    className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg rounded-2xl border-0 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/50">
    <h2 id="assign-station-title" className="text-lg font-bold">{station ? `Change client for ${station.stationid}` : `Add station to ${clientId}`}</h2>
    {station && showCreateClient ? <form onSubmit={createClient} className="mt-4 rounded-xl border border-cyan-200 bg-cyan-50 p-4">
      <h3 className="font-bold text-cyan-950">Create a new client</h3>
      <p className="mt-1 text-sm leading-6 text-cyan-900">This creates a client profile from the default TEST profile. It does not create dashboard login credentials.</p>
      <label className="mt-4 block text-sm font-semibold" htmlFor="new-client-id">Client ID</label>
      <input id="new-client-id" autoFocus value={newClientId} disabled={creatingClient} onChange={event => setNewClientId(event.target.value)}
        placeholder="Example: NEW CLIENT" className="mt-1 w-full rounded-xl border border-cyan-200 bg-white px-3 py-2.5 text-sm uppercase" />
      <div className="mt-4 flex justify-end gap-3">
        <button type="button" disabled={creatingClient} onClick={() => {setShowCreateClient(false); setError('');}} className="rounded-xl border border-cyan-200 bg-white px-4 py-2 text-sm font-semibold text-cyan-900">Back</button>
        <button type="submit" disabled={creatingClient || !newClientId.trim()} className="rounded-xl bg-cyan-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{creatingClient ? 'Creating…' : 'Create client'}</button>
      </div>
    </form> : station ? <>
      <p className="mt-1 text-sm text-slate-500">Current client: {previousClient || (loading ? 'Checking…' : 'Unassigned')}</p>
      <label className="mt-4 block text-sm font-semibold" htmlFor="destination-client">New client</label>
      <select id="destination-client" aria-label={`New client for ${station.stationid}`} value={destinationClient} disabled={saving || loading}
        onChange={event => setDestinationClient(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
        <option value="">Choose a client</option>
        {[...new Set([...clients, ...createdClients].map(normalizeClientId))].filter(id => id && id !== previousClient).sort().map(id => <option key={id} value={id}>{id}</option>)}
      </select>
      {onCreateClient && <button type="button" aria-label="Create new client" disabled={saving || loading} onClick={() => {setShowCreateClient(true); setError('');}}
        className="mt-3 text-sm font-semibold text-cyan-800 hover:text-cyan-950">+ Create new client</button>}
      {createdClientId && destinationClient === createdClientId && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{createdClientId} was created and selected. Review the transfer below, then click Change client.</p>}
      {!selected && !loading && <button type="button" onClick={() => select(station)} className="mt-3 text-sm font-semibold text-cyan-800">Review current assignment</button>}
    </> : <>
    <p className="mt-1 text-sm text-slate-500">Choose a V2 or app-controlled station.</p>
    <input autoFocus aria-label="Find station to add" value={search} disabled={saving} onChange={event => setSearch(event.target.value)} placeholder="Search station, place, or current client"
      className="mt-4 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" />
    <div className="mt-3 max-h-56 space-y-2 overflow-y-auto" aria-label="Available stations">
      {candidates.map(station => <button key={station.stationid} type="button" disabled={saving} onClick={() => select(station)}
        className={`flex w-full items-center justify-between rounded-xl border p-3 text-left text-sm ${selected?.kiosk.stationid === station.stationid ? 'border-cyan-600 bg-cyan-50' : 'border-slate-200 hover:bg-slate-50'}`}>
        <span><span className="block font-bold">{station.stationid}</span><span className="text-xs text-slate-500">{station.info?.place || 'No place set'}</span></span>
        <span className="text-xs text-slate-500">{stationClientId(station) || 'Unassigned'}</span>
      </button>)}
      {!candidates.length && <p className="p-4 text-center text-sm text-slate-500">No eligible stations found.</p>}
    </div>
    </>}
    {loading && <p role="status" className="mt-3 text-sm text-slate-500">Checking current assignment…</p>}
    {selected && destinationClient && destinationClient !== previousClient && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <h3 className="font-bold text-amber-950">{previousClient ? `Switch ${selected.kiosk.stationid} from ${previousClient} to ${destinationClient}?` : `Assign ${selected.kiosk.stationid} to ${destinationClient}?`}</h3>
      <p className="mt-2 text-sm leading-6 text-amber-900">Client access changes immediately. This station adopts the destination client’s saved shared settings, including pricing and gateway options. Its Place, device binding, terminal identity and previous rentals are preserved. Review and publish this client’s app content and campaigns separately.</p>
    </div>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!showCreateClient && <div className="mt-5 flex justify-end gap-3">
      <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold">Cancel</button>
      <button type="button" disabled={!selected || !destinationClient || loading || saving || previousClient === destinationClient} onClick={assign} className="rounded-xl bg-cyan-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{saving ? 'Moving…' : station ? 'Change client' : previousClient ? 'Switch client' : 'Add station'}</button>
    </div>}
  </dialog>;
}
