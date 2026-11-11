export default function SierraIntegrationToggle({integration, clientId, disabled = false}) {
  const {value, busy, loading, available, error, lastAction, act, reload} = integration;
  return <div className="mt-3 rounded-xl border border-cyan-100 bg-cyan-50/60 p-3">
    <p className="mb-3 text-xs leading-5 text-slate-600">Sierra settings and the barcode pool are shared by {clientId}. Each kiosk can override {clientId}’s default checkout options.</p>
    <label className="flex items-start gap-2 text-sm font-semibold text-cyan-950"><input type="checkbox" aria-label="Add Sierra SIP2 integration" className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-700" checked={value?.selected === true} disabled={disabled || !value?.canConfigure || busy || loading || !available}
      onChange={event => {void act({action: 'select', selected: event.target.checked, expectedVersion: value.version}).catch(() => {});}} />Add Sierra SIP2 integration</label>
    <p className="mt-1 pl-6 text-xs leading-5 text-slate-600">{value?.selected ? 'Manage the connection and library barcode pool in the Sierra SIP2 tab.' : 'Adds a client-wide tab for the Sierra connection and library item barcode pool.'}</p>
    {!available && <p className="mt-2 text-xs text-amber-800">The Sierra settings service must be deployed before this option can be saved.</p>}
    {available && value && !value.canConfigure && <p className="mt-2 text-xs text-slate-600">An administrator can add or remove this integration.</p>}
    {loading && <p role="status" className="mt-2 text-xs text-slate-500">Loading Sierra settings…</p>}
    {error && (!lastAction || lastAction === 'select') && <p role="alert" className="mt-2 text-xs text-amber-900">{error} <button type="button" onClick={reload} disabled={disabled || busy} className="font-semibold underline">Retry loading</button></p>}
  </div>;
}
