// Shared by the portal, access projection and payout calculations.
export const partnerId = value => String(value || '').trim().toUpperCase();
export const locationScope = kiosk => [kiosk?.info?.country, kiosk?.info?.client || kiosk?.info?.clientId, kiosk?.info?.location].map(partnerId);
export const locationScopeKey = kiosk => JSON.stringify(locationScope(kiosk));
export function partnerShares(info = {}) {
  if (Array.isArray(info.partnerShares)) return info.partnerShares;
  const id = partnerId(info.rep || info.repId);
  return id ? [{partnerId: id, percent: info.reppercent === '' || info.reppercent == null ? null : Number(info.reppercent)}] : [];
}
export const partnerIds = info => [...new Set(partnerShares(info).map(row => partnerId(row.partnerId)).filter(Boolean))];
export const hasPartner = (info, id) => Boolean(partnerId(id)) && partnerIds(info).includes(partnerId(id));
export function partnerPercent(info, id, fallback = 0) {
  const row = partnerShares(info).find(row => partnerId(row.partnerId) === partnerId(id));
  if (!row) return 0;
  // Preserve the old profile fallback for legacy single-rep records only.
  return Array.isArray(info?.partnerShares) ? Number(row.percent) || 0 : Number(row.percent) || Number(fallback) || 0;
}
export const visiblePartnerPercent = (info, user) => user?.isAdmin
  ? partnerShares(info).reduce((sum, row) => sum + (Number(row.percent) || 0), 0)
  : partnerPercent(info, user?.clientId, user?.commission);
export const partnerRevenueShares = (info, revenue, profiles = new Map()) => partnerShares(info).map(row => {
  const percent = partnerPercent(info, row.partnerId, profiles.get(row.partnerId)?.commission);
  return {partnerId: row.partnerId, percent, share: Number(revenue || 0) * percent / 100};
});
export function normalizePartnerShares(rows, clientPercent = 0) {
  if (!Array.isArray(rows) || rows.length > 20) throw new Error('Add up to 20 partners for a location.');
  if (!Number.isFinite(Number(clientPercent)) || Number(clientPercent) < 0 || Number(clientPercent) > 100) throw new Error('Review the client revenue share before changing partner shares.');
  const ids = new Set();
  const result = rows.map(row => {
    const id = partnerId(row?.partnerId), percent = Number(row?.percent);
    if (typeof row?.partnerId !== 'string' || !/^[A-Z0-9._-]{1,120}$/.test(id) || ids.has(id)) throw new Error('Each partner needs a unique partner ID.');
    if (!['number', 'string'].includes(typeof row?.percent) || String(row.percent).trim() === '' || !Number.isFinite(percent) || percent < 0 || percent > 100 || Math.abs(percent * 100 - Math.round(percent * 100)) > 1e-7) throw new Error('Enter a percentage from 0 to 100 with up to two decimal places for each partner.');
    ids.add(id); return {partnerId: id, percent};
  });
  if (result.reduce((sum, row) => sum + row.percent, Number(clientPercent || 0)) > 100 + 1e-8) throw new Error('The location client share and partner shares cannot exceed 100% combined.');
  return result;
}
export function allocateLocationRevenue(revenue, clientPercent, rows) {
  const normalized = normalizePartnerShares(rows, clientPercent);
  if (!Number.isFinite(Number(revenue)) || Number(revenue) < 0) throw new Error('Location revenue must be a finite, non-negative amount.');
  const cents = Math.max(0, Math.round(Number(revenue || 0) * 100));
  const rates = [Number(clientPercent || 0), ...normalized.map(row => row.percent)];
  rates.push(Math.max(0, 100 - rates.reduce((sum, rate) => sum + rate, 0)));
  const parts = rates.map((rate, index) => {const exact = cents * rate / 100; const floor = Math.floor(exact + 1e-8); return {index, cents: floor, fraction: exact - floor};});
  let remaining = cents - parts.reduce((sum, part) => sum + part.cents, 0);
  for (const part of [...parts].sort((a, b) => b.fraction - a.fraction || a.index - b.index)) if (remaining > 0) {part.cents++; remaining--;}
  return {clientShare: parts[0].cents / 100, partners: normalized.map((row, index) => ({...row, share: parts[index + 1].cents / 100})), companyShare: parts.at(-1).cents / 100};
}
export function applyPartnerAllocation(kiosk, allocation) {
  if (!allocation || allocation.version !== 1) return kiosk;
  const rows = allocation.shares || allocation.partnerShares || [];
  // Revenue assignments do not silently change the legacy managing rep's
  // operational permissions or the device's stored configuration.
  return {...kiosk, info: {...kiosk.info, partnerShares: rows, partnerIds: partnerIds({partnerShares: rows})}};
}
export function applyPartnerAccess(kiosk, access) {
  return access?.partnerSharesVersion === 1 ? applyPartnerAllocation(kiosk, {version: 1, shares: access.partnerShares || []}) : kiosk;
}
