// Public support lines, also used by the customer Help page and native app.
export const SUPPORT_MARKETS = Object.freeze([
  { country: 'CA', label: 'Canada', number: '+13655443855', displayNumber: '+1 365 544 3855' },
  { country: 'US', label: 'United States', number: '+19179939355', displayNumber: '+1 917 993 9355' },
]);

export function supportAccessNumbers(value) {
  const entries = Array.isArray(value) ? value : String(value || '').split(/[\n,;]+/);
  return [...new Set(entries.map(entry => {
    const raw = String(entry || '').trim();
    const digits = raw.replace(/[^0-9]/g, '');
    return /^\+?[\d\s().-]+$/.test(raw) && digits.length >= 8 && digits.length <= 15
      ? `+${!raw.startsWith('+') && digits.length === 10 ? '1' : ''}${digits}` : raw;
  }).filter(Boolean))];
}

export function toggleSupportMarket(value, number, enabled) {
  const numbers = supportAccessNumbers(value);
  return enabled ? [...new Set([...numbers, number])] : numbers.filter(item => item !== number);
}

export function supportAccessLabel(value) {
  const numbers = supportAccessNumbers(value);
  return numbers.length ? numbers.map(number =>
    SUPPORT_MARKETS.find(market => market.number === number)?.label || number).join(', ') : 'No support access';
}
