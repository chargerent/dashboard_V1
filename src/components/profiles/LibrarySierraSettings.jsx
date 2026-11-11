import {useEffect, useState} from 'react';

const inputClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 disabled:bg-slate-50';
const buttonClass = 'rounded-lg bg-cyan-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40';
const parseBarcodes = text => text.trim() ? text.trim().split(/[\s,;]+/) : [];

function StationChoices({label, stationIds, selected, onChange}) {
  const ids = [...new Set([...stationIds, ...selected])].sort();
  return <fieldset className="mt-4 min-w-0"><legend className="text-sm font-semibold text-slate-800">{label}</legend>
    {!ids.length && <p className="mt-2 text-sm text-slate-500">Assign stations to this client to set station access.</p>}
    <div className="mt-2 flex flex-wrap gap-3">{ids.map(id => <label key={id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={selected.includes(id)}
      onChange={event => onChange(event.target.checked ? [...selected, id] : selected.filter(value => value !== id))} className="h-4 w-4 accent-cyan-700" />{id}{!stationIds.includes(id) && <span className="text-xs text-amber-800">No longer assigned</span>}</label>)}</div>
  </fieldset>;
}

export default function LibrarySierraSettings({clientId, integration, cache, onDirty}) {
  const {value, act, busy, error, reload} = integration;
  const [entry, setEntry] = useState(() => cache.current.get(clientId) || {
    settings: structuredClone(value.settings), baseline: structuredClone(value.settings), version: value.version,
    pool: {enabled: value.pool.enabled, stationIds: value.pool.stationIds}, poolBaseline: {enabled: value.pool.enabled, stationIds: value.pool.stationIds},
    poolVersion: value.pool.version, barcodes: '', catalogState: 'test',
  });
  const [message, setMessage] = useState('');
  const [localError, setLocalError] = useState('');
  const connectionDirty = JSON.stringify(entry.settings) !== JSON.stringify(entry.baseline);
  const allocationDirty = JSON.stringify(entry.pool) !== JSON.stringify(entry.poolBaseline);
  const codes = parseBarcodes(entry.barcodes);
  const validCodes = codes.length > 0 && codes.length <= 200 && new Set(codes).size === codes.length && codes.every(code => /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(code));
  const dirty = connectionDirty || allocationDirty || Boolean(entry.barcodes.trim());
  useEffect(() => {cache.current.set(clientId, entry); onDirty(`sierra:${clientId}`, dirty);}, [clientId, entry, cache, onDirty, dirty]);
  const update = patch => setEntry(previous => ({...previous, ...patch}));
  const setting = (key, value) => update({settings: {...entry.settings, [key]: value}});
  const sip2 = (key, value) => setting('sip2', {...entry.settings.sip2, [key]: value});
  const run = async action => {
    setMessage(''); setLocalError('');
    try {
      if (action === 'save') {
        const saved = await act({action, expectedVersion: entry.version, settings: entry.settings});
        update({settings: structuredClone(saved.settings), baseline: structuredClone(saved.settings), version: saved.version});
        setMessage('Connection settings saved. A configured connector must verify the Sierra connection before live borrowing.');
      } else if (action === 'pool') {
        const saved = await act({action, expectedPoolVersion: entry.poolVersion, ...entry.pool});
        const pool = {enabled: saved.pool.enabled, stationIds: saved.pool.stationIds};
        update({pool, poolBaseline: structuredClone(pool), poolVersion: saved.pool.version});
        setMessage('Barcode allocation settings saved. New chargers use the pool on their next fresh inventory report.');
      } else {
        await act({action: 'import', barcodes: codes, catalogState: entry.catalogState});
        update({barcodes: ''});
        setMessage(`${codes.length} barcode${codes.length === 1 ? '' : 's'} processed. Existing assignments are preserved; duplicate imports do not add more stock.`);
      }
    } catch (cause) {setLocalError(cause.message || 'Could not save Sierra settings.');}
  };
  const field = (label, key, options = {}) => <label className="block text-sm font-semibold text-slate-700">{label}<input value={entry.settings.sip2[key] ?? ''} onChange={event => sip2(key, event.target.value)} className={inputClass} {...options} /></label>;
  return <div className="space-y-5" aria-label="Sierra SIP2 settings">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-lg font-bold text-slate-900">Sierra SIP2 integration</h3><p className="mt-1 text-sm text-slate-600">Shared connection and permanent library item barcodes for {clientId}.</p></div>
      <button type="button" className="text-sm font-semibold text-cyan-800 underline" disabled={busy} onClick={() => {
        if (dirty && !window.confirm('Reload Sierra settings and discard the unsaved Sierra draft?')) return;
        cache.current.delete(clientId); onDirty(`sierra:${clientId}`, false); reload();
      }}>Reload Sierra settings</button>
    </div>
    {(error || localError) && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{localError || error}</p>}
    {message && <p role="status" className="rounded-xl bg-cyan-50 p-3 text-sm text-cyan-950">{message}</p>}
    <section className="rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-bold text-slate-900">Connection</h4><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{value.settings.enabled ? `${value.settings.mode === 'mock' ? 'Mock' : 'Live'} connector enabled` : 'Setup pending'}</span></div>
      <p className="mt-2 text-sm leading-6 text-slate-600">The station contacts the authenticated Chargerent connector, which connects to Sierra. Saving these fields does not test or establish the SIP2 connection.</p>
      {!value.canConfigure && <p className="mt-2 text-sm text-slate-500">Connection settings and station access are managed by an administrator. You can add library-issued barcodes below.</p>}
      <fieldset disabled={busy || !value.canConfigure} className="mt-4 min-w-0 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold text-slate-700">Connector HTTPS endpoint<input type="url" value={entry.settings.endpoint} onChange={event => setting('endpoint', event.target.value)} className={inputClass} placeholder="https://connector.example.org/" /></label>
          <label className="text-sm font-semibold text-slate-700">Connector token audience<input type="url" value={entry.settings.audience} onChange={event => setting('audience', event.target.value)} className={inputClass} placeholder="Defaults to endpoint origin" /></label>
          <label className="text-sm font-semibold text-slate-700">Environment<select value={entry.settings.mode} onChange={event => setting('mode', event.target.value)} className={inputClass}><option value="live">Live Sierra</option><option value="mock">Private mock connector</option></select></label>
          {field('Sierra host', 'host', {placeholder: 'sierra.library.org'})}
          {field('Sierra port', 'port', {type: 'number', min: 1, max: 65535, placeholder: 'Library-provided port'})}
          {field('TLS server name', 'serverName', {placeholder: 'Certificate hostname, if different'})}
          {field('Institution ID (AO)', 'institutionId')}
          {field('Current location (AP)', 'location')}
          {field('SIP2 login (CN)', 'loginUserId', {autoComplete: 'off'})}
          {field('Login secret reference', 'credentialsSecret', {placeholder: 'projects/…/secrets/…/versions/latest', autoComplete: 'off'})}
          {field('CA certificate secret reference', 'caSecret', {placeholder: 'Optional custom CA secret version'})}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={entry.settings.sip2.tls !== false} onChange={event => sip2('tls', event.target.checked)} className="h-4 w-4 accent-cyan-700" />Use TLS for the Sierra connection</label>
        <p className="text-xs leading-5 text-slate-500">Use Secret Manager references for passwords and custom certificates. Secrets stay on the connector server. Sierra requires checksum/error checking; leave the terminal password (AC) blank. <a className="text-cyan-800 underline" href="https://documentation.iii.com/sierrahelp/Content/sgcir/sgcir_sip2_selfcheck.html" target="_blank" rel="noreferrer">Sierra setup guide</a></p>
        <StationChoices label="Stations allowed to request checkout" stationIds={value.stationIds} selected={entry.settings.stationIds} onChange={ids => setting('stationIds', ids)} />
        <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" checked={entry.settings.enabled} onChange={event => setting('enabled', event.target.checked)} className="mt-0.5 h-4 w-4 accent-cyan-700" />Enable connector requests and return delivery</label>
        <p className="text-xs leading-5 text-slate-500">Select Barcode under Station settings → Pricing to offer scanner checkout. The integration checkbox controls new library checkout; keep the connector enabled to deliver existing loan returns.</p>
        <button type="button" disabled={!connectionDirty || busy} onClick={() => run('save')} className={buttonClass}>{busy ? 'Saving…' : 'Save connection settings'}</button>
      </fieldset>
    </section>
    <section className="rounded-xl border border-slate-200 p-4">
      <h4 className="font-bold text-slate-900">Library barcode pool</h4>
      <p className="mt-1 text-sm leading-6 text-slate-600">New chargers receive one permanent library item barcode. Returns and duplicate imports never recycle an assigned barcode.</p>
      <div className="mt-4 grid grid-cols-3 gap-3">{[['Available', value.pool.availableCount], ['Assigned', value.pool.assignedCount], ['Imported', value.pool.importedCount]].map(([label, count]) => <div key={label} className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-semibold text-slate-500">{label}</div><div className="mt-1 text-2xl font-bold text-slate-900">{count}</div></div>)}</div>
      {value.pool.availableCount < 20 && <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{value.pool.availableCount === 0 ? 'The pool is empty. Add barcodes before new chargers can be registered.' : 'Fewer than 20 barcodes remain. Add more before the pool runs out.'}</p>}
      <fieldset disabled={busy || !value.canConfigure} className="mt-4 min-w-0 border-t border-slate-100 pt-4">
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={entry.pool.enabled} onChange={event => update({pool: {...entry.pool, enabled: event.target.checked}})} className="h-4 w-4 accent-cyan-700" />Automatically assign barcodes to new chargers</label>
        <StationChoices label="Stations allowed to allocate barcodes" stationIds={value.stationIds} selected={entry.pool.stationIds} onChange={ids => update({pool: {...entry.pool, stationIds: ids}})} />
        <button type="button" disabled={!allocationDirty || busy} onClick={() => run('pool')} className={`${buttonClass} mt-4`}>Save allocation settings</button>
      </fieldset>
      <fieldset disabled={busy} className="mt-5 min-w-0 border-t border-slate-100 pt-4">
        <label htmlFor="sierra-item-barcodes" className="block text-sm font-semibold text-slate-700">Add library-issued item barcodes</label>
        <textarea id="sierra-item-barcodes" rows="6" value={entry.barcodes} onChange={event => update({barcodes: event.target.value})} className={`${inputClass} font-mono`} placeholder="One barcode per line, or separated by commas" spellCheck="false" />
        <p className="mt-1 text-xs leading-5 text-slate-500">Up to 200 per import and 5,000 available. Leading zeroes are preserved. Import item labels reserved for chargers; patron card barcodes do not belong in this pool.</p>
        <label className="mt-3 block text-sm font-semibold text-slate-700">Sierra catalog status<select value={entry.catalogState} onChange={event => update({catalogState: event.target.value})} className={inputClass}><option value="test">Test only — private mock checkout</option><option value="ready">Confirmed existing Sierra item records — live checkout</option></select></label>
        {entry.catalogState === 'ready' && <p className="mt-2 text-xs leading-5 text-slate-600">Only choose this after the library confirms these item records exist in Sierra. Reimporting also confirms existing test entries without changing their assignments.</p>}
        {codes.length > 0 && !validCodes && <p role="alert" className="mt-2 text-sm text-amber-900">Enter 1–200 distinct barcode strings using letters, numbers, underscores, periods, colons or hyphens.</p>}
        <button type="button" disabled={!validCodes || busy} onClick={() => run('import')} className={`${buttonClass} mt-4`}>Add barcodes to pool</button>
      </fieldset>
    </section>
  </div>;
}
