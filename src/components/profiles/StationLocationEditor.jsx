import {useEffect, useRef, useState} from 'react';
import {LOCATION_FIELDS} from '../../../functions/clientStationSettings.mjs';
import {calculateRateArray} from '../../utils/kioskPricing.js';
import {pricingStructureExample} from '../../utils/kioskPricingExamples.js';
import {stationClientId} from '../../utils/clientStationWorkspace.js';
import PricingCheckoutCards from './PricingCheckoutCards.jsx';
import QrCheckoutCustomizer from './QrCheckoutCustomizer.jsx';
import PricingOnlineSection from './PricingOnlineSection.jsx';
import {checkoutPricingDisabled} from '../../utils/checkoutMethods.js';

const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal disabled:bg-slate-50';
const locationValue = station => Object.fromEntries(LOCATION_FIELDS.map(key => [key,
  key === 'autoGeocode' ? station.info?.autoGeocode !== false : station.info?.[key] ?? (key === 'address' ? station.info?.stationaddress : '') ?? '']));
function LocationDialog({station, request, onUpdate, onStatus, onDirty, onBusy, onClose, barcodeIntegrationControl, pricingEnabled, currentUser}) {
  const id = station.stationid, dialog = useRef(null);
  const [snapshot, setSnapshot] = useState(null);
  const [tab, setTab] = useState('location');
  const [values, setValues] = useState({location: {}, wifi: {}, pricing: {}});
  const [baseline, setBaseline] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const update = (section, patch) => setValues(previous => ({...previous, [section]: {...previous[section], ...patch}}));
  useEffect(() => {
    let canceled = false;
    const element = dialog.current; element.showModal();
    request('kiosk_getClientStation', {stationid: id}).then(value => {
      if (canceled) return;
      if (stationClientId(value.kiosk) !== stationClientId(station)) throw new Error('The station changed clients. Reload before editing.');
      const initial = {location: locationValue(value.kiosk), wifi: value.kiosk.wifi || {}, pricing: value.kiosk.pricing || {}};
      setSnapshot(value); setValues(structuredClone(initial)); setBaseline(initial);
    }).catch(cause => {if (!canceled) setError(cause.message || 'Could not load station settings.');});
    return () => {canceled = true; element.close(); onDirty(`location:${id}`, false);};
  }, []);
  const changed = key => Boolean(snapshot) && JSON.stringify(values[key]) !== JSON.stringify(baseline[key]);
  const dirty = ['location', 'wifi', 'pricing'].some(changed);
  const pricingExample = pricingStructureExample(values.pricing, values.pricing.text, snapshot?.kiosk.hardware);
  useEffect(() => {onDirty(`location:${id}`, dirty);}, [dirty]);
  const save = async (key, useClientDefaults = false) => {
    if (!snapshot || saving) return;
    setSaving(true); onBusy(true); setError('');
    try {
      const identity = {stationid: id, expectedClientId: stationClientId(snapshot.kiosk), expectedAssignmentVersion: snapshot.assignmentVersion};
      const section = key === 'location' ? 'info' : key;
      let saved;
      if (key === 'pricing') {
        saved = await request('kiosk_saveStationPricing', {...identity, useClientDefaults,
          pricing: {...values.pricing, rate: calculateRateArray(values.pricing)}, expectedOverrideHash: snapshot.clientPricing.overrideHash, expectedDefaultsHash: snapshot.clientPricing.defaultsHash});
      } else {
        const info = {...values.location};
        for (const coordinate of ['lat', 'lon']) if (info.autoGeocode && info[coordinate] === '') delete info[coordinate];
        saved = await request('kiosk_updateSection', {...identity, section, expectedSectionHash: snapshot.sectionHashes[section],
          ...(key === 'location' ? {locationOnly: true, useClientDefaults, expectedLocationHash: snapshot.clientLocation?.overrideHash, expectedDefaultsHash: snapshot.clientLocation?.defaultsHash, autoGeocode: info.autoGeocode, kiosk: {info: useClientDefaults ? {} : info}} : {kiosk: {wifi: values.wifi}})});
      }
      if (!saved.kiosk) throw new Error('Station settings service update required.');
      setSnapshot(previous => ({...previous, ...saved, sectionHashes: {...previous.sectionHashes, [section]: saved.sectionHashes[section]}}));
      const next = key === 'location' ? locationValue(saved.kiosk) : saved.kiosk[key] || {};
      setValues(previous => ({...previous, [key]: key === 'location' && useClientDefaults ? {...structuredClone(next), place: previous.location.place} : structuredClone(next)})); setBaseline(previous => ({...previous, [key]: structuredClone(next)}));
      onUpdate(saved.kiosk); onStatus({state: 'success', message: `${id}: ${key === 'pricing' ? useClientDefaults ? 'Client pricing restored' : 'Pricing override saved' : key === 'location' ? useClientDefaults ? 'Client address restored' : 'Location saved' : 'Wi-Fi saved'}.`});
    } catch (cause) {setError(cause.message || 'Could not save station settings.');}
    finally {setSaving(false); onBusy(false);}
  };
  const field = (label, key, type = 'text') => <label className="block text-sm font-semibold">{label}<input type={type} value={values.location[key] ?? ''} onChange={event => update('location', {[key]: event.target.value})} className={inputClass} maxLength={300} /></label>;
  return <dialog ref={dialog} aria-labelledby={`station-location-${id}`} onCancel={event => {event.preventDefault(); if (!saving) onClose();}}
    className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-2xl border-0 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/50">
    <h2 id={`station-location-${id}`} className="text-lg font-bold">Station location & pricing · {id}</h2>
    <p className="mt-1 text-sm text-slate-600">Settings here apply only to this station. Sierra integration and its barcode pool belong to {stationClientId(station)}.</p>
    <nav aria-label="Station location settings" className="my-4 flex flex-wrap gap-2">{[['location', 'Location'], ['wifi', 'Wi-Fi'], ['pricing', 'Pricing override']].map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} disabled={saving} onClick={() => setTab(key)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${tab === key ? 'bg-cyan-800 text-white' : 'bg-slate-100 text-slate-700'}`}>{label}</button>)}</nav>
    {!snapshot && !error && <p role="status">Loading station settings…</p>}
    {error && <p role="alert" className="my-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
    <fieldset disabled={!snapshot || saving} className="min-w-0">
      {tab === 'location' && <><p className="mb-4 text-xs text-slate-600">{snapshot?.clientLocation?.overridden ? 'This kiosk overrides the client address.' : snapshot?.clientLocation?.defaults ? 'This kiosk follows the address in client Info. Saving creates a kiosk override.' : 'Save the client address in Info to set defaults. You can still save a custom kiosk address here.'}</p><div className="grid gap-4 sm:grid-cols-2">
        {field('Location name', 'location')}{field('Place within location', 'place')}{field('Street address', 'address')}{field('City', 'city')}{field('State / province', 'state')}{field('ZIP / postal code', 'zip')}
        <label className="text-sm font-semibold">Country<select value={values.location.country || ''} onChange={event => update('location', {country: event.target.value})} className={inputClass}><option value="">Choose country</option>{['US', 'CA', 'FR'].map(code => <option key={code}>{code}</option>)}</select></label>
        {field('Location type', 'locationtype')}
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={values.location.autoGeocode !== false} onChange={event => update('location', {autoGeocode: event.target.checked})} />Find coordinates from this address</label>
        {values.location.autoGeocode === false && <>{field('Latitude', 'lat', 'number')}{field('Longitude', 'lon', 'number')}</>}
      </div>{snapshot?.clientLocation?.overridden && snapshot.clientLocation.defaults && <button type="button" onClick={() => save('location', true)} className="mt-3 rounded-lg border border-cyan-700 px-3 py-2 text-sm font-semibold text-cyan-800">Use client address defaults</button>}</>}
      {tab === 'wifi' && <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-semibold">Wi-Fi name<input value={values.wifi.name || ''} onChange={event => update('wifi', {name: event.target.value})} className={inputClass} /></label><label className="text-sm font-semibold">Wi-Fi password<input type="password" autoComplete="new-password" value={values.wifi.password || ''} onChange={event => update('wifi', {password: event.target.value})} className={inputClass} /></label></div>}
      {tab === 'pricing' && <>
        <p className="rounded-lg bg-cyan-50 p-3 text-sm text-cyan-950">{snapshot?.clientPricing?.overridden ? 'This station uses custom pricing. Later client-default changes preserve this override.' : 'This station follows client pricing defaults. Saving here creates its own override.'}</p>
        {(!pricingEnabled || !snapshot?.clientPricing?.defaults) && <p role="status" className="mt-3 text-sm text-amber-900">{!pricingEnabled ? 'Station pricing overrides require the updated settings service.' : 'Save the client’s default Pricing before creating a station override.'}</p>}
        <fieldset disabled={!pricingEnabled || !snapshot?.clientPricing?.defaults} className="mt-4 min-w-0">
          <PricingOnlineSection pricing={values.pricing} onChange={pricing => setValues(previous => ({...previous, pricing}))} />
          <PricingCheckoutCards pricing={values.pricing} hardware={snapshot?.kiosk.hardware} paymentTerminal={snapshot?.kiosk.paymentTerminal} onChange={pricing => setValues(previous => ({...previous, pricing}))} barcodeIntegrationControl={barcodeIntegrationControl} qrCustomizationControl={<QrCheckoutCustomizer currentUser={currentUser} scope="station" targetId={id} request={request}/>}/>
          <fieldset aria-label="Rental pricing" disabled={checkoutPricingDisabled(values.pricing, snapshot?.kiosk.hardware)} className={`mt-4 min-w-0 rounded-xl border border-slate-200 p-4 ${checkoutPricingDisabled(values.pricing, snapshot?.kiosk.hardware) ? 'bg-slate-50 opacity-50' : 'bg-white'}`}><legend className="px-1 text-sm font-bold">Pricing</legend>
          <div className="grid gap-4 sm:grid-cols-2">{[['Authorization amount', 'authamount'], ['Daily price', 'dailyprice'], ['Buy price', 'buyprice'], ['Lease amount', 'leaseamount'], ['Tax rate', 'taxrate'], ['Initial period (hours)', 'initialperiod'], ['Overdue (days)', 'overdue']].map(([label, key]) => <div key={key}><label className="block text-sm font-semibold">{label}<input type="number" min="0" step="any" value={values.pricing[key] ?? ''} onChange={event => update('pricing', {[key]: event.target.value === '' ? '' : Number(event.target.value)})} className={inputClass} /></label><p className="mt-1 text-[11px] leading-5 text-slate-600">{pricingExample.sampleFields.includes(key) ? 'Sample' : 'Example'}: {pricingExample.fields[key]}</p></div>)}</div>
          </fieldset>
          {snapshot?.clientPricing?.overridden && <button type="button" onClick={() => save('pricing', true)} className="mt-3 rounded-lg border border-cyan-700 px-3 py-2 text-sm font-semibold text-cyan-800">Use client pricing defaults</button>}
        </fieldset>
      </>}
      <div className="mt-5 flex justify-end gap-3"><button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold">Close</button><button type="button" disabled={!changed(tab) || tab === 'pricing' && (!pricingEnabled || !snapshot?.clientPricing?.defaults)} onClick={() => save(tab)} className="rounded-lg bg-cyan-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{saving ? 'Saving…' : tab === 'location' ? 'Save station location' : tab === 'wifi' ? 'Save station Wi-Fi' : 'Save station pricing override'}</button></div>
    </fieldset>
  </dialog>;
}
export default function StationLocationEditor({station, disabled, ...props}) {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const restoreFocus = useRef(false);
  const openEditor = event => {button.current = event.currentTarget; setOpen(true);};
  const close = () => {restoreFocus.current = true; setOpen(false);};
  useEffect(() => {if (!open && restoreFocus.current) {button.current?.focus(); restoreFocus.current = false;}}, [open]);
  return <div className="mt-3"><div className="flex items-start gap-2"><p className="min-w-0 flex-1 break-words text-xs leading-5 text-slate-500">{[station.info?.address || station.info?.stationaddress, station.info?.city, station.info?.state].filter(Boolean).join(', ') || 'No address set'}</p>
    <button type="button" disabled={disabled} aria-label={`Edit address for ${station.stationid}`} title="Edit address" onClick={openEditor} className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-cyan-50 hover:text-cyan-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-700 disabled:opacity-40">
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="m16.9 3.9 3.2 3.2M4 20l4.5-1 12-12a2.3 2.3 0 0 0-3.3-3.3l-12 12L4 20Z" /></svg>
    </button></div>
    {station.clientSettingsOverrides?.pricing && <p className="mt-1 text-xs font-semibold text-cyan-800">Custom pricing</p>}
    {station.clientSettingsOverrides?.location && <p className="mt-1 text-xs font-semibold text-cyan-800">Address override</p>}
    <button type="button" disabled={disabled} aria-label={`Location and pricing for ${station.stationid}`} onClick={openEditor} className="mt-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-40">Location, Wi-Fi & pricing</button>
    {open && <LocationDialog station={station} {...props} onClose={close} />}
  </div>;
}
