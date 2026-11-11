import {useCallback, useEffect, useRef, useState} from 'react';

export default function useLibrarySierra({clientId, available, request, onBusy}) {
  const [state, setState] = useState({});
  const [sequence, setSequence] = useState(0);
  const current = useRef(clientId);
  const pending = useRef(false);
  current.current = clientId;
  useEffect(() => {
    let canceled = false;
    setState(previous => ({clientId, loading: available, ...(previous.clientId === clientId ? {value: previous.value} : {})}));
    if (!available || !clientId) return undefined;
    request('librarySierra_settings', {clientId}).then(value => {
      if (value.clientId !== clientId) throw new Error('Sierra settings belong to another client. Reload before editing.');
      if (!canceled) setState({clientId, value, loadSequence: sequence});
    }).catch(error => {if (!canceled) setState(previous => ({...previous, clientId, loading: false, loadSequence: sequence, error: error.message || 'Could not load Sierra SIP2 settings.'}));});
    return () => {canceled = true;};
  }, [clientId, available, request, sequence]);
  const act = useCallback(async data => {
    if (!available || pending.current) throw new Error('Sierra SIP2 settings are not available.');
    pending.current = true; onBusy(true);
    setState(previous => ({...previous, busy: true, error: '', lastAction: data.action}));
    try {
      const value = await request('librarySierra_settings', {...data, clientId});
      if (value.clientId !== clientId) throw new Error('Sierra settings belong to another client. Reload before editing.');
      if (current.current === clientId) setState(previous => ({...previous, clientId, value, busy: false, error: ''}));
      return value;
    } catch (error) {
      if (current.current === clientId) setState(previous => ({...previous, busy: false, error: error.message || 'Could not save Sierra SIP2 settings.'}));
      throw error;
    } finally {pending.current = false; onBusy(false);}
  }, [clientId, available, request, onBusy]);
  return {...(available && state.clientId === clientId ? state : {}), loading: available && (state.clientId !== clientId || state.loading || state.loadSequence !== sequence),
    available, act, reload: () => setSequence(value => value + 1)};
}
