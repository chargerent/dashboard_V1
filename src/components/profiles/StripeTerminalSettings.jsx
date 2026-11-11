import {useId} from 'react';
import {pricingWithCheckoutMethods} from '../../utils/checkoutMethods.js';

function Switch({label, checked, disabled = false, onChange}) {
  return <label className="flex cursor-pointer items-center justify-between gap-3 text-xs font-semibold text-slate-800">
    <span>{label}</span><span className="relative inline-flex shrink-0"><input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
      <span aria-hidden="true" className="h-6 w-10 rounded-full bg-slate-300 transition peer-checked:bg-cyan-700 peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-700 peer-focus-visible:ring-offset-2 peer-disabled:opacity-40" />
      <span aria-hidden="true" className="pointer-events-none absolute left-1 top-1 h-4 w-4 rounded-full bg-white transition peer-checked:translate-x-4 peer-disabled:opacity-60" />
    </span>
  </label>;
}

export default function StripeTerminalSettings({terminal, pricing, hardware, methods, onChange}) {
  const limitsId = useId();
  const offlineSupported = hardware?.checkoutExecution === 'local' && hardware?.billingOwner === 'local_station_v1';
  const comp = pricing.text === 'EVENT - COMP';
  const requiresTouch = methods.some(method => ['button', 'barcode', 'rfid', 'phone'].includes(method));
  const update = patch => onChange({...pricingWithCheckoutMethods(pricing, methods), ...patch});
  return <div data-terminal-settings={terminal.id} role="group" aria-label={`${terminal.label} settings`} className="mt-2 space-y-4 rounded-lg border border-cyan-200 bg-white/80 p-3">
      <Switch label="Touch" checked={requiresTouch || pricing.touch !== false} disabled={requiresTouch} onChange={touch => update({touch})} />
      {offlineSupported && <Switch label="Stripe offline card payments" checked={!comp && pricing.stripeOfflinePayments === true} disabled={comp} onChange={stripeOfflinePayments => update({stripeOfflinePayments})} />}
      {offlineSupported && !comp && pricing.stripeOfflinePayments === true && <div className="grid min-w-0 gap-3 sm:grid-cols-2">{[['Offline payment limit', 'stripeOfflineMaxPayment', 100], ['Pending offline total limit', 'stripeOfflineMaxPending', 500]].map(([label, key, fallback]) => <label key={key} htmlFor={`${limitsId}-${key}`} className="min-w-0 text-[11px] font-semibold text-slate-700">{label}<input id={`${limitsId}-${key}`} name={key} type="number" min="0" step="any" value={pricing[key] ?? fallback} onChange={event => update({[key]: event.target.value === '' ? '' : Number(event.target.value)})} className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-normal" /></label>)}</div>}
  </div>;
}
