export default function PricingOnlineSection({pricing, onChange, disabled = false}) {
  const online = ![false, 0].includes(pricing.online) && !['false', '0'].includes(String(pricing.online).trim().toLowerCase());
  return <section aria-label="Online availability" className="mb-5 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
    <label className="flex cursor-pointer items-center justify-between gap-4"><span><strong className="text-sm text-indigo-950">Online</strong><span className="mt-1 block text-xs leading-5 text-indigo-900">Kiosk operates with or without the need for internet.</span></span>
      <input type="checkbox" role="switch" name="online" aria-label="Online" checked={online} disabled={disabled} onChange={event => onChange({...pricing, online: event.target.checked})} className="h-5 w-5 shrink-0 accent-indigo-700" />
    </label>
  </section>;
}
