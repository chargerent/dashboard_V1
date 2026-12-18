import {useId} from 'react';
import {pricingStructureExample} from '../../utils/kioskPricingExamples.js';

export const pricingStructures = [
  {value: 'PURCHASE - HOURLY', label: 'Purchase · hourly', description: 'Hourly totals increase to the rental cap.'},
  {value: 'PURCHASE - SIMPLE DAILY', label: 'Purchase · daily', description: 'Daily totals increase every 24 hours.'},
  {value: 'PURCHASE - MIXED DAILY', label: 'Purchase · mixed daily', description: 'An initial priced period, then daily totals.'},
  {value: 'PURCHASE SIMPLE 24 HRS', label: 'Purchase · 24 hours', description: 'One priced 24-hour tier.'},
  {value: 'PURCHASE - MIXED DAY', label: 'Purchase · mixed day', description: 'An initial priced period and one daily tier.'},
  {value: 'LEASE - SIMPLE DAILY', label: 'Lease · daily', description: 'First 24 hours free, then daily totals.'},
  {value: 'LEASE - MIXED DAILY', label: 'Lease · mixed daily', description: 'An initial free period, then daily totals.'},
  {value: 'EVENT - SIMPLE', label: 'Event · simple', description: 'Same time-based charges as Lease daily; different guest return instructions.'},
  {value: 'EVENT - COMP', label: 'Event · comp', description: 'Release the card authorization with no rental or purchase charge.'},
];

export default function PricingStructureCards({pricing, onChange, allowEventComp = false}) {
  const group = useId();
  const options = pricingStructures.filter(option => (allowEventComp || option.value !== 'EVENT - COMP') &&
    (option.value !== 'PURCHASE - HOURLY' || pricing.hourlyprice != null || pricing.text === 'PURCHASE - HOURLY'));
  const selected = options.find(option => option.value.startsWith(`${pricing.text} `))?.value || pricing.text || '';
  return <fieldset aria-label="Pricing structure" className="my-3 min-w-0">
    <legend className="text-sm font-semibold text-slate-800">Text · pricing structure</legend>
    <p className="mt-1 text-xs leading-5 text-slate-500">Rules show prices before tax. Return examples include tax. Blank fields use sample values; your saved amounts stay unchanged.</p>
    <div className="mt-3 grid gap-2 sm:grid-cols-2">{options.map(({value, label, description}) => {
      const example = pricingStructureExample(pricing, value);
      return <label key={value} data-pricing-structure={value} className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border p-3 focus-within:ring-2 focus-within:ring-cyan-700 ${selected === value ? 'border-cyan-700 bg-cyan-50 ring-1 ring-cyan-700' : 'border-slate-200 bg-white'}`}>
      <input type="radio" name={`pricing-structure-${group}`} value={value} aria-label={value} checked={selected === value} onChange={() => onChange(value)} className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-700" />
      <span className="min-w-0 flex-1"><strong className="block text-xs text-slate-900">{label}</strong><span className="mt-1 block text-[11px] leading-4 text-slate-600">{description}</span>
        <span className="mt-2 block space-y-1 text-[11px] leading-4 text-slate-700">{example.rules.map(rule => <span key={rule} className="block">{rule}</span>)}</span>
        <span className="mt-3 block rounded-md bg-slate-50 p-2 text-[11px] leading-5 text-cyan-950"><strong className="block">Returned after · including {example.taxrate}% tax</strong><span className="mt-1 grid grid-cols-3 gap-2">{example.returns.map(item => <span key={item.label} data-return-hours={item.hours}><span className="block text-slate-600">{item.label}</span><strong>{item.display}</strong></span>)}</span></span>
      </span>
    </label>;})}</div>
  </fieldset>;
}
