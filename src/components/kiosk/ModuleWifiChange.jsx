import {useEffect, useId, useRef, useState} from 'react';
import {auth} from '../../firebase-config.js';
import {callFunctionWithAuth} from '../../utils/callableRequest.js';
import {canChangeModuleWifi, changeModuleWifi, modulesReadyForWifi, wifiModuleIds} from '../../utils/moduleWifiChange.js';

export default function ModuleWifiChange({kiosk, moduleId, currentUser, runChange = changeModuleWifi, timeoutMs}) {
  const [open, setOpen] = useState(false);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [allModules, setAllModules] = useState(false);
  const [observedNow, setObservedNow] = useState(() => Date.now());
  const [status, setStatus] = useState({state: 'idle'});
  const dialog = useRef(null), trigger = useRef(null), operation = useRef(null), inFlight = useRef(false);
  const titleId = useId();
  const busy = status.state === 'sending' || status.state === 'waiting';
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else trigger.current?.focus();
  }, [open]);
  useEffect(() => {
    const timer = setInterval(() => setObservedNow(Date.now()), 10000);
    return () => {clearInterval(timer); operation.current?.abort();};
  }, []);
  if (!canChangeModuleWifi(kiosk, currentUser)) return null;
  const modules = wifiModuleIds(kiosk), selectedModuleId = String(moduleId || modules[0] || '');
  const ready = modulesReadyForWifi(kiosk, observedNow, [selectedModuleId]);
  const selectionReady = modulesReadyForWifi(kiosk, observedNow, allModules ? modules : [selectedModuleId]);
  const close = () => {if (!inFlight.current) {setOpen(false); setPassword('');}};
  const submit = async event => {
    event.preventDefault(); event.stopPropagation();
    if (inFlight.current) return;
    inFlight.current = true;
    operation.current = new AbortController();
    setStatus({state: 'sending', message: 'Connecting to station commands…'});
    try {
      const result = await runChange({kiosk, moduleId: selectedModuleId, allModules, ssid, password, timeoutMs, signal: operation.current.signal,
        getToken: async () => {
          if (!auth.currentUser) throw new Error('Sign in again before changing Wi-Fi.');
          return auth.currentUser.getIdToken();
        },
        readStation: async stationid => (await callFunctionWithAuth('kiosk_getClientStation', {stationid})).kiosk,
        onProgress: progress => {if (!operation.current?.signal.aborted) {setStatus(progress); if (progress.state === 'waiting') setPassword('');}},
      });
      if (!operation.current.signal.aborted) setStatus({state: 'success', message: `Connected to ${ssid.trim()}. Fresh Wi-Fi telemetry confirmed for ${allModules ? `all ${result.moduleCount} module${result.moduleCount === 1 ? '' : 's'}` : `module ${selectedModuleId}`}.`});
    } catch (error) {
      if (!operation.current.signal.aborted) setStatus({state: 'error', message: error.message || 'The Wi-Fi change could not be confirmed.'});
    } finally {inFlight.current = false; setPassword('');}
  };
  return <>
    <button ref={trigger} type="button" disabled={!ready || busy}
      title={ready ? 'Change Wi-Fi for this module or the whole station' : 'This module must be online to change Wi-Fi'}
      onClick={event => {event.stopPropagation(); setObservedNow(Date.now()); setAllModules(false); setSsid(kiosk.observedWifiByModule?.[selectedModuleId]?.ssid || kiosk.moduleWifi?.[selectedModuleId]?.name || kiosk.wifi?.name || ''); setPassword(''); setStatus({state: 'idle'}); setOpen(true);}}
      onKeyDown={event => event.stopPropagation()}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sky-200 bg-white text-sky-700 shadow-sm transition hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:opacity-40"
      aria-label={`Change Wi-Fi for ${kiosk.stationid} module ${selectedModuleId}`}>
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path strokeLinecap="round" d="M3 9a15 15 0 0 1 18 0M6 13a10 10 0 0 1 12 0M9 17a5 5 0 0 1 6 0M12 21h.01"/></svg>
    </button>
    {open && <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => {event.preventDefault(); close();}} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
      className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border-0 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/50">
      <form onSubmit={submit}>
        <h2 id={titleId} className="text-lg font-bold">Change Wi-Fi · {kiosk.stationid}</h2>
        <p className="mt-2 text-sm font-normal text-slate-600">Keep the station powered on while it reconnects. Confirmation can take up to 3 minutes.</p>
        <fieldset disabled={busy || status.state === 'success'} className="mt-4 grid min-w-0 gap-4">
          <label className="flex items-start gap-2 text-sm font-semibold"><input type="checkbox" checked={allModules} onChange={event => setAllModules(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-sky-800"/>Apply to all modules on this station</label>
          <p className="-mt-2 break-words text-xs font-normal text-slate-600">{allModules ? `All ${modules.length} module${modules.length === 1 ? '' : 's'} on ${kiosk.stationid}` : `Only module ${selectedModuleId}`}</p>
          <label className="text-sm font-semibold">Wi-Fi username (network name)<input autoFocus autoComplete="off" required value={ssid} onChange={event => setSsid(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal disabled:bg-slate-50"/></label>
          <label className="text-sm font-semibold">Wi-Fi password<input type="password" autoComplete="new-password" required value={password} onChange={event => setPassword(event.target.value)}
            placeholder="Enter the new Wi-Fi password" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal disabled:bg-slate-50"/></label>
        </fieldset>
        {allModules && !selectionReady && !busy && <p role="status" className="mt-3 text-sm font-normal text-amber-800">All modules must be online to apply Wi-Fi to the whole station.</p>}
        {status.message && <p role={status.state === 'error' ? 'alert' : 'status'} aria-live="polite"
          className={`mt-4 rounded-lg p-3 text-sm font-normal ${status.state === 'error' ? 'bg-red-50 text-red-800' : status.state === 'success' ? 'bg-emerald-50 text-emerald-800' : 'bg-sky-50 text-sky-800'}`}>{status.message}</p>}
        <div className="mt-5 flex justify-end gap-3">
          <button type="button" onClick={close} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold disabled:opacity-40">{status.state === 'success' ? 'Done' : 'Cancel'}</button>
          {status.state !== 'success' && <button type="submit" disabled={busy || !ssid.trim() || !selectionReady} className="rounded-lg bg-sky-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Waiting for confirmation…' : 'Change Wi-Fi'}</button>}
        </div>
      </form>
    </dialog>}
  </>;
}
