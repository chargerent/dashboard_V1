import {useId} from 'react';
import {CreditCardIcon, PhoneIcon, QrCodeIcon, CursorArrowRaysIcon, SignalIcon} from '@heroicons/react/24/outline';
import {checkoutMethodsForStation, normalizePricingUids, pricingWithCheckoutMethods, toggleCheckoutMethod} from '../../utils/checkoutMethods.js';
import {CARD_TERMINALS, cardTerminalForStation} from '../../../functions/cardTerminals.mjs';
import StripeTerminalSettings from './StripeTerminalSettings.jsx';

const options = [
  {key: 'card', label: 'Credit card', description: 'Pay with a card at the station.', Icon: CreditCardIcon},
  {key: 'barcode', label: 'Barcode', description: 'Scan a barcode and wait for approval before a charger is released.'},
  {key: 'rfid', label: 'RFID', description: 'Present an approved RFID card or tag to the reader.', Icon: SignalIcon},
  {key: 'phone', label: 'Phone', description: 'Verify a phone number by text before checkout.', Icon: PhoneIcon},
  {key: 'qr', label: 'QR code', description: 'Guests scan the station’s QR code with their phone.', Icon: QrCodeIcon},
  {key: 'button', label: 'Button', description: 'Release a charger without payment or verification.', Icon: CursorArrowRaysIcon},
];
export default function PricingCheckoutCards({pricing, hardware, paymentTerminal, onChange, barcodeIntegrationControl, qrCustomizationControl, disabled = false}) {
  const terminalGroup = useId();
  let selected, error = '';
  let selectedTerminal = '';
  try {selected = checkoutMethodsForStation(pricing, hardware); selectedTerminal = cardTerminalForStation({pricing, hardware, paymentTerminal});} catch (cause) {selected ||= []; error = cause.message;}
  return <fieldset disabled={disabled} aria-label="Checkout options" className="my-5 min-w-0 rounded-xl border border-slate-200 bg-white p-4">
    <legend className="px-1 text-base font-bold text-slate-900">Checkout</legend>
    <p className="text-sm leading-6 text-slate-600">Choose any combination of checkout methods. Button is exclusive. Keep at least one method selected. Save Pricing to apply your choices.</p>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {options.map(({key, label, description, Icon}) => {
        const checked = selected.includes(key);
        return <div key={key} data-checkout-card={key} className={`min-w-0 rounded-xl border p-4 focus-within:ring-2 focus-within:ring-cyan-700 ${checked ? 'border-cyan-700 bg-cyan-50 ring-1 ring-cyan-700' : 'border-slate-200'}`}>
          <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" data-checkout-method={key} aria-label={label} checked={checked}
            onChange={() => onChange(pricingWithCheckoutMethods(pricing, toggleCheckoutMethod(selected.length ? selected : ['card'], key)))} className="mt-1 h-4 w-4 shrink-0 accent-cyan-700" />
            <span className="min-w-0"><span className="flex flex-wrap items-center gap-2">{Icon ? <Icon className="h-5 w-5 text-cyan-800" aria-hidden="true" /> : <svg className="h-5 w-5 text-cyan-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 5v14M6 5v14M10 5v14M12 5v14M16 5v14M18 5v14M21 5v14" /></svg>}<strong className="text-sm">{label}</strong>{key === 'button' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">Standalone</span>}</span><span className="mt-2 block text-xs leading-5 text-slate-600">{description}</span></span>
          </label>
          {key === 'card' && checked && <fieldset aria-label="Credit card terminal" className="mt-4 min-w-0 border-t border-cyan-200 pt-3">
            <legend className="px-1 text-xs font-semibold text-slate-800">Payment terminal · select one</legend>
            <div className="mt-2 grid gap-2">{CARD_TERMINALS.map(terminal => <div key={terminal.id}><label className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${selectedTerminal === terminal.id ? 'border-cyan-700 bg-white text-cyan-950' : 'border-slate-200 bg-white/60 text-slate-700'}`}>
              <input type="radio" name={terminalGroup} value={terminal.id} aria-label={terminal.label} checked={selectedTerminal === terminal.id} onChange={() => onChange({...pricing, cardTerminal: terminal.id})} className="h-4 w-4 shrink-0 accent-cyan-700" />{terminal.label}
            </label>{selectedTerminal === terminal.id && ['stripe_m2', 'bbpos_wisepad3'].includes(terminal.id) && <StripeTerminalSettings terminal={terminal} pricing={pricing} hardware={hardware} methods={selected} onChange={onChange} />}</div>)}</div>
            <p className="mt-2 text-[11px] font-normal leading-5 text-slate-600">Kiosks can override the client’s terminal choice in their own pricing settings. Pairing and payment activation are configured on each kiosk.</p>
          </fieldset>}
          {key === 'barcode' && checked && barcodeIntegrationControl}
          {key === 'rfid' && checked && <fieldset aria-label="Approved RFID UIDs" className="mt-4 min-w-0 border-t border-cyan-200 pt-3"><legend className="px-1 text-xs font-semibold text-slate-800">Approved UIDs</legend>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">{normalizePricingUids(pricing.uids).map((uid, index) => <label key={index} className="min-w-0 text-xs text-slate-600">UID {index + 1}<input type="text" name={`uids.${index}`} aria-label={`RFID UID ${index + 1}`} value={uid} autoComplete="off" spellCheck="false" onChange={event => {
              const uids = normalizePricingUids(pricing.uids); uids[index] = event.target.value.toUpperCase(); onChange({...pricingWithCheckoutMethods(pricing, selected), uids});
            }} className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 font-mono text-xs text-slate-900" /></label>)}</div>
            <p className="mt-2 text-[11px] leading-5 text-slate-600">Enter approved card or tag UIDs. Leading zeroes are preserved. RFID checkout requires a supported reader.</p>
          </fieldset>}
          {key === 'qr' && checked && <p className="mt-3 text-xs leading-5 text-slate-600">The selection is saved with pricing. US QR checkout opens the saved guest page. Payment activation follows the station’s verified checkout service.</p>}
          {key === 'qr' && checked && qrCustomizationControl}
        </div>;
      })}
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-amber-900">{error} Choose checkout cards to repair this selection.</p>}
    {pricing.text === 'EVENT - COMP' && selected.some(method => ['card', 'phone', 'qr'].includes(method)) && (selected.length !== 1 || selected[0] !== 'card') && <p role="alert" className="mt-3 text-sm text-amber-900">Event Comp requires credit card checkout. Choose a different pricing plan to use these methods.</p>}
  </fieldset>;
}
