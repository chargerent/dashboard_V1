import {useState} from 'react';
import {CreditCardIcon, PhoneIcon, QrCodeIcon, CursorArrowRaysIcon, SignalIcon} from '@heroicons/react/24/outline';
import {PHONE_REMINDER_HOURS, checkoutMethodsForStation, normalizePhoneReminders, readCheckoutMethodsDraft, saveCheckoutMethodsDraft, toggleCheckoutMethod} from '../../utils/checkoutMethods.js';
import {CARD_TERMINALS, cardTerminalForStation} from '../../../functions/cardTerminals.mjs';
import {applyKioskPricingOverride} from '../../../functions/clientStationSettings.mjs';

const OPTIONS = [
  {key: 'card', label: 'Credit card', description: 'Guests use a credit card to check out a charger.', Icon: CreditCardIcon},
  {key: 'barcode', label: 'Barcode', description: 'Guests present an approved barcode to the kiosk’s scanner to check out a charger.', Icon: BarcodeIcon},
  {key: 'rfid', label: 'RFID', description: 'Let guests tap an enrolled card on a compatible kiosk while the card scan screen is open. Save and publish the app profile to apply this setting.', Icon: SignalIcon},
  {key: 'phone', label: 'Phone', description: 'Guests verify their phone number before a charger is released.', Icon: PhoneIcon},
  {key: 'qr', label: 'QR code', description: 'Guests scan the kiosk’s QR code with their phone to check out a charger.', Icon: QrCodeIcon},
  {key: 'button', label: 'Button', description: 'Guests press a button to release a charger without verification.', Icon: CursorArrowRaysIcon},
];

function BarcodeIcon(props) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}><path d="M3 5v14M6 5v14M10 5v14M12 5v14M16 5v14M18 5v14M21 5v14" /></svg>;
}

function savedCheckoutLabels(station) {
  try {
    const kiosk = applyKioskPricingOverride(station);
    const methods = checkoutMethodsForStation(kiosk.pricing, kiosk.hardware);
    const terminal = methods.includes('card') ? cardTerminalForStation(kiosk) : '';
    const reader = CARD_TERMINALS.find(option => option.id === terminal);
    return OPTIONS.filter(option => methods.includes(option.key))
      .map(option => option.key === 'card' && reader ? reader.label : option.label)
      .join(', ');
  } catch {
    return 'Check Station Pricing';
  }
}

export function V2CheckoutSummary({kiosks, onOpenStationSettings}) {
  return <section className="mt-5" aria-label="V2 checkout methods">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-cyan-950">V2 checkout methods</h3>
      {onOpenStationSettings && <button type="button" className="text-xs font-semibold text-cyan-800 underline" onClick={onOpenStationSettings}>
        Open Station settings
      </button>}
    </div>
    <p className="mt-1 text-xs text-slate-600">Edit these selections in Station settings → Pricing.</p>
    <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-cyan-200 bg-white">
      <table className="w-full text-left text-xs text-slate-700">
        <thead>
          <tr className="border-b border-cyan-100"><th scope="col" className="px-3 py-2">Station</th><th scope="col" className="px-3 py-2">Saved in Pricing</th></tr>
        </thead>
        <tbody className="divide-y divide-cyan-100">
          {kiosks.map(kiosk => <tr key={kiosk.stationid}>
            <th scope="row" className="px-3 py-2 font-semibold">{kiosk.stationid}</th>
            <td className="px-3 py-2">{savedCheckoutLabels(kiosk)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </section>;
}

export default function CheckoutMethodCards({storageKey, kiosks = [], rfidEnabled = false, onRfidChange, disabled = false, heading = 'Available checkout methods'}) {
  const [draft, setDraft] = useState(() => {
    try {return {phoneReminders: normalizePhoneReminders(), ...readCheckoutMethodsDraft(window.localStorage, storageKey), error: false};}
    catch {return {methods: undefined, phoneReminders: normalizePhoneReminders(), error: true};}
  });
  const localMethods = (draft.methods || checkoutMethodsForStation(kiosks[0]?.pricing)).filter(key => key !== 'rfid');
  const selected = rfidEnabled ? [...localMethods.filter(key => key !== 'button'), 'rfid'] :
    localMethods.length ? localMethods : ['barcode'];
  const updateDraft = changes => {
    const next = {methods: localMethods.length ? localMethods : ['barcode'], phoneReminders: draft.phoneReminders, ...changes};
    try {
      saveCheckoutMethodsDraft(window.localStorage, storageKey, next);
      setDraft({...next, error: false});
    } catch {setDraft({...next, error: true});}
  };
  const choose = method => {
    if (method === 'rfid') {
      if (!rfidEnabled && localMethods.includes('button')) updateDraft({methods: ['barcode']});
      onRfidChange(!rfidEnabled);
      return;
    }
    if (method === 'button' && rfidEnabled) onRfidChange(false);
    const methods = toggleCheckoutMethod(selected, method).filter(key => key !== 'rfid');
    if (methods.length) updateDraft({methods});
  };
  const changeReminderHour = hour => {
    const hours = draft.phoneReminders.hours;
    if (hours.includes(hour) && hours.length === 1) return;
    updateDraft({phoneReminders: {...draft.phoneReminders, hours: hours.includes(hour) ? hours.filter(value => value !== hour) : [...hours, hour]}});
  };
  return <fieldset disabled={disabled} className="mt-5 min-w-0">
    <legend className="text-sm font-bold text-cyan-950">{heading}</legend>
    <p className="mt-1 text-xs leading-5 text-slate-600">Choose one or more methods. Button must be selected by itself. Keep at least one method selected.</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {OPTIONS.map(({key, label, description, Icon}) => {
        const checked = selected.includes(key);
        return <div key={key} className={`rounded-2xl border p-4 transition focus-within:ring-2 focus-within:ring-cyan-600 focus-within:ring-offset-2 ${checked ? 'border-cyan-700 bg-cyan-50 ring-1 ring-cyan-700' : 'border-slate-200 bg-white hover:border-cyan-400'} ${disabled ? 'opacity-60' : ''}`}>
          <label className={`grid grid-cols-[18px_minmax(0,1fr)] items-start gap-3 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
          <input type="checkbox" data-checkout-method={key} aria-label={label} checked={checked} onChange={() => choose(key)} className="mt-1 h-[18px] w-[18px] accent-cyan-700" />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2"><Icon className="h-5 w-5 text-cyan-800" aria-hidden="true" /><strong className="text-sm text-slate-900">{label}</strong>{key === 'button' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">Standalone</span>}</span>
            <span className="mt-2 block text-xs leading-5 text-slate-600">{description}</span>
          </span>
          </label>
          {key === 'barcode' && checked && <p className="ml-[30px] mt-3 text-xs leading-5 text-slate-600">Set up the shared Sierra connection and barcode pool in Station settings → Pricing → Barcode.</p>}
          {key === 'phone' && <fieldset aria-label="Phone reminders" disabled={disabled || !checked} className={`ml-[30px] mt-4 min-w-0 border-t border-slate-200 pt-3 ${!checked ? 'opacity-50' : ''}`}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-800">Send rental reminders</span>
              <button type="button" role="switch" aria-label="Phone rental reminders" aria-checked={draft.phoneReminders.enabled} onClick={() => updateDraft({phoneReminders: {...draft.phoneReminders, enabled: !draft.phoneReminders.enabled}})} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${draft.phoneReminders.enabled ? 'bg-cyan-700' : 'bg-slate-300'}`}><span aria-hidden="true" className={`h-4 w-4 rounded-full bg-white transition-transform ${draft.phoneReminders.enabled ? 'translate-x-6' : 'translate-x-1'}`} /></button>
            </div>
            <fieldset disabled={!draft.phoneReminders.enabled} className={`mt-3 min-w-0 ${!draft.phoneReminders.enabled ? 'opacity-50' : ''}`}>
              <legend className="text-xs text-slate-600">Send after checkout</legend>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                {PHONE_REMINDER_HOURS.map(hour => <label key={hour} className="flex items-center gap-1.5 text-xs font-medium text-slate-700"><input type="checkbox" checked={draft.phoneReminders.hours.includes(hour)} onChange={() => changeReminderHour(hour)} className="h-4 w-4 accent-cyan-700 disabled:cursor-not-allowed" />{hour} hrs</label>)}
              </div>
              <p className="mt-2 text-[11px] leading-4 text-slate-500">Choose one or more times. Only while the charger is still out.</p>
            </fieldset>
          </fieldset>}
        </div>;
      })}
    </div>
    {!draft.methods && <p className="mt-3 text-xs leading-5 text-slate-500">Showing the first app kiosk’s current methods. Choose cards to create a local selection for this client.</p>}
    <p role="status" className="mt-3 rounded-xl bg-white/70 p-3 text-xs leading-5 text-slate-600">{draft.methods && !draft.error ? 'Selection saved in this browser. ' : ''}RFID follows the published app profile. Other selections are browser drafts. Enable Barcode in Station settings → Pricing to change station checkout. Sierra integration settings save separately.</p>
    {draft.error && <p role="alert" className="mt-2 text-xs text-amber-900">The local draft could not be loaded or saved. Your current selection stays available while this tab is open.</p>}
  </fieldset>;
}
