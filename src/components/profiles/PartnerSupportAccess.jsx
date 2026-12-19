import { useId } from 'react';
import { SUPPORT_MARKETS, supportAccessLabel, supportAccessNumbers, toggleSupportMarket } from '../../utils/supportAccess.js';

export default function PartnerSupportAccess({ value, onChange }) {
  const id = useId();
  const numbers = supportAccessNumbers(value);
  return (
    <fieldset className="rounded-lg border border-gray-200 bg-gray-50 p-3" aria-describedby={`${id}-hint`}>
      <legend className="px-1 text-sm font-semibold text-gray-900">Customer service access</legend>
      <p id={`${id}-hint`} className="text-xs text-gray-600">
        Choose the support countries this partner handles. Calls, chats, texts, cases and notifications follow the assigned support lines.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {SUPPORT_MARKETS.map(market => (
          <label key={market.country} className="flex cursor-pointer items-start gap-2 rounded-md border border-gray-200 bg-white p-3">
            <input type="checkbox" checked={numbers.includes(market.number)}
              onChange={event => onChange(toggleSupportMarket(value, market.number, event.target.checked))}
              className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-blue-600" />
            <span className="min-w-0 text-sm font-medium text-gray-900">{market.label}
              <span className="block text-xs font-normal text-gray-500">{market.displayNumber}</span>
            </span>
          </label>
        ))}
      </div>
      <p role="status" className="mt-2 text-xs font-semibold text-gray-700">{supportAccessLabel(value)}</p>
      {!numbers.length && <p className="mt-1 text-xs text-gray-600">With no lines assigned, this partner receives no support calls and sees no customer activity in the Support app.</p>}
      <p className="mt-1 text-xs text-gray-500">The support line used by the customer determines the country, including for travelers.</p>
      <details className="mt-3 text-xs text-gray-600">
        <summary className="cursor-pointer font-medium">Manage individual support numbers</summary>
        <label htmlFor={`${id}-numbers`} className="mt-2 block">Assigned support phone numbers</label>
        <input id={`${id}-numbers`} type="text" value={Array.isArray(value) ? value.join(', ') : value || ''}
          onChange={event => onChange(event.target.value)} placeholder="+1 365 544 3855"
          className="mt-1 block w-full rounded-md border border-gray-300 bg-white p-2 font-mono text-sm shadow-sm" />
        <p className="mt-1">Separate numbers with commas. Include the international country code.</p>
      </details>
    </fieldset>
  );
}
